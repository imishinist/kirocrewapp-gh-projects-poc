"""Logical projects. Current assignments are never claimed as historic observations."""
import copy
import json
import re
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from backend.metrics import day, closed_at, weight, report


def validate(value):
    if not isinstance(value, dict):
        raise ValueError('project')
    value = copy.deepcopy(value)
    value.setdefault('id', uuid4().hex)
    for key in ('id', 'name'):
        if not isinstance(value.get(key), str) or not 1 <= len(value[key]) <= 100:
            raise ValueError(key)
    if value['id'] == 'demo':
        raise ValueError('reserved id')
    sources = value.get('sources')
    if not isinstance(sources, list) or not 1 <= len(sources) <= 20:
        raise ValueError('sources')
    for s in sources:
        if not isinstance(s, dict) or not re.fullmatch(r'[A-Za-z0-9-]{1,100}', s.get('owner', '')) or s.get('kind') not in ('user', 'organization') or type(s.get('number')) is not int or not 1 <= s['number'] <= 1000000:
            raise ValueError('source')
    if not isinstance(value.get('repos', []), list) or len(value.get('repos', [])) > 100:
        raise ValueError('repos')
    for repo in value.get('repos', []) + ([value['milestoneRepo']] if value.get('milestoneRepo') else []):
        if not isinstance(repo, str) or not re.fullmatch(r'https://github.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?', repo):
            raise ValueError('repo')
    for key in ('iterationField', 'numeric', 'enum', 'statusField', 'iteration', 'epic', 'milestone', 'milestoneRepo'):
        if not isinstance(value.get(key, ''), str) or len(value.get(key, '')) > 300:
            raise ValueError(key)
    if type(value.get('sprintDays', 14)) is not int or not 1 <= value.get('sprintDays', 14) <= 366:
        raise ValueError('sprintDays')
    return value


def merge_projects(packets):
    fields, issues, milestone_issues, warnings = {}, {}, {}, []
    for data in packets:
        mapping, iterations = {}, {}
        for field in data['fields']:
            fid = field['dataType'] + ':' + field['name']
            mapping[field['id']] = fid
            dest = fields.setdefault(fid, dict(id=fid, name=field['name'], dataType=field['dataType'], options=[], configuration=dict(iterations=[], completedIterations=[])))
            for option in field.get('options', []):
                if option['name'] not in [o['name'] for o in dest['options']]:
                    dest['options'].append(option)
            config = field.get('configuration') or {}
            for it in config.get('iterations', []) + config.get('completedIterations', []):
                iid = json.dumps([it['title'], it['startDate'], it['duration']], ensure_ascii=False)
                iterations[it['id']] = iid
                if iid not in [i['id'] for i in dest['configuration']['iterations']]:
                    dest['configuration']['iterations'].append(dict(it, id=iid))
        for issue in data['issues']:
            normalized = {mapping[k]: iterations.get(v, v) if isinstance(v, str) else v for k, v in issue['fields'].items() if k in mapping}
            if issue['id'] in issues:
                previous = issues[issue['id']]['fields']
                for k, v in normalized.items():
                    if k in previous and previous[k] != v:
                        warnings.append('同じissueのフィールド値がProjects間で異なります。設定順の最初の値を使用。')
                    else:
                        previous[k] = v
            else:
                issues[issue['id']] = dict(issue, fields=normalized)
        for issue in data.get('milestoneIssues', []):
            milestone_issues[issue['id']] = issue
    return dict(id='logical', title=' / '.join(p['title'] for p in packets), url='', demo=all(p.get('demo') for p in packets), fields=list(fields.values()), issues=list(issues.values()), milestoneIssues=list(milestone_issues.values()), omitted=sum(p.get('omitted', 0) for p in packets), warnings=sorted(set(warnings)))


def epic_series(group, iterations, today, tz, numeric):
    """Reconstruct today's epic/Number assignments, never historic scope changes."""
    rows, baseline = [], 0
    for it in iterations:
        start = day(it['startDate'])
        due = start + timedelta(days=it['duration'] - 1)
        end = min(today, due)
        row = dict(title=it['title'], start=start.isoformat(), end=due.isoformat(),
                   through=end.isoformat() if start <= today else None,
                   source='reconstructed', startRemaining=None, added=None,
                   completed=None, baseBefore=baseline, baseline=None,
                   remaining=None, remainingRange=None, addedRange=None, completedRange=None)
        if start <= today:
            active = [i for i in group if day(i['createdAt'], tz) <= end]
            existing = [i for i in active if day(i['createdAt'], tz) < start]
            new = [i for i in active if day(i['createdAt'], tz) >= start]
            added = None if any(numeric and numeric not in i['fields'] for i in new) else sum(weight(i, numeric) for i in new)
            known = not any(closed_at(i, end, tz) is None or (numeric and numeric not in i['fields']) for i in active)
            before = start - timedelta(days=1)
            known = known and not any(closed_at(i, before, tz) is None for i in existing)
            next_base = baseline - added if baseline is not None and added is not None else None
            row.update(added=added, baseline=next_base)
            if known:
                initial = sum(weight(i, numeric) for i in existing if not closed_at(i, before, tz))
                remaining = sum(weight(i, numeric) for i in active if not closed_at(i, end, tz))
                # Net consumption: reopening restores work, including across iterations.
                completed = initial + added - remaining
                row.update(startRemaining=initial, completed=completed, remaining=remaining)
                if next_base is not None:
                    top = next_base + remaining
                    split = min(top, baseline)
                    row.update(remainingRange=[split, top], addedRange=[next_base, split],
                               completedRange=[top, top + max(0, completed)])
            baseline = next_base
        rows.append(row)
    return rows


def charts(data, selection, observations, now=None):
    data = copy.deepcopy(data)
    if selection.get('sprintDays'):
        for f in data['fields']:
            if f['id'] == selection.get('iterationField'):
                config = f.get('configuration') or {}
                for it in config.get('iterations', []) + config.get('completedIterations', []):
                    it['duration'] = selection['sprintDays']
    tz = 'Asia/Tokyo'
    today = day(now or datetime.now(timezone.utc).isoformat(), tz)
    field = next((f for f in data['fields'] if f['id'] == selection.get('iterationField')), {})
    config = field.get('configuration') or {}
    iterations = sorted(config.get('iterations', []) + config.get('completedIterations', []), key=lambda i: i['startDate'])
    current = next((i['id'] for i in iterations if day(i['startDate']) <= today < day(i['startDate']) + timedelta(days=i['duration'])), '')
    selection = dict(selection, timezone=tz, iteration=selection.get('iteration') or current)
    selection['repos'] = [r.removeprefix('https://github.com/').rstrip('/') for r in selection.get('repos', [])]
    result = report(data, selection, now=now)
    issues = [i for i in data['issues'] if not selection['repos'] or i['repo'] in selection['repos']]
    numeric, iteration_field = selection.get('numeric', ''), selection.get('iterationField', '')
    enum = selection.get('enum', '')
    enum_field = next((f for f in data['fields'] if f['id'] == enum), {})
    epics = sorted({i['fields'].get(enum) or '未設定' for i in issues} | {o['name'] for o in enum_field.get('options', [])})
    epic = selection.get('epic') or (epics[0] if epics else '')
    milestone_repo = selection.get('milestoneRepo', '').removeprefix('https://github.com/').rstrip('/')
    milestones = {i['milestone']['id']: i['milestone'] for i in issues if i.get('milestone') and i['repo'] == milestone_repo}
    milestones.update({m['id']:m for m in data.get('milestoneCatalog', [])})
    milestone = selection.get('milestone') or next(iter(milestones), '')

    def series(group):
        rows = []
        for it in iterations:
            end = min(today, day(it['startDate']) + timedelta(days=it['duration'] - 1))
            if day(it['startDate']) > today:
                rows.append(dict(title=it['title'], remaining=None, completed=None))
                continue
            known = not any(closed_at(i, end, tz) is None or (numeric and numeric not in i['fields']) for i in group)
            remaining = sum(weight(i, numeric) for i in group if day(i['createdAt'], tz) <= end and not closed_at(i, end, tz)) if known else None
            complete = sum(weight(i, numeric) for i in group if closed_at(i, end, tz) and any(e['closed'] and day(it['startDate']) <= day(e['at'], tz) <= end for e in i['events'])) if known else None
            rows.append(dict(title=it['title'], remaining=remaining, completed=-complete if complete is not None else None))
        return rows

    # shortcut: only observations actually taken on iteration day one qualify as plans.
    # Upgrade to a dedicated start-of-sprint capture job for reliable planned values.
    for row, it in zip(result['velocity'], iterations):
        start = day(it['startDate'])
        candidates = [o for o in observations if day(datetime.fromtimestamp(o['at'], timezone.utc).isoformat(), tz) == start and iteration_field in o.get('fields', []) and (not numeric or numeric in o.get('fields', []))]
        first = min(candidates, key=lambda o: o['at']) if candidates else None
        row['planned'] = sum(weight(i, numeric) for i in first['issues'] if i['fields'].get(iteration_field) == it['id'] and (not selection['repos'] or i.get('repo') in selection['repos'])) if first else None
        row['plannedAt'] = first['at'] if first else None
    flow = []
    flow_excluded_numeric = 0
    for observation in observations:
        if not selection.get('statusField') or selection['statusField'] not in observation.get('fields', []):
            continue
        if numeric and numeric not in observation.get('fields', []):
            flow_excluded_numeric += 1
            continue
        counts = {}
        for issue in observation['issues']:
            if selection['repos'] and issue.get('repo') not in selection['repos']:
                continue
            status = issue['fields'].get(selection.get('statusField')) or '未設定'
            counts[status] = counts.get(status, 0) + weight(issue, numeric)
        flow.append(dict(at=datetime.fromtimestamp(observation['at'], timezone.utc).isoformat(), values=counts))
    return dict(report=result, currentIteration=selection['iteration'], epics=epics, epic=epic, milestones=list(milestones.values()), milestone=milestone,
                epicBurn=epic_series([i for i in issues if (i['fields'].get(enum) or '未設定') == epic], iterations, today, tz, numeric) if enum else [],
                releaseBurn=series([i for i in data.get('milestoneIssues', issues) if (i.get('milestone') or {}).get('id') == milestone and i['repo'] == milestone_repo]) if milestone else [], flow=flow, flowExcludedNumeric=flow_excluded_numeric,
                evidence='バーンは現在の割当・数値による再構成。予定は開始日観測の参考値で、計画確定値ではありません。Statusは同期時の実測のみ。観測前・観測間は不明。リリースは指定repoのmilestone全体。数値未取得のissueがある期間は不明。'+(f' CFDのNumber未観測: {flow_excluded_numeric}点は不明として除外。' if flow_excluded_numeric else ''))
