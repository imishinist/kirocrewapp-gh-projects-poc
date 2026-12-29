import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from backend.planned import cutoff, planned_row, cache_key
from backend.store import Store

TZ = 'Asia/Tokyo'
IT = dict(id='it1', title='S1', startDate='2026-12-14', duration=14)
FIELD = 'ITERATION:Sprint'


def jst(text):
    return datetime.fromisoformat(text).replace(tzinfo=ZoneInfo(TZ))


def obs(at, items, fields=(FIELD, 'NUMBER:pts')):
    return dict(at=jst(at).timestamp(), fields=list(fields), issues=[dict(id=n, repo='o/r', fields={FIELD: it, 'NUMBER:pts': pts}) for n, (it, pts) in enumerate(items)])


class PlannedTest(unittest.TestCase):
    def test_cutoff_is_1700_tokyo_without_dst(self):
        self.assertEqual(cutoff(IT and datetime(2026, 12, 14).date(), TZ).isoformat(), '2026-12-14T17:00:00+09:00')
        self.assertEqual(cutoff(datetime(2026, 7, 14).date(), TZ).isoformat(), '2026-07-14T17:00:00+09:00')

    def test_pending_before_1700_and_confirmed_after(self):
        o = [obs('2026-12-14T10:00:00', [('it1', 3), ('it1', 2), ('other', 9)])]
        before = planned_row(IT, o, jst('2026-12-14T16:59:59'), TZ, FIELD, '', [])
        self.assertEqual((before['plannedStatus'], before['planned']), ('pending', None))
        after = planned_row(IT, o, jst('2026-12-14T17:00:00'), TZ, FIELD, '', [])
        self.assertEqual((after['plannedStatus'], after['planned']), ('confirmed', 2))  # issue count
        self.assertEqual(planned_row(IT, o, jst('2026-12-14T17:00:00'), TZ, FIELD, 'NUMBER:pts', [])['planned'], 5)

    def test_uses_last_snapshot_up_to_1700_and_ignores_later_and_earlier_days(self):
        o = [obs('2026-12-13T23:59:00', [('it1', 1)]), obs('2026-12-14T09:00:00', [('it1', 1)]),
             obs('2026-12-14T16:30:00', [('it1', 1), ('it1', 1)]), obs('2026-12-14T17:00:01', [('it1', 1)] * 5)]
        row = planned_row(IT, o, jst('2026-12-20T00:00:00'), TZ, FIELD, '', [])
        self.assertEqual((row['planned'], row['plannedAt']), (2, jst('2026-12-14T16:30:00').timestamp()))

    def test_unavailable_without_snapshot_is_not_guessed(self):
        o = [obs('2026-12-15T09:00:00', [('it1', 1)])]
        row = planned_row(IT, o, jst('2026-12-20T00:00:00'), TZ, FIELD, '', [])
        self.assertEqual((row['plannedStatus'], row['planned']), ('unavailable', None))
        self.assertIn('復元できません', row['plannedReason'])
        nofield = [obs('2026-12-14T10:00:00', [('it1', 1)], fields=['other'])]
        self.assertIsNone(planned_row(IT, nofield, jst('2026-12-20T00:00:00'), TZ, FIELD, '', [])['planned'])

    def test_repo_scope(self):
        o = [obs('2026-12-14T10:00:00', [('it1', 1)])]
        self.assertEqual(planned_row(IT, o, jst('2026-12-20T00:00:00'), TZ, FIELD, '', ['o/other'])['planned'], 0)

    def test_confirmed_value_is_cached_and_pending_is_not(self):
        with tempfile.TemporaryDirectory() as folder:
            store = Store(Path(folder) / 'db.sqlite3')
            o = [obs('2026-12-14T10:00:00', [('it1', 1)])]
            planned_row(IT, o, jst('2026-12-14T12:00:00'), TZ, FIELD, '', [], store, 'k')
            self.assertIsNone(store.get_plan('k', cache_key(FIELD, '', [], 'it1')))
            first = planned_row(IT, o, jst('2026-12-15T00:00:00'), TZ, FIELD, '', [], store, 'k')
            # Even if the snapshots disappear later, the stored value stays.
            again = planned_row(IT, [], jst('2026-12-16T00:00:00'), TZ, FIELD, '', [], store, 'k')
            self.assertEqual(again, first)
            self.assertEqual(again['planned'], 1)
            # A different numeric unit or repo scope is a different key.
            other = planned_row(IT, [], jst('2026-12-16T00:00:00'), TZ, FIELD, 'NUMBER:pts', [], store, 'k')
            self.assertEqual(other['plannedStatus'], 'unavailable')
            self.assertNotEqual(cache_key(FIELD, '', ['a'], 'it1'), cache_key(FIELD, '', ['b'], 'it1'))


if __name__ == '__main__':
    unittest.main()
