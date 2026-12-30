"""Control chart data: when each issue entered each Status. Read-only, no AI.

GitHub records every Status change of a Project item as a ProjectV2ItemStatusChangedEvent on the issue
timeline (previousStatus / status are option names). This module only collects those events plus the
current Status; the cycle time itself is computed in the UI from the Status the user picks.
Own sync key and cache entry, so the dashboard cache stays small (same idea as gantt.py).
"""
from .github import GitHubError, graphql, pages

EVENTS_FIELDS = '''timelineItems(first:100,%sitemTypes:[PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]){
 nodes{__typename ... on ProjectV2ItemStatusChangedEvent{createdAt previousStatus status project{id}}}
 pageInfo{hasNextPage endCursor}}'''
HEAD = '''query($id:ID!,$status:String!) { node(id:$id) { ... on ProjectV2 { title url
 field(name:$status){... on ProjectV2SingleSelectField{options{name}}} } } }'''
ITEMS = '''query($id:ID!,$cursor:String,$status:String!) { node(id:$id) {... on ProjectV2 {
 items(first:100,after:$cursor) {nodes{id
 current:fieldValueByName(name:$status){... on ProjectV2ItemFieldSingleSelectValue{name}}
 content{... on Issue{id title number url state createdAt closedAt repository{nameWithOwner}
 ''' + EVENTS_FIELDS % '' + '''}}
 } pageInfo{hasNextPage endCursor}} } } }'''
MORE = '''query($id:ID!,$cursor:String) {node(id:$id){... on Issue{
 ''' + EVENTS_FIELDS % 'after:$cursor,' + ''' } } }'''


def status_name(config):
    """Project settings keep the Status field as 'SINGLE_SELECT:<name>'."""
    field = (config or {}).get('statusField') or ''
    return field.split(':', 1)[1] if ':' in field else 'Status'


def fetch_control_project(project_id, status='Status'):
    head = graphql(HEAD, id=project_id, status=status)['node']
    if not head:
        raise GitHubError('Projectを読み取れません。')
    options = [o['name'] for o in (head.get('field') or {}).get('options', [])]
    issues, omitted = {}, 0
    for item in pages(lambda cursor: graphql(ITEMS, id=project_id, cursor=cursor, status=status)['node']['items']):
        issue = item.get('content') or {}
        if not issue.get('repository'):
            omitted += 1
            continue
        first = issue['timelineItems']
        nodes = pages(lambda cursor: first if cursor is None else graphql(MORE, id=issue['id'], cursor=cursor)['node']['timelineItems'])
        # Only this Project's events: the same issue may sit in other Projects.
        events = sorted(({'at': e['createdAt'], 'from': e['previousStatus'], 'to': e['status']} for e in nodes if e.get('project', {}).get('id') == project_id),
                        key=lambda e: e['at'])
        issues[issue['id']] = dict(id=issue['id'], number=issue['number'], title=issue['title'], url=issue['url'], repo=issue['repository']['nameWithOwner'],
                                   state=issue['state'], createdAt=issue['createdAt'], closedAt=issue['closedAt'],
                                   status=(item.get('current') or {}).get('name'), events=events)
    return dict(title=head['title'], url=head['url'], statusField=status, statuses=options, issues=list(issues.values()), omitted=omitted)


def merge_control(packets):
    """First Project wins for an issue in several Projects (as merge_gantt); Status options keep first-seen order."""
    statuses, issues, omitted = [], {}, 0
    for data in packets:
        statuses += [s for s in data['statuses'] if s not in statuses]
        for issue in data['issues']:
            issues.setdefault(issue['id'], issue)
        omitted += data.get('omitted', 0)
    return dict(title=' / '.join(p['title'] for p in packets), statuses=statuses, issues=list(issues.values()), omitted=omitted)


def attach_scope(data, logical, epic_field):
    """Join the epic / milestone of each issue from the dashboard cache (cheap, read at request time).

    Absent logical cache or field -> None, never guessed.
    """
    known = {i['id']: i for i in (logical or {}).get('issues', [])}
    issues = []
    for issue in data['issues']:
        source = known.get(issue['id'])
        epic = (source or {}).get('fields', {}).get(epic_field) if epic_field else None
        milestone = ((source or {}).get('milestone') or {}).get('title')
        issues.append(dict(issue, epic=epic if isinstance(epic, str) else None, milestone=milestone))
    return dict(data, issues=issues, scopeKnown=bool(logical))
