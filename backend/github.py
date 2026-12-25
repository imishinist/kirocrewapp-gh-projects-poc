"""Read-only GitHub adapter. gh keeps credentials in the OS keyring."""
import json
import re
import subprocess


class GitHubError(Exception):
    pass


def gh(args):
    try:
        result = subprocess.run(['gh', *args], capture_output=True, text=True, timeout=90)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise GitHubError('ghを実行できません。認証と接続を確認してください。') from exc
    if result.returncode:
        # Never return stderr: it may contain credential material.
        raise GitHubError('GitHub読取失敗。gh認証、repo/read:project権限、API制限を確認してください。')
    return json.loads(result.stdout)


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
 repository{nameWithOwner} milestone{id title dueOn url state}}
 pageInfo{hasNextPage endCursor}} } } }'''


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
            issue['events'] = [dict(at=e['createdAt'], closed=e['__typename'] == 'ClosedEvent') for e in pages(lambda cursor: graphql(EVENTS, id=issue['id'], cursor=cursor)['node']['timelineItems'])]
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
            issue['events'] = [dict(at=e['createdAt'], closed=e['__typename']=='ClosedEvent') for e in pages(lambda cursor: graphql(EVENTS, id=issue['id'], cursor=cursor)['node']['timelineItems'])]
            issues[issue['id']] = issue
    return dict(milestones=milestones, issues=list(issues.values()))
