"""Anonymous input only: current points apply from creation, no point-history fiction."""
import copy
import unittest
from backend.metrics import missing_numeric
from backend.projects import charts, merge_projects

NOW = '2026-12-17'
MILESTONE = dict(id='m', title='Release', url='', dueOn='2026-12-30')
SELECTION = dict(iterationField='sprint', iteration='i1', enum='epic', numeric='points',
                 epic='A', epicGroups=[dict(name='G', epics=['A'])], epicGroup='G',
                 milestone='m', milestoneRepo='https://github.com/example/a')


def packet():
    def issue(key, created, points, events, repo='example/a'):
        fields = dict(epic='A', sprint='i1')
        if points is not None:
            fields['points'] = points
        return dict(id=key, repo=repo, createdAt=created+'T00:00:00Z',
                    state='CLOSED' if events and events[-1][1] else 'OPEN', fields=fields,
                    events=[dict(at=d+'T03:00:00Z', closed=c) for d, c in events], milestone=MILESTONE)
    issues = [issue('a', '2026-11-30', 5, [('2026-12-03', True), ('2026-12-10', False)]),
              issue('b', '2026-12-02', 3, [('2026-12-09', True)]),
              issue('zero', '2026-12-04', 0, [], 'example/b'),
              issue('unknown', '2026-12-08', None, [])]
    fields = [dict(id='sprint', name='Sprint', dataType='ITERATION', configuration=dict(iterations=[
        dict(id=f'i{n+1}', title=f'I{n+1}', startDate=f'2026-12-{d:02}', duration=7)
        for n, d in enumerate([1, 8, 15, 22])], completedIterations=[])),
        dict(id='points', name='Points', dataType='NUMBER'),
        dict(id='epic', name='Epic', dataType='SINGLE_SELECT', options=[])]
    # Separate release fetch has no Project fields, as in production.
    return dict(id='p', title='P', url='', fields=fields, issues=issues,
                milestoneIssues=[dict(copy.deepcopy(i), fields={}) for i in issues], warnings=[])


class CurrentPointsTest(unittest.TestCase):
    def test_known_subtotals_reopen_zero_and_current_iteration_cutoff(self):
        r = charts(packet(), SELECTION, [], NOW)
        expected = [(5, 3, 5, -3, 3), (3, 0, -2, -3, 5), (5, 0, 0, -3, 5)]
        for kind in ('epic', 'group', 'release'):
            with self.subTest(kind=kind):
                burn = r[kind+'Burn']
                self.assertEqual([tuple(row[k] for k in ('startRemaining', 'added', 'completed', 'baseline', 'remaining')) for row in burn], expected)
                self.assertEqual([row['missingNumeric'] for row in burn], [0, 1, 1])
                self.assertEqual(burn[-1]['through'], NOW)
                detail = r[kind+'Report']
                self.assertEqual((detail['total'], detail['done'], detail['remaining'], detail['missingNumeric']), (8, 3, 5, 1))
                row = r['progress'][kind]['rows'][0]
                self.assertEqual((row['total'], row['done'], row['remaining'], row['missingNumeric']), (8, 3, 5, 1))
                self.assertEqual(row['status'], 'unknown')
                self.assertIsNone(row['percent'])
                self.assertIsNone(row['forecast']['date'])
        points = {p['date']: p for p in r['epicReport']['points']}
        self.assertEqual([points[d]['total'] for d in ('2026-11-30', '2026-12-01', '2026-12-02')], [5, 5, 8])
        self.assertEqual([points[d]['done'] for d in ('2026-12-03', '2026-12-09', '2026-12-10')], [5, 8, 3])
        self.assertEqual(r['report']['total'], 8)
        self.assertEqual(r['report']['missingNumeric'], 1)

    def test_current_value_change_reweights_from_creation_and_unit_round_trip(self):
        data = packet()
        old = charts(data, SELECTION, [], NOW)
        data['issues'][0]['fields']['points'] = 8
        new = charts(data, SELECTION, [], NOW)
        self.assertEqual(new['epicReport']['points'][0]['total'], 8)
        for kind in ('epic', 'group', 'release'):
            self.assertEqual((new[kind+'Report']['total'], new[kind+'Report']['done'], new[kind+'Report']['remaining']), (11, 3, 8))
            self.assertEqual(new[kind+'Burn'][0]['completed'], 8)
        counts = charts(data, dict(SELECTION, numeric=''), [], NOW)
        self.assertEqual(counts['epicReport']['total'], 4)
        self.assertEqual(counts['releaseReport']['total'], 3)
        self.assertEqual(counts['epicReport']['missingNumeric'], 0)
        self.assertEqual(charts(data, SELECTION, [], NOW), new)
        self.assertNotEqual(new['epicBurn'], old['epicBurn'])
        # A Project repo filter never narrows the independently selected release repo.
        filtered = charts(data, dict(SELECTION, repos=['https://github.com/example/b']), [], NOW)
        self.assertEqual(filtered['releaseReport'], new['releaseReport'])
        self.assertEqual((filtered['epicReport']['total'], filtered['epicReport']['missingNumeric']), (0, 0))
        self.assertEqual(filtered['progress']['epic']['rows'][0]['status'], 'done')

    def test_absent_null_invalid_and_zero_are_distinct(self):
        for value in (None, '', -1, float('inf'), float('nan'), True):
            with self.subTest(value=value):
                self.assertTrue(missing_numeric(dict(fields={'p':value}), 'p'))
        self.assertFalse(missing_numeric(dict(fields={'p':0}), 'p'))
        self.assertFalse(missing_numeric(dict(fields={}), ''))
        data = packet()
        data['issues'] = [data['issues'][-1]]
        data['milestoneIssues'] = []
        r = charts(data, SELECTION, [], NOW)
        row = r['progress']['epic']['rows'][0]
        self.assertEqual((row['status'], row['missingNumeric'], row['total']), ('unknown', 1, 0))
        self.assertIsNone(row['percent'])

    def test_closed_state_without_history_stays_current_but_past_unknown(self):
        data = packet()
        data['issues'][1]['events'] = []
        data['milestoneIssues'][1]['events'] = []
        r = charts(data, SELECTION, [], NOW)
        self.assertEqual((r['epicReport']['done'], r['epicReport']['missingHistory']), (3, 1))
        self.assertIsNone(r['epicReport']['points'][-1]['done'])
        self.assertIsNone(r['epicBurn'][-1]['remaining'])
        self.assertEqual(r['report']['monthly'], [])

    def test_release_join_retains_release_membership_and_merges_normalized_fields(self):
        data = packet()
        data['milestoneIssues'][0]['milestone'] = dict(MILESTONE, id='fresh')
        data['milestoneIssues'][0]['state'] = 'CLOSED'
        data['milestoneIssues'][0]['events'] = [dict(at='2026-12-03T03:00:00Z', closed=True)]
        data['milestoneIssues'][0]['fields'] = {'points': 100}
        merged = merge_projects([data, copy.deepcopy(data)])
        a = next(i for i in merged['milestoneIssues'] if i['id'] == 'a')
        self.assertEqual(a['fields']['NUMBER:Points'], 100)
        normalized = dict(SELECTION, iterationField='ITERATION:Sprint', iteration=merged['fields'][0]['configuration']['iterations'][0]['id'],
                          numeric='NUMBER:Points', enum='SINGLE_SELECT:Epic', milestone='fresh')
        self.assertEqual(charts(merged, normalized, [], NOW)['releaseReport']['total'], 5)
        self.assertEqual(a['milestone']['id'], 'fresh')
        self.assertEqual(a['state'], 'CLOSED')
        self.assertEqual(len(merged['issues']), 4)
        s = dict(SELECTION, milestone='fresh')
        r = charts(data, s, [], NOW)
        self.assertEqual((r['releaseReport']['total'], r['releaseReport']['done']), (5, 5))


if __name__ == '__main__':
    unittest.main()
