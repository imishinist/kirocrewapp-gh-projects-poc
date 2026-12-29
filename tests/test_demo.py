"""The public demo is fixed synthetic data, never a stored observation."""
import copy
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.request import urlopen
from backend.projects import charts
from backend import server
import os
import tempfile
import threading
from http.server import HTTPServer
from backend.store import Store

ROOT = Path(__file__).resolve().parents[1]


class DemoFixtureTests(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads((ROOT/'fixtures/demo-project.json').read_text())

    def result(self, numeric='', **selection):
        f = self.fixture
        return charts(f['data'], dict(f['selection'], numeric=numeric, **selection), f['observations'], f['now'])

    def test_inventory_and_snapshot_consistency(self):
        f = self.fixture
        issues = f['data']['issues']
        self.assertEqual(len(issues), 40)
        self.assertEqual(len({i['id'] for i in issues}), 40)
        self.assertEqual(len(f['data']['fields'][0]['configuration']['iterations']), 6)
        self.assertEqual(len({i['fields']['SINGLE_SELECT:チェックポイント'] for i in issues}), 3)
        self.assertEqual(len({i['milestone']['id'] for i in issues}), 2)
        self.assertEqual(len(f['observations']), 9)
        self.assertEqual(f['observations'][-1]['issues'], [dict(id=i['id'],repo=i['repo'],state=i['state'],fields=i['fields']) for i in issues])
        self.assertEqual([r['month'] for r in self.result()['report']['monthly']], ['2026-10','2026-11','2026-12'])

    def test_fixed_count_and_number_totals(self):
        before = copy.deepcopy(self.fixture)
        for numeric, planned, completed, bases, last_flow in (
            ('', 6, [7,7,7,6,3,0], [-3,-6,-9,-12,-13,None], {'Done':35,'In Progress':2,'Todo':3}),
            ('NUMBER:ストーリーポイント',20,[23,23,23,18,10,0],[-7,-14,-21,-28,-31,None],{'Done':134,'In Progress':5,'Todo':16}),
        ):
            with self.subTest(numeric=numeric):
                r = self.result(numeric)
                self.assertEqual(r['currentIteration'], 'demo-i5')
                self.assertEqual([v['planned'] for v in r['report']['velocity']], [planned]*5+[None])
                self.assertEqual([v['value'] for v in r['report']['velocity']], completed)
                self.assertEqual([v['baseline'] for v in r['epicBurn']], bases)
                self.assertEqual(r['flow'][-1]['values'], last_flow)
                self.assertGreater(len({tuple(sorted(o['values'].items())) for o in r['flow']}), 5)
                rows = {v['date']:v for v in r['report']['burn']}
                self.assertEqual([rows[d]['ideal'] for d in ['2026-12-18','2026-12-19','2026-12-20']], [15.5 if numeric else 4]*3)
                self.assertGreater(rows['2026-12-16']['remaining'], rows['2026-12-15']['remaining'])
                self.assertLess(rows['2026-12-18']['remaining'], rows['2026-12-16']['remaining'])
                self.assertTrue(all(v['source']=='reconstructed' for v in r['epicBurn']))
                self.assertEqual(r['report']['missingHistory'], 0)
                self.assertEqual(r['report']['missingNumeric'], 0)
                for epic in r['epics']:
                    self.assertEqual(len(self.result(numeric,epic=epic)['epicBurn']),6)
                for milestone in r['milestones']:
                    release = self.result(numeric,milestone=milestone['id'])['releaseBurn']
                    self.assertTrue(any(v['completed'] is not None and v['completed']>0 for v in release))
                    self.assertTrue(any(v['added'] is not None and v['added']>0 for v in release))
                    self.assertTrue(all(v['source']=='reconstructed' for v in release))
                    self.assertIsNone(release[-1]['remaining'])
                empty = self.result(numeric,iteration='demo-i6')
                self.assertEqual(empty['report']['total'],0)
                self.assertEqual(empty['flow'],r['flow'])
        self.assertEqual(self.fixture, before)


class DemoApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = HTTPServer(('127.0.0.1',0),server.Handler)
        cls.thread = threading.Thread(target=cls.http.serve_forever,daemon=True)
        cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.http.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join()

    def test_demo_never_calls_github_or_store_writes(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            store = Store(Path(folder)/'isolated.sqlite3')
            config = dict(id='user-project',name='kept',sources=[])
            store.save_project(config)
            with patch.object(server,'STORE',store), patch.object(server,'authorized',return_value=True), patch.object(server,'fetch_project',side_effect=AssertionError('GitHub')), patch.object(store,'sync',side_effect=AssertionError('sync')), patch.object(store,'save_project',side_effect=AssertionError('settings')), patch.object(store,'observations',side_effect=AssertionError('observations')):
                packet = json.load(urlopen(self.url+'/api/project-report?id=demo'))
            self.assertEqual(store.projects(),[config])
            with store.connect() as db:
                self.assertEqual(db.execute('SELECT COUNT(*) FROM snapshots').fetchone()[0],0)
                self.assertEqual(db.execute('SELECT COUNT(*) FROM cache').fetchone()[0],0)
        self.assertEqual(len(packet['data']['issues']),40)
        self.assertEqual(len(packet['flow']),9)
        self.assertEqual(len(packet['releaseBurn']),6)
        self.assertEqual(packet['report']['today'],'2026-12-25')
        self.assertIn('実測履歴ではありません',packet['evidence'])
        self.assertIn('架空',packet['evidence'])
