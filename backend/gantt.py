"""Gantt tab data: sub issue hierarchy, dependencies (blockedBy) and date fields. Read-only, no AI.

Kept apart from fetch_project so the dashboard cache stays small: this query asks for
parent / blockedBy and date values only, and has its own sync key and cache entry.
"""
from datetime import date, timedelta

from .github import graphql, pages

ISSUE_REF = 'id number title url state repository{nameWithOwner}'
ITEMS = '''query($id:ID!,$cursor:String) { node(id:$id) {... on ProjectV2 {
 items(first:100,after:$cursor) {nodes{id
 content{... on Issue{''' + ISSUE_REF + '''
  parent{''' + ISSUE_REF + ''' parent{''' + ISSUE_REF + '''}}
  blockedBy(first:30){totalCount nodes{''' + ISSUE_REF + '''}}
 }}
 fieldValues(first:100){nodes{
 ... on ProjectV2ItemFieldDateValue{date field{... on ProjectV2Field{id}}}
 ... on ProjectV2ItemFieldIterationValue{startDate duration field{... on ProjectV2IterationField{id}}}
 } pageInfo{hasNextPage endCursor}}
 } pageInfo{hasNextPage endCursor}} } } }'''
VALUES = '''query($id:ID!,$cursor:String) {node(id:$id){... on ProjectV2Item{
 fieldValues(first:100,after:$cursor){nodes{
 ... on ProjectV2ItemFieldDateValue{date field{... on ProjectV2Field{id}}}
 ... on ProjectV2ItemFieldIterationValue{startDate duration field{... on ProjectV2IterationField{id}}}
 } pageInfo{hasNextPage endCursor}} } } }'''
FIELDS = '''query($id:ID!) { node(id:$id) { ... on ProjectV2 { title url fields(first:100) { nodes {
 ... on ProjectV2Field {id name dataType}
 ... on ProjectV2IterationField {id name dataType}
 } pageInfo{hasNextPage} } } } }'''


def ref(node):
    """Compact issue reference. Anything the API did not return stays absent, never guessed."""
    if not node:
        return None
    return dict(id=node['id'], number=node['number'], title=node['title'], url=node['url'], state=node['state'], repo=node['repository']['nameWithOwner'])


def iteration_end(start, duration):
    return (date.fromisoformat(start) + timedelta(days=duration - 1)).isoformat()


def fetch_gantt_project(project_id):
    head = graphql(FIELDS, id=project_id)['node']
    if not head:
        from .github import GitHubError
        raise GitHubError('Projectを読み取れません。')
    # Date and iteration fields only; 100 fields cover every Project in practice (stated limit).
    fields = [f for f in head['fields']['nodes'] if f.get('dataType') in ('DATE', 'ITERATION')]
    issues, omitted = {}, 0
    for item in pages(lambda cursor: graphql(ITEMS, id=project_id, cursor=cursor)['node']['items']):
        content = item.get('content') or {}
        if not content.get('repository'):
            omitted += 1
            continue
        values = list(pages(lambda cursor: item['fieldValues'] if cursor is None else graphql(VALUES, id=item['id'], cursor=cursor)['node']['fieldValues']))
        dates, iterations = {}, {}
        for value in values:
            fid = (value.get('field') or {}).get('id')
            if not fid:
                continue
            if value.get('date'):
                dates[fid] = value['date']
            elif value.get('startDate'):
                iterations[fid] = dict(start=value['startDate'], end=iteration_end(value['startDate'], value['duration']))
        parent = ref(content.get('parent'))
        if parent:
            parent['parent'] = ref((content['parent'] or {}).get('parent'))
        blocked = content.get('blockedBy') or {'totalCount': 0, 'nodes': []}
        issues[content['id']] = dict(ref(content), parent=parent, blockedBy=[ref(n) for n in blocked['nodes']],
                                     blockedByTotal=blocked['totalCount'], dates=dates, iterations=iterations)
    return dict(title=head['title'], url=head['url'], fields=fields, issues=list(issues.values()), omitted=omitted)


def merge_gantt(packets):
    """Same name/type fields of several Projects share one id (as in merge_projects); first value wins."""
    fields, issues = {}, {}
    for data in packets:
        mapping = {}
        for field in data['fields']:
            fid = field['dataType'] + ':' + field['name']
            mapping[field['id']] = fid
            fields.setdefault(fid, dict(id=fid, name=field['name'], dataType=field['dataType']))
        for issue in data['issues']:
            dates = {mapping[k]: v for k, v in issue['dates'].items() if k in mapping}
            iterations = {mapping[k]: v for k, v in issue['iterations'].items() if k in mapping}
            if issue['id'] in issues:
                issues[issue['id']]['dates'] = {**dates, **issues[issue['id']]['dates']}
                issues[issue['id']]['iterations'] = {**iterations, **issues[issue['id']]['iterations']}
            else:
                issues[issue['id']] = dict(issue, dates=dates, iterations=iterations)
    return dict(title=' / '.join(p['title'] for p in packets), fields=list(fields.values()), issues=list(issues.values()),
                omitted=sum(p.get('omitted', 0) for p in packets))
