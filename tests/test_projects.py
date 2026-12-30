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

    def test_unknown_plans_not_invented(self):
        result = charts(self.merged, self.selection, [], '2026-12-25')
        self.assertTrue(result['currentIteration'])
        self.assertTrue(all(v['planned'] is None for v in result['report']['velocity']))
        self.assertTrue(result['epicBurn'])
        self.assertTrue(all(r['source'] == 'reconstructed' for r in result['epicBurn']))

    def test_only_actual_observations_supply_status_and_plan(self):
        from datetime import datetime, timezone
        it = self.merged['fields'][0]['configuration']['iterations'][0]
        stamp = datetime.fromisoformat(it['startDate']).replace(tzinfo=timezone.utc).timestamp()
        obs = [dict(at=stamp, issues=self.merged['issues'], fields=[self.selection['iterationField'], self.selection['statusField']])]
        result = charts(self.merged, self.selection, obs, '2026-12-25')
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

    def test_charts_stop_at_current_iteration(self):
        # iterations start 11-30, 12-14 (last day 12-27) and 12-28.
        def titles(now):
            r = charts(self.merged, dict(self.selection, enum='SINGLE_SELECT:チェックポイント'), [], now)
            return [v['title'] for v in r['report']['velocity']], [v['title'] for v in r['epicBurn']], r['report']['velocity']
        it = self.merged['fields'][0]['configuration']['iterations']
        names = [i['title'] for i in sorted(it, key=lambda i: i['startDate'])]
        for now, count in (('2026-12-13', 1), ('2026-12-14', 2), ('2026-12-27', 2), ('2026-12-28', 3), ('2027-03-01', 3), ('2020-01-01', 0)):
            with self.subTest(now=now):
                velocity, burn, _ = titles(now)
                self.assertEqual(velocity, names[:count])
                self.assertEqual(burn, names[:count])
        # the day the current iteration starts, before 17:00 JST its plan is still pending
        _, _, rows = titles('2026-12-28T10:00:00+09:00')
        self.assertEqual(rows[-1]['plannedStatus'], 'pending')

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


class BurndownFeedbackTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT/'fixtures/burndown-feedback.json').read_text())
        self.selection = dict(iterationField='sprint', iteration='i1', enum='epic', numeric='points')

    def rows(self, numeric='points', now='2026-12-28'):
        return charts(self.data, dict(self.selection, numeric=numeric), [], now)['epicBurn']

    def test_number_example_carries_added_baseline_and_consumes_upward(self):
        rows = self.rows()
        keys = ('startRemaining', 'added', 'completed', 'baseBefore', 'baseline', 'remaining')
        self.assertEqual([tuple(r[k] for k in keys) for r in rows],
                         [(10, 3, 4, 0, -3, 9), (9, 2, 5, -3, -5, 6), (6, 0, 2, -5, -5, 4)])
        self.assertEqual([r['remainingRange'] for r in rows], [[0, 6], [-3, 1], [-5, -1]])
        self.assertEqual([r['addedRange'] for r in rows], [[-3, 0], [-5, -3], [-5, -5]])
        self.assertEqual([r['completedRange'] for r in rows], [[6, 10], [1, 6], [-1, 1]])
        for r in rows:
            self.assertEqual(r['remainingRange'][1] - r['addedRange'][0], r['remaining'])

    def test_count_example_and_same_iteration_addition_completion(self):
        self.assertEqual([(r['added'],r['completed'],r['baseline'],r['remaining']) for r in self.rows('')],
                         [(1,1,-1,3),(1,1,-2,3),(0,1,-2,2)])
        self.data['issues'][-1]['events'][0]['at'] = '2026-12-18T03:00:00Z'
        rows = self.rows()
        self.assertEqual((rows[1]['added'], rows[1]['completed'], rows[1]['remaining']), (2,7,4))
        self.assertEqual(rows[1]['addedRange'], [-5,-3])

    def test_no_additions_and_reopen_restore_remaining(self):
        self.data['issues'] = self.data['issues'][:3]
        issue = self.data['issues'][0]
        issue['state'] = 'OPEN'
        issue['events'].append(dict(at='2026-12-22T03:00:00Z', closed=False))
        rows = self.rows()
        self.assertEqual([r['baseline'] for r in rows], [0,0,0])
        self.assertEqual((rows[2]['completed'],rows[2]['remaining']),(-4,5))
        self.assertEqual(rows[2]['remainingRange'],[0,5])
        self.assertEqual(rows[2]['completedRange'],[5,5])

    def test_unknown_number_history_and_future_are_not_zero(self):
        self.data['issues'][-1]['fields'].pop('points')
        rows = self.rows()
        self.assertEqual(rows[0]['remaining'],9)
        self.assertEqual((rows[1]['added'], rows[1]['remaining'], rows[1]['missingNumeric']), (0, 4, 1))
        self.assertEqual(rows[2]['baseline'], -3)
        self.assertTrue(all(r['source']=='reconstructed' for r in rows))
        self.data['issues'][-1]['fields']['points'] = 2
        self.data['issues'][0]['events'] = []
        self.assertTrue(all(r['remaining'] is None for r in self.rows()))
        self.assertTrue(all(r['remaining'] is None for r in self.rows(now='2026-12-01')))

    def test_future_missing_number_does_not_hide_earlier_period(self):
        self.data['issues'][-1]['fields'].pop('points')
        self.assertEqual(self.rows()[0]['remaining'],9)

    def test_entire_added_scope_can_finish_in_the_same_iteration(self):
        issue=self.data['issues'][3]
        issue.update(state='CLOSED',events=[dict(at='2026-12-10T03:00:00Z',closed=True)])
        self.data['issues']=[issue]
        rows=self.rows()
        self.assertEqual((rows[0]['startRemaining'],rows[0]['added'],rows[0]['completed'],rows[0]['remaining']),(0,3,3,0))
        self.assertEqual(rows[0]['completedRange'],[-3,0])
        self.assertEqual(rows[0]['addedRange'],[-3,-3])
        self.assertEqual(rows[1]['baseline'],-3)

    def test_old_observations_are_not_claimed_as_assignment_event_history(self):
        from datetime import datetime, timezone
        stamp=datetime(2026,12,7,tzinfo=timezone.utc).timestamp()
        observed=copy.deepcopy(self.data['issues'])
        for issue in observed:
            issue['fields'].update(epic='Different',points=100)
        result=charts(self.data,self.selection,[dict(at=stamp,fields=['epic','points'],issues=observed)],'2026-12-28')
        self.assertEqual(result['epicBurn'],self.rows())
        self.assertIn('再構成',result['evidence'])


class ReleaseBurndownTests(BurndownFeedbackTests):
    """Release keeps the epic numeric contract, including unknowns and reopening."""
    def setUp(self):
        super().setUp()
        self.milestone = dict(id='release', title='Release', url='', dueOn=None)
        for issue in self.data['issues']:
            issue['milestone'] = self.milestone
        self.selection.update(milestone='release', milestoneRepo='https://github.com/demo/api')

    def rows(self, numeric='points', now='2026-12-28'):
        return charts(self.data, dict(self.selection, numeric=numeric), [], now)['releaseBurn']

    def test_same_scope_is_identical_to_epic_and_iteration_selection_does_not_filter(self):
        for numeric in ('', 'points'):
            result = charts(self.data, dict(self.selection, numeric=numeric, iteration='i3'), [], '2026-12-28')
            self.assertEqual(result['releaseBurn'], result['epicBurn'])
            self.assertEqual(result['releaseBurn'], self.rows(numeric))

    def test_repo_milestone_and_project_external_scope(self):
        expected = self.rows()
        filtered = charts(self.data, dict(self.selection, repos=['https://github.com/demo/other']), [], '2026-12-28')
        self.assertEqual(filtered['releaseBurn'], expected)
        wrong_milestone = copy.deepcopy(self.data['issues'][3])
        wrong_milestone.update(id='other-milestone', milestone=dict(self.milestone, id='other'))
        wrong_repo = copy.deepcopy(self.data['issues'][3])
        wrong_repo.update(id='other-repo', repo='demo/other')
        self.data['milestoneIssues'] = copy.deepcopy(self.data['issues']) + [wrong_milestone, wrong_repo]
        self.assertEqual(self.rows(), expected)
        outside = copy.deepcopy(self.data['issues'][3])
        outside.update(id='not-in-project', fields={'points':6})
        self.data['milestoneIssues'].append(outside)
        # Project repo filters do not narrow the configured release repository.
        result = charts(self.data, dict(self.selection, repos=['https://github.com/demo/other']), [], '2026-12-28')
        self.assertEqual([(r['added'],r['completed'],r['baseline'],r['remaining']) for r in result['releaseBurn']],
                         [(9,4,-9,15),(2,5,-11,12),(0,2,-11,10)])
        outside['fields'] = {}
        rows = self.rows()
        self.assertEqual((rows[0]['added'], rows[0]['remaining'], rows[0]['missingNumeric']), (3, 9, 1))
        self.assertTrue(all(r['remaining'] is not None and r['baseline'] is not None for r in rows))
        self.assertEqual([r['remaining'] for r in self.rows('')], [4,4,3])

    def test_current_milestone_is_not_replaced_by_old_observations(self):
        from datetime import datetime, timezone
        observed = copy.deepcopy(self.data['issues'])
        for issue in observed:
            issue['milestone'] = dict(self.milestone, id='old')
        stamp = datetime(2026,12,7,tzinfo=timezone.utc).timestamp()
        result = charts(self.data, self.selection, [dict(at=stamp,fields=['epic','points'],issues=observed)], '2026-12-28')
        self.assertEqual(result['releaseBurn'], self.rows())


class EpicOrderTests(unittest.TestCase):
    def setUp(self):
        self.merged = merge_projects([json.loads((ROOT/'fixtures/demo.json').read_text())])
        self.selection = dict(iterationField='ITERATION:Sprint', enum='SINGLE_SELECT:チェックポイント', statusField='SINGLE_SELECT:Status')
        self.base = charts(self.merged, self.selection, [], '2026-12-25')

    def test_missing_key_keeps_existing_behaviour(self):
        project = validate(dict(name='n', sources=[dict(owner='o', kind='user', number=1)]))
        self.assertEqual(project['epicOrder'], [])
        self.assertEqual(self.base['epics'], sorted(self.base['epics']))
        self.assertEqual(self.base['epicOrderUnknown'], [])

    def test_order_comes_first_new_epics_last_unknown_ignored(self):
        names = self.base['epics']
        order = ['消えたepic', names[2], names[0]]
        result = charts(self.merged, dict(self.selection, epicOrder=order), [], '2026-12-25')
        self.assertEqual(result['epics'], [names[2], names[0]] + [n for n in names if n not in (names[2], names[0])])
        self.assertEqual(result['epicOrderUnknown'], ['消えたepic'])
        self.assertEqual(result['epic'], names[2])  # default epic is the first in the configured order
        chosen = charts(self.merged, dict(self.selection, epicOrder=order, epic=names[1]), [], '2026-12-25')
        self.assertEqual(chosen['epic'], names[1])

    def test_validate_dedupes_and_rejects_bad_values(self):
        base = dict(name='n', sources=[dict(owner='o', kind='user', number=1)])
        self.assertEqual(validate(dict(base, epicOrder=['b', 'a', 'b']))['epicOrder'], ['b', 'a'])
        for bad in ('a', [1], [''], ['y' * 301], [str(n) for n in range(501)]):
            with self.assertRaises(ValueError):
                validate(dict(base, epicOrder=bad))
