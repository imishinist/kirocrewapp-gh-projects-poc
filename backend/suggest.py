"""Candidate search for the settings comboboxes (owner / Project / repository). Read-only.

gh is called with an argument list (no shell). Every user value is validated first and passed as a
GraphQL variable (`-f name=value`), so a value starting with '-' can never be read as an option.
Results are cached in memory for a few minutes so typing does not hit GitHub on every request.
"""
import json
import re
import threading
import time

from backend import github

CACHE_SECONDS = 180
CACHE_LIMIT = 256
GH_TIMEOUT = 20  # seconds; the gateway proxy gives up at 30s
OWNER = re.compile(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}')
_cache, _lock = {}, threading.Lock()


def _cached(key, load):
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < CACHE_SECONDS:
            return hit[1]
    value = load()
    with _lock:
        if len(_cache) >= CACHE_LIMIT:
            for old in sorted(_cache, key=lambda k: _cache[k][0])[:CACHE_LIMIT // 4]:
                del _cache[old]
        _cache[key] = (now, value)
    return value


def clear_cache():
    with _lock:
        _cache.clear()


def _query(query, **variables):
    args = ['api', 'graphql', '-f', 'query=' + query]
    for key, value in variables.items():
        args += ['-f', f'{key}={value}']
    response = github.gh(args, timeout=GH_TIMEOUT)
    if response.get('errors') or not isinstance(response.get('data'), dict):
        raise github.GitHubError('候補の取得でGitHubがエラーを返しました。権限と検索語を確認してください。')
    return response['data']


def _text(q):
    q = (q or '').strip()
    if len(q) > 100 or re.search(r'[\x00-\x1f\x7f]', q):
        raise ValueError('検索語が不正です。')
    return q


def owner_name(owner):
    if not OWNER.fullmatch(owner or ''):
        raise ValueError('ownerが不正です。')
    return owner


NODE = '__typename ... on User{login name} ... on Organization{login name}'


def owners(q):
    q = _text(q)
    if q and not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', q):
        raise ValueError('ownerの検索語は英数字だけで入力してください。')

    def load():
        found = _query('{viewer{login name organizations(first:50){nodes{login name}}}}')['viewer']
        items = [dict(owner=found['login'], kind='user', name=found.get('name') or '')]
        items += [dict(owner=o['login'], kind='organization', name=o.get('name') or '') for o in found['organizations']['nodes']]
        items = [i for i in items if q.lower() in i['owner'].lower()]
        if len(q) >= 2:
            data = _query('query($u:String!,$o:String!){u:search(query:$u,type:USER,first:5){nodes{' + NODE + '}} o:search(query:$o,type:USER,first:5){nodes{' + NODE + '}}}', u=q + ' in:login type:user', o=q + ' in:login type:org')
            seen = {i['owner'].lower() for i in items}
            for node in data['u']['nodes'] + data['o']['nodes']:
                if node.get('login') and node['login'].lower() not in seen:
                    seen.add(node['login'].lower())
                    items.append(dict(owner=node['login'], kind='organization' if node['__typename'] == 'Organization' else 'user', name=node.get('name') or ''))
        return items[:20]
    return _cached(('owners', q.lower()), load)


def projects(owner, q):
    owner, q = owner_name(owner), _text(q)
    connection = 'projectsV2(first:20,query:$q,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number title closed}}'

    def load():
        data = _query('query($o:String!,$q:String){repositoryOwner(login:$o){__typename ... on User{' + connection + '} ... on Organization{' + connection + '}}}', o=owner, q=q)
        found = data['repositoryOwner']
        if not found:
            raise github.GitHubError('指定のownerが見つかりません。', 'owner_not_found')
        kind = 'organization' if found['__typename'] == 'Organization' else 'user'
        return [dict(owner=owner, kind=kind, number=n['number'], title=n['title'], closed=bool(n['closed'])) for n in (found.get('projectsV2') or {}).get('nodes', [])]
    return _cached(('projects', owner.lower(), q.lower()), load)


REPO_FIELDS = 'nameWithOwner description isPrivate isArchived'


def repos(q):
    q = _text(q).removeprefix('https://github.com/').strip('/')
    if not re.fullmatch(r'([A-Za-z0-9_.][A-Za-z0-9_.-]*)?(/[A-Za-z0-9_.-]*)?', q):
        raise ValueError('repoの検索語の形式が不正です。')
    owner, _, name = q.partition('/')
    if '/' in q:
        owner_name(owner)

    def load():
        if not q:
            nodes = _query('{viewer{repositories(first:15,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{' + REPO_FIELDS + '}}}}')['viewer']['repositories']['nodes']
        else:
            terms = (f'{name} in:name user:{owner}' if name else f'user:{owner}') if '/' in q else f'{q} in:name'
            nodes = _query('query($q:String!){search(query:$q,type:REPOSITORY,first:15){nodes{... on Repository{' + REPO_FIELDS + '}}}}', q=terms)['search']['nodes']
        return [dict(repo=n['nameWithOwner'], description=(n.get('description') or '')[:120], private=bool(n['isPrivate']), archived=bool(n['isArchived'])) for n in nodes if n.get('nameWithOwner')]
    return _cached(('repos', q.lower()), load)


def fixture_items(path, kind, q, owner=''):
    items = json.loads(path.read_text())[kind]
    q = _text(q).lower()
    if kind == 'projects':
        items = [i for i in items if i['owner'] == owner_name(owner)]
        return [i for i in items if q in i['title'].lower() or q == str(i['number'])]
    key = 'owner' if kind == 'owners' else 'repo'
    return [i for i in items if q.removeprefix('https://github.com/') in i[key].lower()]
