import copy
import json
import os
from pathlib import Path
import tempfile
import sqlite3
import unittest
from backend.projects import validate, merge_projects, charts
from backend.store import Store

ROOT = Path(__file__).resolve().parents[1]

class ProjectTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT/'fixtures/demo.json').read_text())
        self.merged = merge_projects([self.data])
        self.selection = dict(iterationField='ITERATION:Sprint', enum='SINGLE_SELECT:チェックポイント', statusField='SINGLE_SELECT:Status')

    def test_merge_deduplicates_and_normalizes_fields(self):
        second = copy.deepcopy(self.data)
        second['fields'][0]['id'] = 'other-sprint'
        for issue in second['issues']:
            if 'sprint' in issue['fields']:
                issue['fields']['other-sprint'] = issue['fields'].pop('sprint')
        result = merge_projects([self.data, second])
        self.assertEqual(len(result['issues']), len(self.data['issues']))
        self.assertEqual(len(result['fields']), len(self.merged['fields']))
        self.assertEqual(result['issues'], self.merged['issues'])

    def test_unknown_plans_and_flow_not_invented(self):
        result = charts(self.merged, self.selection, [], '2026-12-25')
        self.assertTrue(result['currentIteration'])
        self.assertEqual(result['flow'], [])
        self.assertTrue(all(v['planned'] is None for v in result['report']['velocity']))
        self.assertTrue(result['epicBurn'])
        self.assertTrue(all(r['completed'] is None or r['completed'] <= 0 for r in result['epicBurn']))

    def test_only_actual_observations_supply_status_and_plan(self):
        from datetime import datetime, timezone
        it = self.merged['fields'][0]['configuration']['iterations'][0]
        stamp = datetime.fromisoformat(it['startDate']).replace(tzinfo=timezone.utc).timestamp()
        obs = [dict(at=stamp, issues=self.merged['issues'], fields=[self.selection['iterationField'], self.selection['statusField']])]
        result = charts(self.merged, self.selection, obs, '2026-12-25')
        self.assertEqual(len(result['flow']), 1)
        self.assertEqual(sum(result['flow'][0]['values'].values()), len(self.merged['issues']))
        row = next(v for v in result['report']['velocity'] if v['title'] == it['title'])
        self.assertEqual(row['plannedAt'], stamp)
        self.assertIsNotNone(row['planned'])

    def test_repo_scoped_release_and_sprint_period(self):
        issue = next(i for i in self.merged['issues'] if i.get('milestone'))
        selection = dict(self.selection, milestoneRepo='https://github.com/'+issue['repo'], sprintDays=7)
        result = charts(self.merged, selection, [], '2026-12-25')
        self.assertTrue(result['releaseBurn'])
        self.assertEqual({m['id'] for m in result['milestones']}, {i['milestone']['id'] for i in self.merged['issues'] if i.get('milestone') and i['repo']==issue['repo']})
        self.assertEqual(self.merged, merge_projects([self.data]))

    def test_flow_excludes_unobserved_number_not_issue_unset_values(self):
        numeric='NUMBER:ストーリーポイント'
        status=self.selection['statusField']
        issue=dict(id='one',repo='demo/api',state='OPEN',fields={status:'Todo'})
        observations=[dict(at=1,fields=[status],issues=[issue]),dict(at=2,fields=[status,numeric],issues=[issue])]
        result=charts(self.merged,dict(self.selection,numeric=numeric),observations,'2026-12-25')
        self.assertEqual(len(result['flow']),1)
        self.assertEqual(result['flow'][0]['values'],{'Todo':0})
        self.assertEqual(result['flowExcludedNumeric'],1)
        self.assertIn('Number未観測',result['evidence'])
        count_result=charts(self.merged,self.selection,observations,'2026-12-25')
        self.assertEqual([p['values'] for p in count_result['flow']],[{'Todo':1},{'Todo':1}])

    def test_additive_migration_and_restart(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            path = Path(folder)/'test.db'
            # Fixture from the pre-project-settings schema.
            with sqlite3.connect(path) as db:
                db.execute('CREATE TABLE goals (project TEXT, field TEXT, checkpoint TEXT, month TEXT, amount INTEGER, PRIMARY KEY(project,field,checkpoint,month))')
                db.execute('INSERT INTO goals VALUES(?,?,?,?,?)', ('old','field','kept','2026-12',9))
            original = Store(path)
            original.save_goal('demo', 'field', 'epic', '2027-01', 12)
            original.sync('original', lambda:self.data)
            project = validate(dict(name='first', sources=[dict(owner='owner',kind='user',number=1)]))
            original.save_project(project)
            project2 = validate(dict(name='second', sources=[dict(owner='org',kind='organization',number=2)]))
            original.save_project(project2)
            reopened = Store(path)
            self.assertEqual(reopened.goals('old', 'field')[0]['amount'], 9)
            self.assertEqual(len(reopened.projects()), 2)
            self.assertEqual(reopened.goals('demo', 'field')[0]['amount'], 12)
            self.assertEqual(reopened.cached('original')[1], self.data)
            self.assertEqual(len(reopened.observations('original')), 1)
            project['epic'] = 'saved-epic'
            reopened.save_project(project)
            self.assertEqual(Store(path).projects()[0]['epic'], 'saved-epic')

    def test_invalid_config(self):
        good = dict(name='test', sources=[dict(owner='owner',kind='user',number=1)])
        for update in (dict(sources=[]), dict(repos=['https://evil.test/a/b']), dict(sprintDays=0), dict(numeric=[])):
            with self.subTest(update=update), self.assertRaises(ValueError):
                validate(dict(good, **update))
