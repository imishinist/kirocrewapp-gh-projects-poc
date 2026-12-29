"""Velocity "planned" value: the iteration contents at 17:00 (Asia/Tokyo) on its start day.

GitHub keeps no history of iteration assignment, so the value can only come from our own
snapshots. We take the latest snapshot taken on the start day up to 17:00. Without one the
value is "unavailable"; it is never guessed. Once 17:00 has passed the answer can no longer
change (a snapshot is stamped with the time it was taken), so it is stored and not recomputed.
"""
import json
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo
from backend.metrics import day, weight

PLAN_HOUR = 17


def cutoff(start, tz):
    """17:00 local time of the start day as an aware datetime (no DST in Asia/Tokyo; zoneinfo handles others)."""
    return datetime.combine(start, time(PLAN_HOUR), ZoneInfo(tz))


def cache_key(iteration_field, numeric, repos, iteration_id):
    return json.dumps([iteration_field, numeric, sorted(repos), iteration_id], ensure_ascii=False)


def planned_row(it, observations, now, tz, iteration_field, numeric, repos, store=None, project=''):
    """Return planned/plannedAt/plannedStatus/plannedReason for one iteration.

    now: aware datetime (injected). store: optional object with get_plan(project,key) and put_plan(project,key,value).
    """
    start = day(it['startDate'])
    limit = cutoff(start, tz)
    if now < limit:
        return dict(planned=None, plannedAt=None, plannedStatus='pending', plannedReason='開始日17:00前のため未確定です。')
    key = cache_key(iteration_field, numeric, repos, it['id'])
    if store and project:
        hit = store.get_plan(project, key)
        if hit:
            return hit
    day_start = datetime.combine(start, time(0), ZoneInfo(tz)).timestamp()
    candidates = [o for o in observations if day_start <= o['at'] <= limit.timestamp() and iteration_field in o.get('fields', []) and (not numeric or numeric in o.get('fields', []))]
    if candidates:
        first = max(candidates, key=lambda o: o['at'])
        value = sum(weight(i, numeric) for i in first['issues'] if i['fields'].get(iteration_field) == it['id'] and (not repos or i.get('repo') in repos))
        row = dict(planned=value, plannedAt=first['at'], plannedStatus='confirmed', plannedReason='開始日17:00までの最後の観測値です。')
    else:
        row = dict(planned=None, plannedAt=None, plannedStatus='unavailable', plannedReason='開始日17:00までの観測がなく復元できません（GitHubはiteration割当の履歴を返しません）。')
    if store and project:
        store.put_plan(project, key, row)
    return row
