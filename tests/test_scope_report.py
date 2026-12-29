import json
import unittest
from datetime import date
from pathlib import Path
from backend.projects import charts, validate, validate_groups
from backend.scope_report import scope_report

ROOT = Path(__file__).resolve().parents[1]
TODAY = date(2026, 12, 25)  # Friday


def issue(n, created, closed=None, **fields):
    events = [dict(at=closed, closed=True)] if closed else []
    return dict(id=f'i{n}', repo='o/r', state='CLOSED' if closed else 'OPEN', createdAt=created, events=events, fields=fields)


def base_project(**extra):
    return dict(id='p', name='p', sources=[dict(owner='o', kind='user', number=1)], **extra)


class ScopeReportTest(unittest.TestCase):
    def test_series_and_forecast_are_deterministic(self):
        # 8 issues closed over the last 4 weeks, 4 open: 0.4/weekday -> 10 weekdays left.
        issues = [issue(n, '2026-11-01T00:00:00Z', f'2026-12-{3 + n * 2:02d}T03:00:00Z') for n in range(8)]
        issues += [issue(100 + n, '2026-12-01T00:00:00Z') for n in range(4)]
        a, b = scope_report(issues, TODAY, 'Asia/Tokyo'), scope_report(issues, TODAY, 'Asia/Tokyo')
        self.assertEqual(a, b)
        self.assertEqual((a['total'], a['done'], a['remaining']), (12, 8, 4))
        last = a['points'][-1]
        self.assertEqual((last['date'], last['total'], last['done'], last['remaining']), ('2026-12-25', 12, 8, 4))
        self.assertEqual(a['added'], 4)  # four issues were created after the first plotted day
        self.assertEqual([p['total'] for p in a['points'] if p['date'] == '2026-11-30'], [8])
        f = a['forecast']
        self.assertEqual(f['sample'], 8)
        self.assertIsNotNone(f['date'])
        self.assertEqual(f['basis'][1]['window'], 28)
        self.assertTrue(f['basis'][1]['sample'] >= 2)

    def test_remaining_zero_and_not_enough_samples(self):
        done = [issue(1, '2026-12-01T00:00:00Z', '2026-12-02T03:00:00Z')]
        self.assertEqual(scope_report(done, TODAY, 'Asia/Tokyo')['forecast']['reason'], '残りがありません。')
        one = done + [issue(2, '2026-12-01T00:00:00Z')]
        f = scope_report(one, TODAY, 'Asia/Tokyo')['forecast']
        self.assertIsNone(f['date'])
        self.assertIn('2件未満', f['reason'])

    def test_missing_history_is_unknown_not_guessed(self):
        closed_without_events = issue(1, '2026-12-01T00:00:00Z')
        closed_without_events['state'] = 'CLOSED'
        r = scope_report([closed_without_events, issue(2, '2026-12-01T00:00:00Z')], TODAY, 'Asia/Tokyo')
        self.assertEqual(r['missingHistory'], 1)
        self.assertIsNone(r['points'][-1]['done'])
        self.assertIsNone(r['forecast']['date'])

    def test_numeric_weight_and_empty(self):
        issues = [issue(1, '2026-12-01T00:00:00Z', '2026-12-02T03:00:00Z', pts=5), issue(2, '2026-12-01T00:00:00Z', pts=3)]
        r = scope_report(issues, TODAY, 'Asia/Tokyo', 'pts')
        self.assertEqual((r['total'], r['done'], r['remaining']), (8, 5, 3))
        self.assertEqual(scope_report([], TODAY, 'Asia/Tokyo')['points'], [])

    def test_window_is_capped(self):
        r = scope_report([issue(1, '2025-01-01T00:00:00Z')], TODAY, 'Asia/Tokyo')
        self.assertEqual(len(r['points']), 180)
        self.assertTrue(r['truncated'])


class EpicGroupTest(unittest.TestCase):
    def test_validation_and_compatibility(self):
        self.assertEqual(validate(base_project())['epicGroups'], [])  # older saved data has no key
        ok = validate(base_project(epicGroups=[dict(name=' A ', epics=['x', 'x', 'y'])]))
        self.assertEqual(ok['epicGroups'], [dict(name='A', epics=['x', 'y'])])
        bad = [
            'x', [dict(name='', epics=['x'])], [dict(name='a' * 101, epics=['x'])], [dict(name='a', epics=[])],
            [dict(name='a', epics='x')], [dict(name='a', epics=[1])], [dict(name='a', epics=['e' * 301])],
            [dict(name='a', epics=['x']), dict(name='a', epics=['y'])], [dict(name=str(n), epics=['e']) for n in range(21)],
            [dict(name='a', epics=[str(n) for n in range(101)])], [dict(epics=['x'])], [None],
        ]
        for groups in bad:
            with self.assertRaises(ValueError, msg=groups):
                validate_groups(groups)

    def test_group_counts_each_issue_once_and_reports_unknown_epics(self):
        fixture = json.loads((ROOT / 'fixtures/demo-project.json').read_text())
        selection = dict(fixture['selection'], epicGroups=[dict(name='G', epics=['バリデーション', '新規登録', '存在しない', 'バリデーション'])])
        result = charts(fixture['data'], selection, fixture['observations'], fixture['now'])
        by_epic = {}
        for i in fixture['data']['issues']:
            by_epic[i['fields']['SINGLE_SELECT:チェックポイント']] = by_epic.get(i['fields']['SINGLE_SELECT:チェックポイント'], 0) + 1
        self.assertEqual(result['scopes']['group'], by_epic['バリデーション'] + by_epic['新規登録'])
        self.assertEqual(result['groupReport']['total'], result['scopes']['group'])
        self.assertEqual(result['groupInfo']['unknown'], ['存在しない'])
        self.assertEqual(result['epicGroup'], 'G')
        self.assertTrue(result['groupBurn'])
        self.assertEqual(charts(fixture['data'], fixture['selection'] | dict(epicGroups=[]), [], fixture['now'])['groupReport'], None)

    def test_unknown_selected_group_falls_back_to_first(self):
        fixture = json.loads((ROOT / 'fixtures/demo-project.json').read_text())
        selection = dict(fixture['selection'], epicGroup='nope', epicGroups=[dict(name='A', epics=['更新'])])
        self.assertEqual(charts(fixture['data'], selection, [], fixture['now'])['epicGroup'], 'A')


if __name__ == '__main__':
    unittest.main()
