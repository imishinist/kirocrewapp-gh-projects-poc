"""Logical projects. Current assignments are never claimed as historic observations."""
import copy
import json
import re
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo
from uuid import uuid4
from backend.metrics import day, closed_at, weight, missing_numeric, report
from backend.scope_report import scope_report, progress_row
from backend.planned import planned_row

MAX_GROUPS, MAX_GROUP_EPICS, MAX_EPIC_ORDER = 20, 100, 500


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
    for key in ('iterationField', 'numeric', 'enum', 'statusField', 'iteration', 'epic', 'epicGroup', 'milestone', 'milestoneRepo'):
        if not isinstance(value.get(key, ''), str) or len(value.get(key, '')) > 300:
            raise ValueError(key)
    value['epicGroups'] = validate_groups(value.get('epicGroups', []))
    value['epicOrder'] = validate_order(value.get('epicOrder', []))
    if type(value.get('sprintDays', 14)) is not int or not 1 <= value.get('sprintDays', 14) <= 366:
        raise ValueError('sprintDays')
    return value


def validate_groups(groups):
    """epic groups: [{name, epics:[str]}]. A missing key means no groups (older saved data).

    Epics are not checked against the project's current options: options live in GitHub and
    may be renamed later. Unknown epics match no issue and are reported by charts().
    """
    if not isinstance(groups, list) or len(groups) > MAX_GROUPS:
        raise ValueError('epicGroups')
    result, names = [], set()
    for group in groups:
        if not isinstance(group, dict) or not isinstance(group.get('name'), str):
            raise ValueError('epicGroups')
        name, epics = group['name'].strip(), group.get('epics')
        if not 1 <= len(name) <= 100 or name in names:
            raise ValueError('epicGroups')
        if not isinstance(epics, list) or not 1 <= len(epics) <= MAX_GROUP_EPICS or not all(isinstance(e, str) and 1 <= len(e) <= 300 for e in epics):
            raise ValueError('epicGroups')
        names.add(name)
        result.append(dict(name=name, epics=list(dict.fromkeys(epics))))
    return result


def validate_order(order):
    """epicOrder: [str], epics in the order users pick them. A missing key means no custom order.

    Like epic groups, names are not checked against the current options; charts() ignores unknown ones.
    """
    if not isinstance(order, list) or len(order) > MAX_EPIC_ORDER or not all(isinstance(e, str) and 1 <= len(e) <= 300 for e in order):
        raise ValueError('epicOrder')
    return list(dict.fromkeys(order))


def order_epics(epics, order):
    """Epics named in `order` first (in that order), then the rest in their given order (new epics go last)."""
    known = set(epics)
    first = [e for e in order if e in known]
    return first + [e for e in epics if e not in set(first)]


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
            normalized = {mapping[k]: iterations.get(v, v) if isinstance(v, str) else v for k, v in issue['fields'].items() if k in mapping}
            milestone_issues[issue['id']] = dict(issue, fields=normalized)
    return dict(id='logical', title=' / '.join(p['title'] for p in packets), url='', demo=all(p.get('demo') for p in packets), fields=list(fields.values()), issues=list(issues.values()), milestoneIssues=list(milestone_issues.values()), omitted=sum(p.get('omitted', 0) for p in packets), warnings=sorted(set(warnings)))


def burndown_series(group, iterations, today, tz, numeric):
    """Reconstruct current scope/Number assignments, never historic scope changes."""
    rows, baseline = [], 0
    for it in iterations:
        start = day(it['startDate'])
        due = start + timedelta(days=it['duration'] - 1)
        end = min(today, due)
        row = dict(title=it['title'], start=start.isoformat(), end=due.isoformat(),
                   through=end.isoformat() if start <= today else None,
                   source='reconstructed', startRemaining=None, added=None,
                   completed=None, baseBefore=baseline, baseline=None,
                   remaining=None, remainingRange=None, addedRange=None, completedRange=None, missingNumeric=0)
        if start <= today:
            active = [i for i in group if day(i['createdAt'], tz) <= end]
            missing = sum(missing_numeric(i, numeric) for i in active)
            known_values = [i for i in active if not missing_numeric(i, numeric)]
            existing = [i for i in known_values if day(i['createdAt'], tz) < start]
            new = [i for i in known_values if day(i['createdAt'], tz) >= start]
            added = sum(weight(i, numeric) for i in new)
            known = not any(closed_at(i, end, tz) is None for i in active)
            before = start - timedelta(days=1)
            known = known and not any(closed_at(i, before, tz) is None for i in existing)
            next_base = baseline - added if baseline is not None and added is not None else None
            row.update(added=added, baseline=next_base, missingNumeric=missing)
            if known:
                initial = sum(weight(i, numeric) for i in existing if not closed_at(i, before, tz))
                remaining = sum(weight(i, numeric) for i in known_values if not closed_at(i, end, tz))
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


def progress_lists(issues, release_pool, epics, group_defs, milestones, enum, milestone_repo, numeric, today, tz):
    """Every epic, epic group and milestone at once, through the same scope_report as the detail cards.

    Issues are bucketed once: one pass over the issues plus one scope_report(series=False) per row.
    `setup` names the missing setting when a kind cannot be listed at all.
    """
    by_epic = {}
    for i in issues if enum else []:
        by_epic.setdefault(i['fields'].get(enum) or '未設定', []).append(i)
    by_release = {}
    for i in release_pool:
        if i.get('milestone') and i['repo'] == milestone_repo:
            by_release.setdefault(i['milestone']['id'], []).append(i)

    def row(key, name, members, due=None, **extra):
        return progress_row(scope_report(members, today, tz, numeric, series=False), key, name, today, due, **extra)
    epic_rows = [row(e, e, by_epic.get(e, [])) for e in epics] if enum else []
    group_rows = []
    for g in group_defs if enum else []:
        members = list({i['id']: i for e in g['epics'] for i in by_epic.get(e, [])}.values())
        group_rows.append(row(g['name'], g['name'], members, epics=g['epics']))
    ordered = sorted(milestones.values(), key=lambda m: (not m.get('dueOn'), (m.get('dueOn') or '')[:10], m['title']))
    release_rows = [row(m['id'], m['title'], by_release.get(m['id'], []), m.get('dueOn'), state=m.get('state')) for m in ordered] if milestone_repo else []
    return dict(epic=dict(rows=epic_rows, setup=None if enum else 'epicField'),
                group=dict(rows=group_rows, setup='epicField' if not enum else None if group_defs else 'groups'),
                release=dict(rows=release_rows, setup=None if milestone_repo else 'milestoneRepo'))


def charts(data, selection, observations, now=None, plan_store=None, project_key=''):
    data = copy.deepcopy(data)
    if selection.get('sprintDays'):
        for f in data['fields']:
            if f['id'] == selection.get('iterationField'):
                config = f.get('configuration') or {}
                for it in config.get('iterations', []) + config.get('completedIterations', []):
                    it['duration'] = selection['sprintDays']
    tz = 'Asia/Tokyo'
    today = day(now or datetime.now(timezone.utc).isoformat(), tz)
    now_dt = (datetime.fromisoformat(now.replace('Z', '+00:00')) if len(now) > 10 else datetime.combine(today, time(12), ZoneInfo(tz))) if now else datetime.now(timezone.utc)
    field = next((f for f in data['fields'] if f['id'] == selection.get('iterationField')), {})
    config = field.get('configuration') or {}
    iterations = sorted(config.get('iterations', []) + config.get('completedIterations', []), key=lambda i: i['startDate'])
    # Cross-iteration charts stop at the current iteration. Iterations that start after today are
    # dropped, so the current one (start <= today <= last day) is the last one drawn. With no current
    # iteration (a gap, or all past) the latest started one ends the chart; all future gives nothing.
    shown = [i for i in iterations if day(i['startDate']) <= today]
    current = next((i['id'] for i in iterations if day(i['startDate']) <= today < day(i['startDate']) + timedelta(days=i['duration'])), '')
    selection = dict(selection, timezone=tz, iteration=selection.get('iteration') or current)
    selection['repos'] = [r.removeprefix('https://github.com/').rstrip('/') for r in selection.get('repos', [])]
    result = report(data, selection, now=now)
    issues = [i for i in data['issues'] if not selection['repos'] or i['repo'] in selection['repos']]
    numeric, iteration_field = selection.get('numeric', ''), selection.get('iterationField', '')
    enum = selection.get('enum', '')
    enum_field = next((f for f in data['fields'] if f['id'] == enum), {})
    epics = sorted({i['fields'].get(enum) or '未設定' for i in issues} | {o['name'] for o in enum_field.get('options', [])})
    epic_order = selection.get('epicOrder') or []
    epics = order_epics(epics, epic_order)
    epic = selection.get('epic') or (epics[0] if epics else '')
    group_defs = selection.get('epicGroups') or []
    group_names = [g['name'] for g in group_defs]
    group_name = selection.get('epicGroup') if selection.get('epicGroup') in group_names else (group_names[0] if group_names else '')
    group = next((g for g in group_defs if g['name'] == group_name), None)
    known_epics = set(epics)
    # Count each issue once even if a group lists an epic twice.
    group_issues = list({i['id']: i for i in issues if (i['fields'].get(enum) or '未設定') in group['epics']}.values()) if group and enum else []
    milestone_repo = selection.get('milestoneRepo', '').removeprefix('https://github.com/').rstrip('/')
    milestones = {i['milestone']['id']: i['milestone'] for i in issues if i.get('milestone') and i['repo'] == milestone_repo}
    milestones.update({m['id']:m for m in data.get('milestoneCatalog', [])})
    milestone = selection.get('milestone') or next(iter(milestones), '')

    # Planned = iteration contents at 17:00 JST on its start day; see backend/planned.py.
    result['velocity'] = result['velocity'][:len(shown)]
    for row, it in zip(result['velocity'], shown):
        row.update(planned_row(it, observations, now_dt, tz, iteration_field, numeric, selection['repos'], plan_store, project_key))
    known = {i['id']: i for i in data['issues']}
    # Preserve release membership/state from its own fetch; join only current Project fields.
    release_pool = [dict(i, fields=dict(i['fields'], **known.get(i['id'], {}).get('fields', {})))
                    for i in data.get('milestoneIssues', data['issues'])]
    epic_issues = [i for i in issues if (i['fields'].get(enum) or '未設定') == epic] if enum else []
    release_issues = [i for i in release_pool if (i.get('milestone') or {}).get('id') == milestone and i['repo'] == milestone_repo]
    current_issues = [i for i in issues if i['fields'].get(iteration_field) == selection['iteration']] if selection['iteration'] else []
    unit = next((f['name'] for f in data['fields'] if f['id'] == numeric), 'issue件数')
    progress = progress_lists(issues, release_pool, epics, group_defs, milestones, enum, milestone_repo, numeric, today, tz)
    return dict(report=result, progress=progress, currentIteration=selection['iteration'], epics=epics, epicOrderUnknown=[e for e in epic_order if e not in known_epics], epic=epic, milestones=list(milestones.values()), milestone=milestone,
                scopes=dict(unit=unit, project=len(issues), iteration=len(current_issues) if selection['iteration'] else None, epic=len(epic_issues), group=len(group_issues), release=len(release_issues), releaseRepo=milestone_repo),
                epicBurn=burndown_series(epic_issues, shown, today, tz, numeric) if enum else [],
                epicReport=scope_report(epic_issues, today, tz, numeric) if enum else None,
                releaseReport=scope_report(release_issues, today, tz, numeric) if milestone else None,
                epicGroups=group_names, epicGroup=group_name,
                groupBurn=burndown_series(group_issues, shown, today, tz, numeric) if group else [],
                groupReport=scope_report(group_issues, today, tz, numeric) if group else None,
                groupInfo=dict(epics=group['epics'], unknown=[e for e in group['epics'] if e not in known_epics]) if group else None,
                releaseBurn=burndown_series(release_issues, shown, today, tz, numeric) if milestone else [],
                evidence='バーンは現在の割当・数値による再構成。予定は開始日観測の参考値で、計画確定値ではありません。リリースは指定repoの現在のmilestone所属・Numberで全体を再構成。現在のポイントは作成時から適用します。過去のmilestone割当・Number変更は不明。数値未取得・未設定は既知分に含めず、不足件数を表示します。')
