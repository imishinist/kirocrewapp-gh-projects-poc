import json
import threading
import unittest
import tempfile
import os
from http.server import HTTPServer
from pathlib import Path
from urllib.request import urlopen
from unittest.mock import patch
from backend import gantt, server
from backend.store import Store

REPO = {'nameWithOwner': 'o/r'}


def node(n, **extra):
    return dict(id=f'I_{n}', number=n, title=f't{n}', url=f'https://github.com/o/r/issues/{n}', state='OPEN', repository=REPO, **extra)


def item(n, values, parent=None, blocked=(), total=None):
    content = node(n, parent=parent, blockedBy=dict(totalCount=len(blocked) if total is None else total, nodes=list(blocked)))
    return dict(id=f'PVTI_{n}', content=content, fieldValues=dict(nodes=values, pageInfo=dict(hasNextPage=False, endCursor=None)))


class FetchTests(unittest.TestCase):
    def run_fetch(self, pages_of_items, extra_values=None):
        calls = []

        def fake(query, **variables):
            calls.append(variables)
            if query is gantt.FIELDS:
                return dict(node=dict(title='P', url='u', fields=dict(pageInfo=dict(hasNextPage=False), nodes=[
                    dict(id='F_start', name='Start date', dataType='DATE'), dict(id='F_it', name='iteration', dataType='ITERATION'), {}])))
            if query is gantt.ITEMS:
                page = pages_of_items[0 if variables.get('cursor') is None else 1]
                return dict(node=dict(items=dict(nodes=page, pageInfo=dict(hasNextPage=page is pages_of_items[0] and len(pages_of_items) > 1, endCursor='c1'))))
            return dict(node=dict(fieldValues=dict(nodes=extra_values, pageInfo=dict(hasNextPage=False, endCursor=None))))
        with patch.object(gantt, 'graphql', fake):
            return gantt.fetch_gantt_project('P'), calls

    def test_parent_dependencies_dates_and_iteration_end(self):
        start = dict(date='2026-12-01', field=dict(id='F_start'))
        it = dict(startDate='2026-12-14', duration=14, field=dict(id='F_it'))
        parent = dict(node(100), parent=node(101))
        data, calls = self.run_fetch([[item(1, [start, it], parent=parent, blocked=[node(2)], total=40), dict(id='draft', content={})]])
        self.assertEqual([f['dataType'] for f in data['fields']], ['DATE', 'ITERATION'])
        self.assertEqual(data['omitted'], 1)
        issue = data['issues'][0]
        self.assertEqual(issue['dates'], {'F_start': '2026-12-01'})
        self.assertEqual(issue['iterations'], {'F_it': {'start': '2026-12-14', 'end': '2026-12-27'}})
        self.assertEqual((issue['parent']['number'], issue['parent']['parent']['number']), (100, 101))
        self.assertEqual((len(issue['blockedBy']), issue['blockedByTotal']), (1, 40))  # truncated list is reported, not hidden

    def test_pages_items_and_more_field_values(self):
        first = item(1, [])
        first['fieldValues']['pageInfo'] = dict(hasNextPage=True, endCursor='v1')
        later = dict(date='2027-01-05', field=dict(id='F_start'))
        data, _ = self.run_fetch([[first], [item(2, [])]], extra_values=[later])
        self.assertEqual([i['number'] for i in data['issues']], [1, 2])
        self.assertEqual(data['issues'][0]['dates'], {'F_start': '2027-01-05'})

    def test_merge_shares_field_ids_and_keeps_first_value(self):
        def part(fid, d):
            return dict(title='P', fields=[dict(id=fid, name='Start date', dataType='DATE')], omitted=0, issues=[dict(
                id='I_1', number=1, title='t', url='u', state='OPEN', repo='o/r', parent=None, blockedBy=[], blockedByTotal=0, dates={fid: d}, iterations={})])
        merged = gantt.merge_gantt([part('A', '2026-01-01'), part('B', '2026-02-02')])
        self.assertEqual([f['id'] for f in merged['fields']], ['DATE:Start date'])
        self.assertEqual(merged['issues'][0]['dates'], {'DATE:Start date': '2026-01-01'})

    def test_no_write_operations(self):
        for query in (gantt.ITEMS, gantt.VALUES, gantt.FIELDS):
            self.assertNotIn('mutation', query)


class GanttApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = HTTPServer(('127.0.0.1', 0), server.Handler)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.http.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join()

    def test_fixture_server_serves_the_demo(self):
        with patch.object(server, 'FIXTURE', True):
            packet = json.load(urlopen(self.url + '/api/gantt?id=demo'))
        self.assertFalse(packet['stale'])
        self.assertTrue(any(i['parent'] and i['parent']['id'] == 'I_100' for i in packet['data']['issues']))
        self.assertTrue(any(i['blockedBy'] for i in packet['data']['issues']))

    def test_live_path_uses_its_own_cache_entry_and_gh_loaders(self):
        from urllib.error import HTTPError
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder) / 'p.db')
            store.save_project(dict(id='A', name='A', sources=[dict(owner='o', number=1, kind='organization')]))
            part = dict(title='P', fields=[], issues=[], omitted=0)
            with patch.object(server, 'authorized', return_value=True), patch.object(server, 'STORE', store), \
                    patch.object(server, 'resolve', return_value='PVT') as resolved, patch.object(server, 'fetch_gantt_project', return_value=part) as fetched:
                first = json.load(urlopen(self.url + '/api/gantt?id=A', timeout=5))
                second = json.load(urlopen(self.url + '/api/gantt?id=A', timeout=5))
                self.assertEqual(first['data']['title'], 'P')
                self.assertEqual(fetched.call_count, 1)  # second answer comes from the 5 minute cache
                self.assertFalse(second['stale'])
                with self.assertRaises(HTTPError) as e:
                    urlopen(self.url + '/api/gantt?id=missing', timeout=5)
                self.assertEqual(e.exception.code, 404)


if __name__ == '__main__':
    unittest.main()
