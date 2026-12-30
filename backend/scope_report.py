"""Epic/Version-report style series and a deterministic completion forecast."""
from datetime import datetime, timedelta
from backend.metrics import day, weekdays, instant, weight, missing_numeric, current_closed, missing_closed_history, project_date

FORECAST_WINDOWS = (14, 28, 56)  # calendar days; 28 is the headline, min/max of all three is the range
REPORT_DAYS = 180  # shortcut: the report plots at most the last 180 days, extend if longer epics matter


def scope_report(issues, today, tz, numeric='', series=True):
    """Per-day total, done and remaining of the issues in scope, plus a forecast.

    Total is rebuilt from creation dates of the issues currently in scope, so scope added
    later shows as growth but removals and past assignment changes are unknown.
    Pure and deterministic: `today` is injected by the caller.
    series=False skips the per-day points. Totals and the forecast never read them, so the list view gets
    the same numbers as the detail card while the cost drops from days x issues to issues.
    """
    rows = []
    for i in issues:
        events = sorted((datetime.fromisoformat(e['at'].replace('Z', '+00:00')), e['closed']) for e in i['events'])
        rows.append((i, day(i['createdAt'], tz), weight(i, numeric), events, missing_closed_history(i)))
    missing = sum(r[4] for r in rows)
    missing_number = sum(missing_numeric(r[0], numeric) for r in rows)
    if not rows:
        return dict(points=[], today=today.isoformat(), total=0, done=0, remaining=0, added=0, missingHistory=0, missingNumeric=0, issueCount=0, truncated=False,
                    forecast=dict(date=None, range=None, basis=[], perDay=0, sample=0, reason='対象issueがありません。'))
    first = min(r[1] for r in rows)
    start = max(first, today - timedelta(days=REPORT_DAYS - 1))
    points = []
    d = start
    while series and d <= today:
        edge = instant(d, tz)
        total = done = 0
        unknown = False
        for _, created, w, events, no_history in rows:
            if created > d:
                continue
            total += w
            if no_history:
                unknown = True
                continue
            state = False
            for at, closed in events:
                if at < edge:
                    state = closed
            done += w if state else 0
        points.append(dict(date=d.isoformat(), missingNumeric=sum(missing_numeric(i, numeric) for i, created, *_ in rows if created <= d), total=total, done=None if unknown else done, remaining=None if unknown else total - done))
        d += timedelta(days=1)
    total_now = sum(r[2] for r in rows)
    done_now = sum(r[2] for r in rows if current_closed(r[0]))
    remaining = total_now - done_now
    basis = []
    for window in FORECAST_WINDOWS:
        begin = today - timedelta(days=window - 1)
        days = len(weekdays(begin, today))
        sample = [r for r in rows if current_closed(r[0]) and any(c and begin <= day(at.isoformat(), tz) <= today for at, c in r[3])]
        speed = sum(r[2] for r in sample) / days if days else 0
        date_ = None if missing or missing_number else project_date(today, remaining, len(sample), speed)
        basis.append(dict(window=window, days=days, sample=len(sample), perDay=round(speed, 3), date=date_))
    head = next(b for b in basis if b['window'] == 28)
    dates = sorted(b['date'] for b in basis if b['date'])
    reason = None
    if missing:
        reason = f'完了履歴のないclosed issueが{missing}件あるため予測しません。'
    elif missing_number:
        reason = f'数値未取得・未設定が{missing_number}件あるため予測しません。'
    elif remaining == 0:
        reason = '残りがありません。'
    elif not head['date']:
        reason = '直近28日の完了が2件未満、またはペースが0のため予測できません。'
    forecast = dict(date=head['date'], range=[dates[0], dates[-1]] if len(dates) > 1 else None, basis=basis,
                    perDay=head['perDay'], sample=head['sample'], reason=reason)
    return dict(points=points, today=today.isoformat(), total=total_now, done=done_now, remaining=remaining,
                added=total_now - (points[0]['total'] if points else 0), missingHistory=missing, missingNumeric=missing_number, issueCount=len(rows), truncated=start > first, forecast=forecast)


def progress_row(report, key, name, today, due=None, **extra):
    """One list row from a scope_report: the same total/done/remaining/forecast the detail card shows.

    status is only what the numbers support: empty (no issue), done, notstarted (nothing closed), active.
    deadline (milestones with a due date and work left): overdue (due passed), late (forecast after due),
    ontime, or unknown (no forecast); diff is forecast minus due in days.
    """
    total, done, remaining, f = report['total'], report['done'], report['remaining'], report['forecast']
    missing = report['missingNumeric']
    status = 'unknown' if missing else 'empty' if not report['issueCount'] else 'done' if remaining == 0 else 'notstarted' if done == 0 else 'active'
    deadline = None
    if due and status in ('active', 'notstarted', 'unknown'):
        due_day = datetime.fromisoformat(due[:10]).date()
        diff = (datetime.fromisoformat(f['date']).date() - due_day).days if f['date'] else None
        state = 'overdue' if due_day < today and remaining > 0 else 'unknown' if diff is None else 'late' if diff > 0 else 'ontime'
        deadline = dict(state=state, diff=diff)
    return dict(key=key, name=name, total=total, done=done, remaining=remaining,
                percent=round(done * 100 / total) if total and not missing else None, status=status, missingNumeric=missing,
                forecast=dict(date=f['date'], range=f['range'], reason=f['reason']),
                due=due[:10] if due else None, deadline=deadline, **extra)
