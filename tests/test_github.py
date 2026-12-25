import copy
import unittest
from unittest.mock import patch
from backend.github import fetch_project, fetch_repository_milestones, PROJECT, ITEMS, VALUES, EVENTS, MILESTONE


def connection(nodes, cursor=None):
    return dict(nodes=nodes,pageInfo=dict(hasNextPage=bool(cursor),endCursor=cursor))


class AdapterTests(unittest.TestCase):
    def test_repository_milestones_include_empty_and_all_issue_pages(self):
        milestone=dict(id='m1',title='Release',dueOn=None,url='https://github.com/a/b/milestone/1',state='OPEN')
        def query(q,**v):
            if 'milestones(first:100' in q:
                return dict(repository=dict(milestones=connection([milestone,dict(milestone,id='empty',title='Empty')])) )
            if q==MILESTONE:
                if v['id']=='empty':return dict(node=dict(issues=connection([])))
                n=2 if v.get('cursor') else 1
                issue=dict(id='issue'+str(n),repository=dict(nameWithOwner='a/b'),milestone=milestone)
                return dict(node=dict(issues=connection([issue],None if n==2 else 'next')))
            if q==EVENTS:return dict(node=dict(timelineItems=connection([])))
            raise AssertionError(q)
        with patch('backend.github.graphql',side_effect=query):
            result=fetch_repository_milestones('a/b')
        self.assertEqual([m['id'] for m in result['milestones']],['m1','empty'])
        self.assertEqual([i['id'] for i in result['issues']],['issue1','issue2'])
        self.assertEqual(result['issues'][0]['fields'],{})

    def test_nested_connections_continue_without_refetching_first_page(self):
        issue=dict(id='issue-node',number=1,title='test',url='https://github.com/example/test/issues/1',state='OPEN',createdAt='2026-12-01T00:00:00Z',closedAt=None,repository=dict(nameWithOwner='example/test'),milestone=None,timelineItems=connection([dict(__typename='ClosedEvent',createdAt='2026-12-02T00:00:00Z')],'event-next'))
        item=dict(id='item-node',content=issue,fieldValues=connection([dict(number=0,field=dict(id='points'))],'value-next'))
        def query(q,**v):
            cursor=v.get('cursor')
            if q==PROJECT:
                fields=connection([dict(id='points',name='Points',dataType='NUMBER')],'field-next') if not cursor else connection([dict(id='checkpoint',name='Checkpoint',dataType='SINGLE_SELECT')])
                return dict(node=dict(id='project',title='test',url='https://github.com/users/example/projects/1',fields=fields))
            if q==ITEMS:return dict(node=dict(items=connection([copy.deepcopy(item)])))
            if q==VALUES:
                self.assertEqual(cursor,'value-next')
                return dict(node=dict(fieldValues=connection([dict(name='更新',optionId='o',field=dict(id='checkpoint'))])))
            if q==EVENTS:
                self.assertEqual(cursor,'event-next')
                return dict(node=dict(timelineItems=connection([dict(__typename='ReopenedEvent',createdAt='2026-12-03T00:00:00Z')])))
            self.fail('unexpected query')
        with patch('backend.github.graphql',side_effect=query) as mocked:
            data=fetch_project('project')
        self.assertEqual(mocked.call_count,5)
        self.assertEqual(len(data['fields']),2)
        self.assertEqual(data['issues'][0]['fields'],dict(points=0,checkpoint='更新'))
        self.assertEqual([e['closed'] for e in data['issues'][0]['events']],[True,False])
