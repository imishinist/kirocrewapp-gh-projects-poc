import json
import time
import unittest
from datetime import date
from pathlib import Path
from backend.projects import charts
from backend.scope_report import scope_report

ROOT = Path(__file__).resolve().parents[1]
TODAY = date(2026, 12, 25)
NOW = '2026-12-25'


def issue(n, epic, closed=None, milestone=None, points=None):
    events = [dict(at=closed, closed=True)] if closed else []
    fields = {'enum': epic}
    if points is not None:
        fields['pts'] = points
    return dict(id=f'i{n}', repo='o/r', state='CLOSED' if closed else 'OPEN', createdAt='2026-11-01T00:00:00Z', events=events,
                fields=fields, milestone=milestone)


def data_for(issues, catalog=None):
    fields = [dict(id='enum', name='Epic', dataType='SINGLE_SELECT', options=[dict(id='x', name='空のepic')]),
              dict(id='pts', name='pts', dataType='NUMBER', options=[])]
    return dict(id='x', title='t', url='', demo=False, omitted=0, warnings=[], fields=fields, issues=issues,
                **({'milestoneCatalog': catalog} if catalog else {}))


def sel(**extra):
    return dict(enum='enum', repos=[], **extra)


class ProgressListTest(unittest.TestCase):
    def test_rows_equal_the_detail_report_for_every_element(self):
        m1 = dict(id='m1', title='R1', dueOn='2026-12-31T00:00:00Z', url='', state='OPEN')
        m2 = dict(id='m2', title='R0', dueOn='2026-12-01T00:00:00Z', url='', state='OPEN')
        m3 = dict(id='m3', title='R9', dueOn=None, url='', state='OPEN')
        issues = [issue(n, 'A' if n % 2 else 'B', f'2026-12-{3 + n:02d}T03:00:00Z' if n % 3 else None, [m1, m2, m3][n % 3], points=n) for n in range(24)]
        issues.append(issue(99, None))
        groups = [dict(name='G2', epics=['B', 'A']), dict(name='G1', epics=['未設定'])]
        for numeric in ('', 'pts'):
            s = sel(numeric=numeric, milestoneRepo='https://github.com/o/r', epicGroups=groups, epicOrder=['B', 'A'])
            result = charts(data_for(issues, [m1, m2, m3]), s, [], NOW)
            p = result['progress']
            self.assertEqual([r['key'] for r in p['epic']['rows']], ['B', 'A', '未設定', '空のepic'])
            self.assertEqual([r['key'] for r in p['group']['rows']], ['G2', 'G1'])  # settings order
            self.assertEqual([r['key'] for r in p['release']['rows']], ['m2', 'm1', 'm3'])  # due date, none last
            for kind, picks in (('epic', ('epic', 'epicReport')), ('group', ('epicGroup', 'groupReport')), ('release', ('milestone', 'releaseReport'))):
                for row in p[kind]['rows']:
                    detail = charts(data_for(issues, [m1, m2, m3]), dict(s, **{picks[0]: row['key']}), [], NOW)[picks[1]]
                    self.assertEqual((row['total'], row['done'], row['remaining']), (detail['total'], detail['done'], detail['remaining']), (kind, row['key']))
                    self.assertEqual(row['forecast']['date'], detail['forecast']['date'])
                    self.assertEqual(row['forecast']['reason'], detail['forecast']['reason'])

    def test_series_flag_does_not_change_numbers(self):
        issues = [issue(n, 'A', f'2026-12-{3 + n:02d}T03:00:00Z' if n % 2 else None) for n in range(10)]
        full, light = scope_report(issues, TODAY, 'Asia/Tokyo'), scope_report(issues, TODAY, 'Asia/Tokyo', series=False)
        self.assertEqual(light['points'], [])
        for k in ('total', 'done', 'remaining', 'forecast', 'missingHistory'):
            self.assertEqual(full[k], light[k])

    def test_status_and_deadline(self):
        late = dict(id='late', title='late', dueOn='2026-12-26T00:00:00Z', url='', state='OPEN')
        over = dict(id='over', title='over', dueOn='2026-12-01T00:00:00Z', url='', state='OPEN')
        fin = dict(id='fin', title='fin', dueOn='2026-12-01T00:00:00Z', url='', state='OPEN')
        issues = [issue(n, 'A', f'2026-12-{3 + n:02d}T03:00:00Z', late) for n in range(6)] + [issue(10 + n, 'A', None, late) for n in range(6)]
        issues += [issue(30, 'B', None, over), issue(31, 'B', '2026-12-02T00:00:00Z', fin)]
        result = charts(data_for(issues, [late, over, fin]), sel(milestoneRepo='https://github.com/o/r'), [], NOW)
        rows = {r['key']: r for r in result['progress']['release']['rows']}
        self.assertEqual((rows['late']['status'], rows['late']['deadline']['state']), ('active', 'late'))
        self.assertGreater(rows['late']['deadline']['diff'], 0)
        self.assertEqual((rows['over']['status'], rows['over']['deadline']['state']), ('notstarted', 'overdue'))
        self.assertEqual((rows['fin']['status'], rows['fin']['deadline']), ('done', None))
        epics = {r['key']: r for r in result['progress']['epic']['rows']}
        self.assertEqual(epics['空のepic']['status'], 'empty')
        self.assertIsNone(epics['空のepic']['percent'])

    def test_setup_is_reported_when_unconfigured(self):
        issues = [issue(1, 'A')]
        p = charts(data_for(issues), dict(repos=[]), [], NOW)['progress']
        self.assertEqual((p['epic']['setup'], p['group']['setup'], p['release']['setup']), ('epicField', 'epicField', 'milestoneRepo'))
        p = charts(data_for(issues), sel(), [], NOW)['progress']
        self.assertEqual((p['epic']['setup'], p['group']['setup']), (None, 'groups'))
        self.assertEqual(p['group']['rows'], [])

    def test_150_epics_stay_fast(self):
        issues, n = [], 0
        for e in range(150):
            for k in range(30):
                n += 1
                issues.append(issue(n, f'epic{e:03d}', f'2026-12-{1 + k % 20:02d}T03:00:00Z' if k % 3 else None))
        data = data_for(issues)
        started = time.perf_counter()
        result = charts(data, sel(), [], NOW)
        elapsed = time.perf_counter() - started
        self.assertEqual(len(result['progress']['epic']['rows']), 151)
        started = time.perf_counter()
        charts(data, sel(epic='epic000'), [], NOW)
        print(f'\n150 epics x 30 issues: charts() {elapsed:.2f}s, whole response {len(json.dumps(result))} bytes')
        self.assertLess(elapsed, 10)  # the gateway gives up at 30s; this leaves room for the sync wait


if __name__ == '__main__':
    unittest.main()
