import copy
import json
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from backend.metrics import day, weekdays, closed_at, report, forecast, weight
from backend.github import pages, graphql, GitHubError, resolve
from backend.store import Store

DATA=json.loads((Path(__file__).parents[1]/'fixtures/demo.json').read_text())
NOW='2026-12-25T12:00:00+09:00'
SEL={'iterationField':'sprint','iteration':'dec2','enum':'checkpoint'}


class MetricsTests(unittest.TestCase):
    def test_jst_boundary(self):
        self.assertEqual(str(day('2026-12-01T16:00:00Z')), '2026-12-02')
        self.assertEqual(str(day('2026-12-01T16:00:00Z','UTC')), '2026-12-01')

    def test_weekends(self):
        self.assertEqual(len(weekdays(date(2026,12,14),date(2026,12,27))),10)

    def test_reopen(self):
        issue=DATA['issues'][11]
        self.assertTrue(closed_at(issue,date(2026,12,15),'Asia/Tokyo'))
        self.assertFalse(closed_at(issue,date(2026,12,16),'Asia/Tokyo'))

    def test_empty_iteration_only_scopes_burn(self):
        base=report(DATA,SEL,now=NOW)
        empty=report(DATA,{**SEL,'iteration':'empty'},now=NOW)
        self.assertEqual((empty['total'],empty['done'],empty['remaining']),(0,0,0))
        self.assertEqual(empty['velocity'],base['velocity'])
        self.assertEqual(empty['progress'],base['progress'])
        self.assertEqual(empty['monthly'],base['monthly'])
        self.assertEqual(empty['milestones'],base['milestones'])
        self.assertEqual(len(empty['velocity']),3)

    def test_closed_without_events_has_current_state_but_unknown_history(self):
        data=copy.deepcopy(DATA)
        issue=data['issues'][5]
        issue['events']=[]
        self.assertEqual(issue['state'],'CLOSED')
        self.assertIsNone(closed_at(issue,date(2026,12,15),'Asia/Tokyo'))
        r=report(data,SEL,now=NOW)
        self.assertEqual((r['done'],r['remaining']),(6,7))
        self.assertEqual(sum(p['done'] for p in r['progress']),11)
        self.assertEqual(r['missingHistory'],1)
        self.assertTrue(all(p['remaining'] is None for p in r['burn']))
        self.assertIsNone(r['velocity'][1]['value'])
        self.assertEqual(sum(m['count'] for m in r['monthly']),10)
        self.assertEqual(forecast(data['issues'],date(2026,12,25),'Asia/Tokyo')['remaining'],7)
        self.assertEqual(forecast(data['issues'],date(2026,12,25),'Asia/Tokyo')['sample'],10)
        self.assertIsNone(forecast(data['issues'],date(2026,12,25),'Asia/Tokyo')['date'])
        self.assertIsNone(forecast([issue],date(2026,12,25),'Asia/Tokyo')['date'])
        goal=dict(checkpoint=issue['fields']['checkpoint'],month='2027-01',amount=2)
        self.assertIsNone(report(data,SEL,[goal],now=NOW)['goals'][0]['forecast'])

    def test_burn_count(self):
        r=report(DATA,SEL,now=NOW)
        self.assertEqual((r['total'],r['done'],r['remaining']), (13,6,7))
        self.assertEqual(len(r['burn']),14)
        self.assertEqual(r['due'],'2026-12-27')
        self.assertFalse(r['overdue'])

    def test_overdue_future(self):
        r=report(DATA,SEL,now='2027-01-01T00:00:00Z')
        self.assertTrue(r['overdue'])
        early=report(DATA,SEL,now='2026-12-15T00:00:00Z')
        self.assertIsNone(early['burn'][-1]['remaining'])

    def test_calendar_keeps_weekends_and_ideal_only_burns_on_weekdays(self):
        for numeric in ('', 'points'):
            for start, duration, fractions in (
                ('2026-12-11',5,[2/3,2/3,2/3,1/3,0]),
                ('2026-12-12',4,[1,1,.5,0]),
                ('2026-12-10',4,[.5,0,0,0]),
                ('2026-12-12',2,[1,1]),
            ):
                with self.subTest(numeric=numeric,start=start,duration=duration):
                    data=copy.deepcopy(DATA)
                    config=data['fields'][0]['configuration']
                    config['iterations']=[dict(id='dec2',title='test',startDate=start,duration=duration)]
                    config['completedIterations']=[]
                    r=report(data,{**SEL,'numeric':numeric},now=NOW)
                    self.assertEqual(len(r['burn']),duration)
                    self.assertEqual(r['burn'][0]['date'],start)
                    self.assertEqual([p['ideal'] for p in r['burn']],[round(r['total']*f,2) for f in fractions])

    def test_zero_and_missing(self):
        self.assertEqual(weight(DATA['issues'][4],'points'),0)
        r=report(DATA,{**SEL,'numeric':'points'},now=NOW)
        self.assertEqual(r['missingNumeric'],1)
        self.assertEqual(r['total'],sum(weight(i,'points') for i in DATA['issues'][5:]))

    def test_weekend_completion_changes_actual_but_not_ideal(self):
        data=copy.deepcopy(DATA)
        issue=data['issues'][5]
        issue.update(createdAt='2026-12-01',state='CLOSED',
                     events=[dict(at='2026-12-11T16:00:00Z',closed=True)])
        issue['fields'].update(sprint='dec2',points=4)
        data['issues']=[issue]
        data['fields'][0]['configuration']['iterations']=[dict(id='dec2',title='weekend',startDate='2026-12-11',duration=5)]
        data['fields'][0]['configuration']['completedIterations']=[]
        rows=report(data,{**SEL,'numeric':'points'},now=NOW)['burn']
        self.assertEqual([p['remaining'] for p in rows],[4,0,0,0,0])
        self.assertEqual([p['ideal'] for p in rows],[2.67,2.67,2.67,1.33,0])

    def test_missing_enum(self):
        d=copy.deepcopy(DATA);d['issues'][0]['fields'].pop('checkpoint')
        self.assertIn('未設定',[p['name'] for p in report(d,SEL,now=NOW)['progress']])

    def test_dedup_and_repo_number_collision(self):
        d=copy.deepcopy(DATA);d['issues'].append(d['issues'][0])
        self.assertEqual(report(d,{},now=NOW)['total'],18)
        self.assertEqual(report(d,{'repos':['demo/api']},now=NOW)['total'],9)

    def test_monthly_reopen_once(self):
        d=copy.deepcopy(DATA)
        d['issues'][0]['events'] += [{'at':'2026-12-05T00:00:00Z','closed':False},{'at':'2026-12-06T00:00:00Z','closed':True}]
        r=report(d,{},now=NOW)
        self.assertEqual(sum(m['count'] for m in r['monthly']),11)

    def test_velocity_outside_period(self):
        d=copy.deepcopy(DATA);d['issues'][5]['events']=[{'at':'2026-11-01T00:00:00Z','closed':True}]
        r=report(d,SEL,now=NOW)
        self.assertEqual(r['velocity'][1]['value'],5)

    def test_forecast_zero_insufficient(self):
        self.assertIsNone(forecast(DATA['issues'][11:],date(2026,12,25),'Asia/Tokyo')['date'])
        self.assertIsNone(forecast([DATA['issues'][0],DATA['issues'][-1]],date(2026,12,25),'Asia/Tokyo')['date'])

    def test_forecast_business_days_sample(self):
        f=forecast(DATA['issues'],date(2026,12,25),'Asia/Tokyo')
        self.assertEqual((f['sample'],f['days'],f['remaining']),(11,20,7))
        self.assertEqual(f['date'],'2027-01-13')

    def test_monthly_goal_changes_prediction(self):
        goals=[dict(checkpoint='更新',month='2027-01',amount=4),dict(checkpoint='更新',month='2026-12',amount=3),dict(checkpoint='未設定',month='2027-01',amount=8)]
        r=report(DATA,SEL,goals,now=NOW)
        future,met,missing=r['goals']
        self.assertEqual(future['actual'],0)
        self.assertEqual(future['remaining'],4)
        self.assertEqual(future['forecast'],'2027-01-28')
        self.assertTrue(met['met'])
        self.assertIsNone(missing['forecast'])
        late=report(DATA,SEL,[dict(checkpoint='更新',month='2026-12',amount=100)],now=NOW)['goals'][0]
        self.assertTrue(late['late'])

    def test_invalid_field_timezone(self):
        with self.assertRaises(ValueError):report(DATA,{'numeric':'sprint'},now=NOW)
        with self.assertRaises(Exception):report(DATA,{'timezone':'fake'},now=NOW)

    def test_cache_failure_is_atomic(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            s=Store(Path(folder)/'data.db')
            s.sync('a',lambda:DATA)
            with patch('backend.store.time.time',return_value=10**12):
                result=s.sync('a',lambda:(_ for _ in ()).throw(GitHubError('fail')))
                s.sync('a',lambda:self.fail('failed sync must back off'))
            self.assertTrue(result['stale'])
            self.assertEqual(len(s.observations('a')),1)
            self.assertEqual(len(result['data']['issues']),18)
            s.save_goal('a','checkpoint','更新','2027-01',3)
            self.assertEqual(s.goals('a','checkpoint')[0]['amount'],3)
            self.assertEqual(s.goals('a','other'),[])

    def test_cache_ttl(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            s=Store(Path(folder)/'data.db');s.sync('a',lambda:DATA)
            s.sync('a',lambda:self.fail('TTL should avoid network'))

    def test_initial_sync_failure_backoff(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('KIROCREW_SCRATCH')) as folder:
            s=Store(Path(folder)/'data.db')
            with self.assertRaises(GitHubError):
                s.sync('a',lambda:(_ for _ in ()).throw(GitHubError('scope missing')))
            with self.assertRaises(GitHubError):
                s.sync('a',lambda:self.fail('initial failure must back off'))

    def test_pages(self):
        def load(cursor):
            return {'nodes':[cursor or 'first'],'pageInfo':{'hasNextPage':not cursor,'endCursor':'next'}}
        self.assertEqual(list(pages(load)),['first','next'])
        with self.assertRaises(GitHubError):
            list(pages(lambda c: {'nodes':[], 'pageInfo':{'hasNextPage':True,'endCursor':'same'}}))

    def test_partial_graphql_rejected(self):
        with patch('backend.github.gh',return_value={'data':{},'errors':[{}]}):
            with self.assertRaises(GitHubError):graphql('query{}')

    def test_owner_input_boundary(self):
        with self.assertRaises(ValueError):resolve('x" }','13')


if __name__=='__main__':unittest.main()
