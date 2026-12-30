import json
import unittest
from pathlib import Path
from unittest.mock import patch
from backend import control

ROOT = Path(__file__).resolve().parents[1]


def event(at, old, new, project='P'):
    return dict(__typename='ProjectV2ItemStatusChangedEvent', createdAt=at, previousStatus=old, status=new, project=dict(id=project))


def item(n, events, current='Done', more=False):
    content = dict(id=f'I_{n}', title=f't{n}', number=n, url=f'u{n}', state='CLOSED', createdAt='2026-12-01T00:00:00Z', closedAt=None,
                   repository=dict(nameWithOwner='o/r'), timelineItems=dict(nodes=events, pageInfo=dict(hasNextPage=more, endCursor='c' if more else None)))
    return dict(id=f'PVTI_{n}', current=dict(name=current) if current else None, content=content)


class FetchTests(unittest.TestCase):
    def fetch(self, items, more=None):
        calls = []

        def fake(query, **variables):
            calls.append((query, variables))
            if query is control.HEAD:
                return dict(node=dict(title='P', url='u', field=dict(options=[dict(name='Todo'), dict(name='Done')])))
            if query is control.ITEMS:
                return dict(node=dict(items=dict(nodes=items, pageInfo=dict(hasNextPage=False, endCursor=None))))
            return dict(node=dict(timelineItems=dict(nodes=more, pageInfo=dict(hasNextPage=False, endCursor=None))))
        with patch.object(control, 'graphql', fake):
            return control.fetch_control_project('P', 'Status'), calls

    def test_events_are_sorted_filtered_to_the_project_and_current_status_kept(self):
        events = [event('2026-12-03T00:00:00Z', 'Todo', 'Done'), event('2026-12-02T00:00:00Z', '', 'Todo'), event('2026-12-02T01:00:00Z', '', 'X', project='OTHER')]
        data, calls = self.fetch([item(1, events), dict(id='draft', content={})])
        self.assertEqual(data['statuses'], ['Todo', 'Done'])
        self.assertEqual(data['omitted'], 1)
        issue = data['issues'][0]
        self.assertEqual([(e['from'], e['to']) for e in issue['events']], [('', 'Todo'), ('Todo', 'Done')])
        self.assertEqual(issue['status'], 'Done')
        self.assertEqual(calls[1][1]['status'], 'Status')

    def test_missing_current_status_is_none_and_extra_event_pages_are_read(self):
        first = [event('2026-12-02T00:00:00Z', '', 'Todo')]
        data, calls = self.fetch([item(1, first, current=None, more=True)], more=[event('2026-12-03T00:00:00Z', 'Todo', 'Done')])
        issue = data['issues'][0]
        self.assertIsNone(issue['status'])
        self.assertEqual(len(issue['events']), 2)
        self.assertEqual(sum(1 for q, _ in calls if q is control.MORE), 1)

    def test_status_name_from_settings(self):
        self.assertEqual(control.status_name({'statusField': 'SINGLE_SELECT:ステータス'}), 'ステータス')
        self.assertEqual(control.status_name({}), 'Status')

    def test_queries_are_read_only(self):
        for query in (control.HEAD, control.ITEMS, control.MORE):
            self.assertNotIn('mutation', query)


class MergeTests(unittest.TestCase):
    def test_first_project_wins_and_statuses_keep_order(self):
        a = dict(title='A', statuses=['Todo', 'Done'], issues=[dict(id='1', events=['a'])], omitted=1)
        b = dict(title='B', statuses=['Todo', 'Review', 'Done'], issues=[dict(id='1', events=['b']), dict(id='2')], omitted=2)
        merged = control.merge_control([a, b])
        self.assertEqual(merged['statuses'], ['Todo', 'Done', 'Review'])
        self.assertEqual([i['id'] for i in merged['issues']], ['1', '2'])
        self.assertEqual(merged['issues'][0]['events'], ['a'])
        self.assertEqual(merged['omitted'], 3)

    def test_attach_scope_joins_epic_and_milestone_or_leaves_none(self):
        data = dict(issues=[dict(id='1'), dict(id='2')])
        logical = dict(issues=[dict(id='1', fields={'SINGLE_SELECT:epic': '検索'}, milestone=dict(title='v1'))])
        out = control.attach_scope(data, logical, 'SINGLE_SELECT:epic')
        self.assertEqual([(i['epic'], i['milestone']) for i in out['issues']], [('検索', 'v1'), (None, None)])
        self.assertTrue(out['scopeKnown'])
        out = control.attach_scope(data, None, 'SINGLE_SELECT:epic')
        self.assertFalse(out['scopeKnown'])


class FixtureTests(unittest.TestCase):
    def test_fixture_shape(self):
        data = json.loads((ROOT / 'fixtures/demo-control.json').read_text())
        self.assertEqual(data['statuses'][-1], 'Done')
        for issue in data['issues']:
            self.assertEqual({'id', 'number', 'title', 'url', 'repo', 'state', 'createdAt', 'closedAt', 'status', 'events'} - set(issue), set())


if __name__ == '__main__':
    unittest.main()
