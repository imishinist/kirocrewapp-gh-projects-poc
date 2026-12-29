"""Calendar and reporting functions. Historic field values are never invented."""
from datetime import date, datetime, timedelta, timezone
from math import ceil, isfinite
from zoneinfo import ZoneInfo
from calendar import monthrange


def day(value, tz='Asia/Tokyo'):
    if len(value) == 10:
        return date.fromisoformat(value)
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(ZoneInfo(tz)).date()


def weekdays(start, end):
    result = []
    while start <= end:
        if start.weekday() < 5:
            result.append(start)
        start += timedelta(days=1)
    return result


def instant(end, tz):
    return datetime.combine(end + timedelta(days=1), datetime.min.time(), ZoneInfo(tz))


def closed_at(issue, end, tz):
    if missing_closed_history(issue):
        return None
    edge = instant(end, tz)
    state = False
    for event in sorted(issue['events'], key=lambda e: e['at']):
        if datetime.fromisoformat(event['at'].replace('Z', '+00:00')) < edge:
            state = event['closed']
    return state


def current_closed(issue):
    return issue['state'] == 'CLOSED'


def missing_closed_history(issue):
    return current_closed(issue) and not issue['events']


def missing_numeric(issue, field):
    if not field:
        return False
    value = issue['fields'].get(field)
    return type(value) not in (int, float) or not isfinite(value) or value < 0


def weight(issue, field):
    """Known subtotal contribution; callers must also expose missing_numeric counts."""
    if not field:
        return 1
    return 0 if missing_numeric(issue, field) else issue['fields'][field]


def project_date(start, remaining, sample, rate):
    if remaining == 0:
        return start.isoformat()
    if sample < 2 or rate <= 0:
        return None
    count = ceil(remaining / rate)
    # shortcut: forecasts beyond ten years are unavailable.
    if count > 2600:
        return None
    while count:
        try:
            start += timedelta(days=1)
        except OverflowError:
            return None
        count -= start.weekday() < 5
    return start.isoformat()


def forecast(issues, today, tz, window=28):
    start = today - timedelta(days=window - 1)
    days = len(weekdays(start, today))
    # Count each issue at most once, only if still closed; reopen withdraws completion.
    completed = [i for i in issues if current_closed(i) and any(e['closed'] and start <= day(e['at'], tz) <= today for e in i['events'])]
    remaining = sum(not current_closed(i) for i in issues)
    rate = len(completed) / days if days else 0
    missing = sum(missing_closed_history(i) for i in issues)
    result = None if missing else project_date(today, remaining, len(completed), rate)
    return dict(date=result, sample=len(completed), days=days, start=start.isoformat(), end=today.isoformat(), perDay=round(rate, 3), remaining=remaining, missingHistory=missing)


def report(data, selection, goals=None, now=None):
    tz = selection.get('timezone', 'Asia/Tokyo')
    ZoneInfo(tz)  # reject invalid timezones
    today = day(now or datetime.now(timezone.utc).isoformat(), tz)
    repos = selection.get('repos', [])
    issues = list({i['id']: i for i in data['issues'] if not repos or i['repo'] in repos}.values())
    iteration_field = selection.get('iterationField', '')
    iteration_id = selection.get('iteration', '')
    numeric = selection.get('numeric', '')
    enum = selection.get('enum', '')
    by_id = {f['id']: f for f in data['fields']}
    for field, expected in ((iteration_field, 'ITERATION'), (numeric, 'NUMBER'), (enum, 'SINGLE_SELECT')):
        if field and (field not in by_id or by_id[field]['dataType'] != expected):
            raise ValueError('選択フィールドが見つかりません。')
    config = by_id.get(iteration_field, {}).get('configuration', {})
    iterations = {i['id']: i for i in config.get('iterations', []) + config.get('completedIterations', [])}
    if iteration_id and iteration_id not in iterations:
        raise ValueError('iterationが見つかりません。')
    chosen = iterations.get(iteration_id)
    scoped = [i for i in issues if i['fields'].get(iteration_field) == iteration_id] if chosen else issues
    total = sum(weight(i, numeric) for i in scoped)
    done = sum(weight(i, numeric) for i in scoped if current_closed(i))
    burn = []
    due = None
    if chosen:
        start = day(chosen['startDate'])
        due = start + timedelta(days=chosen['duration'] - 1)
        business_days = len(weekdays(start, due))
        elapsed = 0
        for offset in range(chosen['duration']):
            d = start + timedelta(days=offset)
            elapsed += d.weekday() < 5
            active = [i for i in scoped if day(i['createdAt'], tz) <= d]
            known = not any(missing_closed_history(i) for i in active)
            burn.append(dict(date=d.isoformat(), missingNumeric=sum(missing_numeric(i, numeric) for i in active), remaining=sum(weight(i, numeric) for i in active if not closed_at(i, d, tz)) if d <= today and known else None, ideal=round(total * (1 - elapsed / business_days), 2) if business_days else total))
    velocity = []
    for it in sorted(iterations.values(), key=lambda i: i['startDate']):
        end = day(it['startDate']) + timedelta(days=it['duration'] - 1)
        group = [i for i in issues if i['fields'].get(iteration_field) == it['id']]
        # Completed during the iteration, not issues closed before its start.
        complete = [i for i in group if closed_at(i, min(end, today), tz) and any(e['closed'] and day(it['startDate']) <= day(e['at'], tz) <= min(end, today) for e in i['events'])]
        velocity.append(dict(title=it['title'], missingNumeric=sum(missing_numeric(i, numeric) for i in group), value=None if any(missing_closed_history(i) for i in group) else sum(weight(i, numeric) for i in complete), end=end.isoformat()))
    groups = {}
    for issue in issues:
        groups.setdefault(issue['fields'].get(enum) or '未設定', []).append(issue)
    progress = [dict(name=name, total=len(group), done=sum(current_closed(i) for i in group), forecast=forecast(group, today, tz)) for name, group in sorted(groups.items())]
    for p in progress:
        actual = {}
        for issue in groups[p['name']]:
            closes = [e for e in issue['events'] if e['closed'] and day(e['at'], tz) <= today]
            if closes and current_closed(issue):
                month = day(max(closes, key=lambda e:e['at'])['at'], tz).isoformat()[:7]
                actual[month] = actual.get(month,0) + 1
        p['monthly'] = actual
    goal_reports = []
    for goal in goals or []:
        group = next((p for p in progress if p['name'] == goal['checkpoint']), None)
        actual = group['monthly'].get(goal['month'], 0) if group else 0
        pace = group['forecast'] if group else dict(sample=0, perDay=0)
        start = date.fromisoformat(goal['month']+'-01')
        end = start.replace(day=monthrange(start.year,start.month)[1])
        remaining = max(0, goal['amount'] - actual)
        prediction = None if pace.get('missingHistory') else project_date(max(today, start-timedelta(days=1)), remaining, pace['sample'], pace['perDay'])
        goal_reports.append(dict(**goal, actual=actual, remaining=remaining, met=remaining==0, forecast=prediction, late=remaining>0 and (today>end or bool(prediction and date.fromisoformat(prediction)>end))))
    months = {}
    for issue in issues:
        closes = [e for e in issue['events'] if e['closed'] and day(e['at'], tz) <= today]
        if closes and current_closed(issue):
            key = day(max(closes, key=lambda e: e['at'])['at'], tz).isoformat()[:7]
            months[key] = months.get(key, 0) + 1
    milestone_groups = {}
    for issue in data.get('milestoneIssues', issues):
        if repos and issue['repo'] not in repos:
            continue
        m = issue.get('milestone')
        if m:
            milestone_groups.setdefault((issue['repo'], m['id']), (m, []))[1].append(issue)
    milestones = [dict(repo=repo, title=m['title'], url=m['url'], due=m['dueOn'], forecast=forecast(group, today, tz)) for (repo, _), (m, group) in milestone_groups.items()]
    history_issues = {i['id']:i for i in issues}
    history_issues.update({i['id']:i for i in data.get('milestoneIssues',[]) if not repos or i['repo'] in repos})
    missing_history = sum(missing_closed_history(i) for i in history_issues.values())
    missing = sum(missing_numeric(i, numeric) for i in scoped)
    return dict(today=today.isoformat(), timezone=tz, total=total, done=done, remaining=total-done, due=due.isoformat() if due else None, overdue=bool(due and today > due and total > done), burn=burn, velocity=velocity, progress=progress, monthly=[dict(month=k, count=v) for k,v in sorted(months.items())], milestones=milestones, goals=goal_reports, missingNumeric=missing, missingHistory=missing_history, history='デモ履歴' if data.get('demo') else '現在のポイントを作成時から適用した再構成（割当・ポイント・チェックポイントの過去値は未取得）', scope='Project内のissueを集計。milestone予測はProjectに登場するmilestone全体のissueを集計。')
