"""Read-only GitHub adapter. gh keeps credentials in the OS keyring."""
import json
import logging
import os
import re
import shutil
import subprocess

log = logging.getLogger(__name__)


class GitHubError(Exception):
    def __init__(self, message, code='github_read_failed'):
        super().__init__(message)
        self.code = code


def gh_executable():
    """Preserve PATH priority; an off-PATH candidate needs the host's public check."""
    found = shutil.which('gh')
    try:
        from kiro_crew.apps import backend_sdk as sdk
    except ImportError:
        sdk = None
    vetted = getattr(sdk, 'vetted_executable', None)
    candidates = getattr(sdk, 'provider_executable_candidates', None)
    if not callable(vetted):
        # Standalone development keeps its existing PATH, never guesses install paths.
        if found and os.path.isabs(found) and not os.environ.get('KIROCREW_APP_NAME'):
            return found
        log.warning('gh resolver: code=gh_resolver_unavailable path_found=%s', bool(found))
        raise GitHubError('ghの安全な実行先を確認できません。実Appのbackend SDKとPATHを確認してください。', 'gh_resolver_unavailable')
    if found:
        accepted = vetted(found)
        if accepted:
            return accepted
        # A refused PATH hit is not permission to try another executable.
        log.warning('gh resolver: code=gh_executable_refused source=PATH')
        raise GitHubError('PATH上のghは本体の実行ファイル検査で拒否されました。', 'gh_executable_refused')
    present = False
    if callable(candidates):
        for candidate in candidates('gh'):
            present = present or os.path.isfile(candidate)
            accepted = vetted(candidate)
            if accepted:
                log.warning('gh resolver: PATH miss; accepted host SDK candidate')
                return accepted
    if present:
        log.warning('gh resolver: code=gh_executable_refused source=SDK path_found=False candidate_present=True')
        raise GitHubError('ghの候補はありますが、本体の実行ファイル検査で拒否されました。実Appの実行条件を確認してください。', 'gh_executable_refused')
    log.warning('gh resolver: code=gh_not_found path_found=False candidate_present=False')
    raise GitHubError('実Appから利用できるghが見つかりません。本体SDKの実行先検査とPATHを確認してください。', 'gh_not_found')


def gh(args, timeout=90):
    try:
        executable = gh_executable()
    except (OSError, RuntimeError) as exc:
        log.warning('gh resolver: code=gh_resolver_failed type=%s', type(exc).__name__)
        raise GitHubError('ghの実行先の検査に失敗しました。実Appの起動環境を確認してください。', 'gh_resolver_failed') from exc
    try:
        result = subprocess.run([executable, *args], capture_output=True, text=True, encoding='utf-8', timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        log.warning('gh failure: code=gh_timeout timeout_seconds=%s', timeout)
        raise GitHubError(f'ghの読取が{timeout}秒でtimeoutになりました。GitHubの応答と接続を確認してください。', 'gh_timeout') from exc
    except OSError as exc:
        # Never log argv, the exception message, environment or captured output.
        log.warning('gh failure: code=gh_spawn_failed type=%s errno=%s', type(exc).__name__, exc.errno)
        raise GitHubError(f'ghを起動できません（{type(exc).__name__} / errno {exc.errno}）。実Appの実行先・権限・制限を確認してください。', 'gh_spawn_failed') from exc
    except UnicodeError as exc:
        raise GitHubError('ghの応答をUTF-8として読めません。', 'gh_invalid_response') from exc
    if result.returncode:
        # Never return stderr: it may contain credential material.
        log.warning('gh failure: code=gh_exit_nonzero exit_code=%s', result.returncode)
        raise GitHubError(f'ghは起動しましたが終了コード{result.returncode}で失敗しました。GitHubの権限・認証・接続・API制限を確認してください。', 'gh_exit_nonzero')
    try:
        return json.loads(result.stdout)
    except (ValueError, TypeError) as exc:
        raise GitHubError('ghの応答がJSONではありません。', 'gh_invalid_response') from exc


def graphql(query, **variables):
    args = ['api', 'graphql', '-f', 'query=' + query]
    for key, value in variables.items():
        if value is not None:
            args += ['-F' if isinstance(value, int) else '-f', f'{key}={value}']
    response = gh(args)
    if response.get('errors'):
        raise GitHubError('GitHub GraphQL応答にエラーがあります。完全な同期は保存しません。')
    return response['data']


def pages(load):
    cursor = None
    seen = set()
    while True:
        connection = load(cursor)
        yield from connection['nodes']
        info = connection['pageInfo']
        if not info['hasNextPage']:
            break
        cursor = info['endCursor']
        if not cursor or cursor in seen:
            raise GitHubError('GitHubページングが停止しました。')
        seen.add(cursor)


PROJECT = '''query($id:ID!,$cursor:String) { node(id:$id) { ... on ProjectV2 {
 id title url fields(first:100,after:$cursor) { nodes {
 ... on ProjectV2Field {id name dataType}
 ... on ProjectV2SingleSelectField {id name dataType options{id name}}
 ... on ProjectV2IterationField {id name dataType configuration {
 iterations{id title startDate duration} completedIterations{id title startDate duration}}}
 } pageInfo{hasNextPage endCursor} } } } }'''
ITEMS = '''query($id:ID!,$cursor:String) { node(id:$id) {... on ProjectV2 {
 items(first:100,after:$cursor) {nodes{id content{... on Issue {
 id title number url state createdAt closedAt repository{nameWithOwner}
 milestone{id title dueOn url state}
 timelineItems(first:100,itemTypes:[CLOSED_EVENT,REOPENED_EVENT]){
 nodes{__typename ... on ClosedEvent{createdAt} ... on ReopenedEvent{createdAt}}
 pageInfo{hasNextPage endCursor}}
 }} fieldValues(first:100){nodes{
 ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2Field{id}}}
 ... on ProjectV2ItemFieldSingleSelectValue{name optionId field{... on ProjectV2SingleSelectField{id}}}
 ... on ProjectV2ItemFieldIterationValue{iterationId field{... on ProjectV2IterationField{id}}}
 } pageInfo{hasNextPage endCursor}}
 } pageInfo{hasNextPage endCursor}} } } }'''
VALUES = '''query($id:ID!,$cursor:String) {node(id:$id){... on ProjectV2Item{
 fieldValues(first:100,after:$cursor){nodes{
 ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2Field{id}}}
 ... on ProjectV2ItemFieldSingleSelectValue{name optionId field{... on ProjectV2SingleSelectField{id}}}
 ... on ProjectV2ItemFieldIterationValue{iterationId field{... on ProjectV2IterationField{id}}}
 } pageInfo{hasNextPage endCursor}} } } }'''
EVENTS = '''query($id:ID!,$cursor:String) {node(id:$id){... on Issue{
 timelineItems(first:100,after:$cursor,itemTypes:[CLOSED_EVENT,REOPENED_EVENT]){
 nodes{__typename ... on ClosedEvent{createdAt} ... on ReopenedEvent{createdAt}}
 pageInfo{hasNextPage endCursor}} } } }'''
MILESTONE = '''query($id:ID!,$cursor:String){node(id:$id){... on Milestone{
 issues(first:100,after:$cursor){nodes{id title number url state createdAt closedAt
 repository{nameWithOwner} milestone{id title dueOn url state}
 timelineItems(first:100,itemTypes:[CLOSED_EVENT,REOPENED_EVENT]){
 nodes{__typename ... on ClosedEvent{createdAt} ... on ReopenedEvent{createdAt}}
 pageInfo{hasNextPage endCursor}}}
 pageInfo{hasNextPage endCursor}} } } }'''


def milestone_issue_events(issue):
    """Events come with the milestone page; extra requests only for issues with >100 events."""
    first = issue.pop('timelineItems', None)
    events = pages(lambda cursor: first if cursor is None and first else graphql(EVENTS, id=issue['id'], cursor=cursor)['node']['timelineItems'])
    return [dict(at=e['createdAt'], closed=e['__typename'] == 'ClosedEvent') for e in events]


def resolve(owner, number, kind='user'):
    if not re.fullmatch(r'[A-Za-z0-9-]{1,100}', owner) or kind not in ('user', 'organization'):
        raise ValueError('ownerが不正です。')
    if not isinstance(number, int) or not 1 <= number <= 1000000:
        raise ValueError('Project番号が不正です。')
    query = 'query($owner:String!,$number:Int!){' + kind + '(login:$owner){projectV2(number:$number){id}}}'
    data = graphql(query, owner=owner, number=number)
    project = (data.get(kind) or {}).get('projectV2')
    if not project:
        raise GitHubError('Projectが見つからないか、読取権限がありません。')
    return project['id']


def fetch_project(project_id):
    first = graphql(PROJECT, id=project_id)['node']
    if not first:
        raise GitHubError('Projectを読み取れません。')
    fields = list(pages(lambda cursor: first['fields'] if cursor is None else graphql(PROJECT, id=project_id, cursor=cursor)['node']['fields']))
    items = list(pages(lambda cursor: graphql(ITEMS, id=project_id, cursor=cursor)['node']['items']))
    issues = {}
    omitted = 0
    for item in items:
        issue = item.get('content') or {}
        if not issue.get('repository'):
            omitted += 1
            continue
        values = list(pages(lambda cursor: item['fieldValues'] if cursor is None else graphql(VALUES, id=item['id'], cursor=cursor)['node']['fieldValues']))
        normalized = {}
        for value in values:
            if value.get('field'):
                normalized[value['field']['id']] = value.get('number', value.get('iterationId', value.get('name')))
        issue['fields'] = normalized
        issue['repo'] = issue.pop('repository')['nameWithOwner']
        first_events = issue.pop('timelineItems')
        issue['events'] = [dict(at=e['createdAt'], closed=e['__typename'] == 'ClosedEvent') for e in pages(lambda cursor: first_events if cursor is None else graphql(EVENTS, id=issue['id'], cursor=cursor)['node']['timelineItems'])]
        # Node IDs survive repo moves and avoid #number collisions.
        issues[issue['id']] = issue
    milestone_issues = {}
    for mid in {i['milestone']['id'] for i in issues.values() if i.get('milestone')}:
        for issue in pages(lambda cursor: graphql(MILESTONE, id=mid, cursor=cursor)['node']['issues']):
            if issue['id'] in issues:
                milestone_issues[issue['id']] = issues[issue['id']]
                continue
            issue['repo'] = issue.pop('repository')['nameWithOwner']
            issue['fields'] = {}
            issue['events'] = milestone_issue_events(issue)
            milestone_issues[issue['id']] = issue
    return dict(id=project_id, title=first['title'], url=first['url'], fields=fields, issues=list(issues.values()), milestoneIssues=list(milestone_issues.values()), omitted=omitted, demo=False)


def fetch_repository_milestones(repo):
    """Read all milestones of the configured repository, including empty ones."""
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
        raise ValueError('repo')
    owner, name = repo.split('/')
    query = '''query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){
      milestones(first:100,after:$cursor){nodes{id title dueOn url state}
      pageInfo{hasNextPage endCursor}}}}'''
    def load(cursor):
        repository = graphql(query, owner=owner, name=name, cursor=cursor)['repository']
        if not repository:
            raise GitHubError('マイルストーンのrepoを読み取れません。')
        return repository['milestones']
    milestones = list(pages(load))
    issues = {}
    for milestone in milestones:
        for issue in pages(lambda cursor: graphql(MILESTONE, id=milestone['id'], cursor=cursor)['node']['issues']):
            issue['repo'] = issue.pop('repository')['nameWithOwner']
            issue['fields'] = {}
            issue['events'] = milestone_issue_events(issue)
            issues[issue['id']] = issue
    return dict(milestones=milestones, issues=list(issues.values()))
