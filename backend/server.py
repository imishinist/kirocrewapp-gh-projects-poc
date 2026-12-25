"""Loopback-only server. Live API requires the gateway's signed proxy."""
import json
import os
import re
import sys
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.github import GitHubError, fetch_project, resolve
from backend.metrics import report
from backend.store import Store

ROOT = Path(__file__).resolve().parents[1]
DEMO = '--demo' in sys.argv
STORE = None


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
            if not DEMO and not authorized(self.headers.get('X-KiroCrew-Proxy', ''), method, self.path, raw):
                return self.send(401, {'error':'gateway署名が必要です。'})
            path = parsed.path.removeprefix('/api')
            if DEMO and method != 'GET':
                return self.send(403, {'error':'公開デモは読取専用です。'})
            if path == '/report' and method == 'GET':
                q = {k:v[-1] for k,v in parse_qs(parsed.query).items()}
                selection = json.loads(q.get('selection','{}'))
                if q.get('demo', 'true') == 'true' or DEMO:
                    data = json.loads((ROOT/'fixtures/demo.json').read_text())
                    packet = dict(data=data, stale=False, syncedAt=None)
                    key = 'demo'
                    now = '2026-12-25T12:00:00+09:00'
                else:
                    owner, number, kind = q.get('owner',''), int(q.get('number','0')), q.get('kind','user')
                    key = f'{kind}:{owner}:{number}'
                    def load():
                        return fetch_project(resolve(owner,number,kind))
                    packet = STORE.sync(key, load)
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
        except (ValueError, KeyError, TypeError) as exc:
            return self.send(400, {'error': '入力を確認してください。'})
        except GitHubError as exc:
            return self.send(502, {'error':str(exc)})
        except Exception:
            return self.send(500, {'error':'処理に失敗しました。データは上書きしていません。'})


if __name__ == '__main__':
    folder = Path(os.environ.get('KIROCREW_APP_DATA_DIR', Path(os.environ.get('KIROCREW_HOME', ROOT))/'apps'/'gh-projects-insights'/'data')) if not DEMO else ROOT/'data'
    STORE = Store(folder/'projects.sqlite3')
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT','8791'))), Handler).serve_forever()
