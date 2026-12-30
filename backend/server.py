"""Loopback-only server. Live API requires the gateway's signed proxy."""
import json
import hashlib
import os
import re
import sys
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.github import GitHubError, fetch_project, resolve, fetch_repository_milestones
from backend.metrics import report
from backend.store import Store, Syncing
from backend.projects import validate, merge_projects, charts
from backend.gantt import fetch_gantt_project, merge_gantt
from backend.control import fetch_control_project, merge_control, attach_scope, status_name
from backend import suggest

ROOT = Path(__file__).resolve().parents[1]
# Test-only: serves fixtures/ instead of GitHub (used by Playwright). Never offered to users.
FIXTURE = '--fixture' in sys.argv
STORE = None
SYNC_WAIT = 8  # seconds a request waits for a sync; the gateway proxy times out at 30s


def authorized(header, method, target, body):
    # Use the host implementation so the signed raw request target is preserved.
    # Missing SDK or secret fails closed, including in standalone installations.
    try:
        from kiro_crew.apps.proxy_auth import verify_proxy_request
        return verify_proxy_request(header, method=method, target=target, body=body)
    except ImportError:
        return False


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.dispatch('GET')

    def do_POST(self):
        self.dispatch('POST')

    def dispatch(self, method):
        parsed = urlsplit(self.path)
        if parsed.path in ('/health', '/api/health') and method == 'GET':
            return self.send(200, {'status':'ok'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 <= length <= 65536:
                return self.send(413, {'error':'リクエストが大きすぎます。'})
            raw = self.rfile.read(length)
            if not FIXTURE and not authorized(self.headers.get('X-KiroCrew-Proxy', ''), method, self.path, raw):
                return self.send(401, {'error':'gateway署名が必要です。'})
            path = parsed.path.removeprefix('/api')
            if FIXTURE and method != 'GET':
                return self.send(403, {'error':'fixtureサーバーは読取専用です。'})
            q = {k:v[-1] for k,v in parse_qs(parsed.query).items()}
            if path.startswith('/suggest/') and method == 'GET':
                kind = path.removeprefix('/suggest/')
                if kind not in ('owners', 'projects', 'repos'):
                    return self.send(404, {'error':'見つかりません。'})
                if FIXTURE:
                    return self.send(200, {'items': suggest.fixture_items(ROOT/'fixtures/suggest.json', kind, q.get('q', ''), q.get('owner', ''))})
                found = {'owners': lambda: suggest.owners(q.get('q', '')), 'projects': lambda: suggest.projects(q.get('owner', ''), q.get('q', '')), 'repos': lambda: suggest.repos(q.get('q', ''))}[kind]()
                return self.send(200, {'items': found})
            if path == '/projects':
                if method == 'GET':
                    return self.send(200, {'projects': STORE.projects(), 'fixture': FIXTURE})
                value = validate(json.loads(raw))
                previous = next((p for p in STORE.projects() if p['id'] == value['id']), None)
                if previous:
                    scope_changed = any(previous.get(k) != value.get(k) for k in ('sources', 'repos'))
                    for choice, field in (('iteration', 'iterationField'), ('epic', 'enum'), ('epicGroup', 'enum'), ('milestone', 'milestoneRepo')):
                        if scope_changed or previous.get(field) != value.get(field):
                            value[choice] = ''
                STORE.save_project(value)
                return self.send(200, value)
            if path == '/gantt' and method == 'GET':
                if FIXTURE:
                    return self.send(200, dict(data=json.loads((ROOT/'fixtures/demo-gantt.json').read_text()), stale=False, syncedAt=None))
                value = next((v for v in STORE.projects() if v['id'] == q.get('id')), None)
                if value is None:
                    return self.send(404, {'error':'projectが見つかりません。'})
                key = 'gantt:' + hashlib.sha256(json.dumps(value['sources'], sort_keys=True).encode()).hexdigest()
                def load_gantt():
                    return merge_gantt([fetch_gantt_project(resolve(s['owner'], s['number'], s['kind'])) for s in value['sources']])
                return self.send(200, STORE.sync_async(key, load_gantt, ttl=0 if q.get('refresh') == '1' else 300, wait=SYNC_WAIT))
            if path == '/control' and method == 'GET':
                if FIXTURE:
                    return self.send(200, dict(data=json.loads((ROOT/'fixtures/demo-control.json').read_text()), stale=False, syncedAt=None))
                value = next((v for v in STORE.projects() if v['id'] == q.get('id')), None)
                if value is None:
                    return self.send(404, {'error':'projectが見つかりません。'})
                digest = hashlib.sha256(json.dumps(value['sources'], sort_keys=True).encode()).hexdigest()
                status = status_name(value)
                def load_control():
                    return merge_control([fetch_control_project(resolve(s['owner'], s['number'], s['kind']), status) for s in value['sources']])
                packet = STORE.sync_async('control:' + digest + ':' + status, load_control, ttl=0 if q.get('refresh') == '1' else 300, wait=SYNC_WAIT)
                logical = STORE.cached('logical:' + digest)
                return self.send(200, dict(packet, data=attach_scope(packet['data'], logical and logical[1], value.get('enum'))))
            if path in ('/catalog', '/project-report') and method == 'GET':
                if path == '/catalog':
                    value = validate(dict(name='catalog', sources=json.loads(q.get('sources', '[]'))))
                else:
                    value = next((v for v in STORE.projects() if v['id'] == q.get('id')), None)
                    if value is None and not (FIXTURE and q.get('id') == 'demo'):
                        return self.send(404, {'error':'projectが見つかりません。'})
                    if value is None:
                        value = json.loads((ROOT/'fixtures/demo-project.json').read_text())['selection']
                demo = FIXTURE
                if demo:
                    fixture = json.loads((ROOT/'fixtures/demo-project.json').read_text())
                    data = fixture['data']
                    packet = dict(data=data, stale=False, syncedAt=None)
                    observations = fixture['observations']
                else:
                    key = 'logical:' + hashlib.sha256(json.dumps(value['sources'], sort_keys=True).encode()).hexdigest()
                    def load_logical():
                        parts = []
                        for source in value['sources']:
                            parts.append(fetch_project(resolve(source['owner'], source['number'], source['kind'])))
                        return merge_projects(parts)
                    packet = STORE.sync_async(key, load_logical, ttl=0 if q.get('refresh') == '1' else 300, wait=SYNC_WAIT)
                    data = packet['data']
                    observations = STORE.observations(key)
                if path == '/catalog':
                    return self.send(200, packet)
                selection = dict(value, **json.loads(q.get('selection', '{}')))
                if value.get('milestoneRepo') and not demo:
                    repo = value['milestoneRepo'].removeprefix('https://github.com/').rstrip('/')
                    milestone_packet = STORE.sync_async('repo-milestones:'+repo, lambda:fetch_repository_milestones(repo), ttl=0 if q.get('refresh') == '1' else 300, wait=SYNC_WAIT)
                    known = {i['id']:i for i in data['issues']}
                    data = dict(data, milestoneCatalog=milestone_packet['data']['milestones'], milestoneIssues=[known.get(i['id'], i) for i in milestone_packet['data']['issues']])
                    packet = dict(packet, data=data)
                    if milestone_packet['stale']:
                        packet.update(stale=True, warning='マイルストーンは前回の同期値です。')
                computed = charts(data, selection, observations, fixture['now'] if demo else None, None if demo else STORE, '' if demo else key)
                if demo:
                    computed.update(evidence='fixture • 架空データ・架空履歴 / '+fixture['now'][:10]+'基準（Asia/Tokyo）。バーンは現在の割当・数値による再構成。予定とStatusはfixture専用の架空スナップショットです。実測履歴ではありません。')
                return self.send(200, dict(**packet, **computed, observations=observations))
            if path == '/report' and method == 'GET':
                q = {k:v[-1] for k,v in parse_qs(parsed.query).items()}
                selection = json.loads(q.get('selection','{}'))
                if FIXTURE:
                    data = json.loads((ROOT/'fixtures/demo.json').read_text())
                    packet = dict(data=data, stale=False, syncedAt=None)
                    key = 'demo'
                    now = '2026-12-25T12:00:00+09:00'
                else:
                    owner, number, kind = q.get('owner',''), int(q.get('number','0')), q.get('kind','user')
                    key = f'{kind}:{owner}:{number}'
                    def load():
                        return fetch_project(resolve(owner,number,kind))
                    packet = STORE.sync_async(key, load, wait=SYNC_WAIT)
                    data, now = packet['data'], None
                goals = STORE.goals(key, selection.get('enum',''))
                if data.get('demo') and selection.get('enum') == 'checkpoint':
                    combined = {(g['checkpoint'], g['month']):g for g in data.get('demoGoals',[])}
                    combined.update({(g['checkpoint'], g['month']):g for g in goals})
                    goals = list(combined.values())
                return self.send(200, dict(**packet, report=report(data,selection,goals,now), observations=STORE.observations(key)))
            if path == '/goals' and method == 'POST':
                v = json.loads(raw)
                if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',v['month']):
                    raise ValueError('月が不正です。')
                date.fromisoformat(v['month']+'-01')
                if type(v['amount']) is not int or not 0 <= v['amount'] <= 1000000:
                    raise ValueError('目標は0以上の整数です。')
                for key in ('project','field','checkpoint'):
                    if not isinstance(v[key],str) or not 1 <= len(v[key]) <= 300:
                        raise ValueError('保存内容が不正です。')
                STORE.save_goal(v['project'],v['field'],v['checkpoint'],v['month'],v['amount'])
                return self.send(200, {'saved':True})
            return self.send(404, {'error':'見つかりません。'})
        except Syncing as exc:
            return self.send(202, {'syncing':True, 'key':exc.key, 'startedAt':exc.started_at})
        except (ValueError, KeyError, TypeError) as exc:
            # Only our own one-sentence Japanese messages are shown; raw exception text never is.
            reason = str(exc) if type(exc) is ValueError and re.fullmatch(r'[぀-ヿ一-鿿A-Za-z0-9]{1,60}。', str(exc)) else ''
            return self.send(400, {'error': '入力を確認してください。' + reason})
        except GitHubError as exc:
            return self.send(502, {'error':str(exc), 'code':exc.code})
        except Exception:
            return self.send(500, {'error':'処理に失敗しました。データは上書きしていません。'})


if __name__ == '__main__':
    folder = Path(os.environ.get('KIROCREW_APP_DATA_DIR', Path(os.environ.get('KIROCREW_HOME', ROOT))/'apps'/'gh-projects-insights'/'data')) if not FIXTURE else ROOT/'data'
    STORE = Store(folder/'projects.sqlite3')
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT','8791'))), Handler).serve_forever()
