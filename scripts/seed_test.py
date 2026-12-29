"""Explicit seed for ONLY the newly authorized test project and test repositories."""
import json
import subprocess
import sys
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.github import gh, graphql


def main():
    if sys.argv[1:] != ['--confirm-test-only']:
        raise SystemExit('Usage: python3 scripts/seed_test.py --confirm-test-only')
    receipt=ROOT/'fixtures/test-resources.json'
    if receipt.exists():
        raise SystemExit('Receipt exists; no writes made. Inspect existing test resources first.')
    project=gh(['project','view','13','--owner','imishinist','--format','json'])
    if project['title']!='Kiro Projects App Test 2026-12-25':
        raise SystemExit('Dedicated test project title mismatch; refusing writes.')
    pid=project['id']
    fields=gh(['project','field-list','13','--owner','imishinist','--format','json'])['fields']
    by_name={f['name']:f for f in fields}
    for name,typ in [('Points','NUMBER'),('Checkpoint','SINGLE_SELECT')]:
        if name not in by_name:
            args=['project','field-create','13','--owner','imishinist','--name',name,'--data-type',typ,'--format','json']
            if typ=='SINGLE_SELECT':args+=['--single-select-options','バリデーション,新規登録,更新']
            by_name[name]=gh(args)
    if 'Sprint' not in by_name:
        query='''mutation($input:CreateProjectV2FieldInput!){createProjectV2Field(input:$input){projectV2Field{... on ProjectV2IterationField{id name configuration{iterations{id title startDate duration}}}}}}'''
        inp=dict(projectId=pid,name='Sprint',dataType='ITERATION',iterationConfiguration=dict(startDate='2026-12-21',duration=14,iterations=[dict(title='Test Sprint 1',startDate='2026-12-21',duration=14),dict(title='Test Sprint 2',startDate='2027-01-04',duration=14)]))
        response=subprocess.run(['gh','api','graphql','--input','-'],input=json.dumps(dict(query=query,variables=dict(input=inp))),text=True,capture_output=True,check=True)
        result=json.loads(response.stdout)
        if result.get('errors'):raise SystemExit('Iteration field creation failed')
        by_name['Sprint']=result['data']['createProjectV2Field']['projectV2Field']
    repos=['imishinist/kirocrewapp-gh-projects-poc','imishinist/kirocrewapp-gh-projects-test-data']
    probe=subprocess.run(['gh','repo','view',repos[1]],capture_output=True)
    if probe.returncode:
        subprocess.run(['gh','repo','create',repos[1],'--private','--description','Dedicated test data for Projects Insights'],check=True)
    out=dict(project=project['url'],projectId=pid,repos=repos,issues=[],milestones=[])
    for repo in repos:
        milestones=gh(['api',f'repos/{repo}/milestones?state=all'])
        milestone=next((m for m in milestones if m['title']=='Projects Insights Test Release'),None)
        if not milestone:
            milestone=gh(['api',f'repos/{repo}/milestones','-f','title=Projects Insights Test Release','-f','due_on=2027-01-15T00:00:00Z'])
        out['milestones'].append(milestone['html_url'])
        existing=gh(['issue','list','--repo',repo,'--state','all','--json','number,title,url'])
        for n in range(1,4):
            title=f'[Projects Insights Test] {n}'
            issue=next((i for i in existing if i['title']==title),None)
            if not issue:
                issue=gh(['api',f'repos/{repo}/issues','-f',f'title={title}','-f','body=Dedicated test issue. No production data.','-F',f'milestone={milestone["number"]}'])
                issue['url']=issue['html_url']
            item=gh(['project','item-add','13','--owner','imishinist','--url',issue['url'],'--format','json'])
            if n==1:
                subprocess.run(['gh','issue','close',str(issue['number']),'--repo',repo],check=True,capture_output=True)
            if n==2:
                subprocess.run(['gh','issue','close',str(issue['number']),'--repo',repo],check=True,capture_output=True)
                subprocess.run(['gh','issue','reopen',str(issue['number']),'--repo',repo],check=True,capture_output=True)
            gh(['project','item-edit','--id',item['id'],'--project-id',pid,'--field-id',by_name['Points']['id'],'--number',str(n-1),'--format','json'])
            options=by_name['Checkpoint']['options']
            gh(['project','item-edit','--id',item['id'],'--project-id',pid,'--field-id',by_name['Checkpoint']['id'],'--single-select-option-id',options[n-1]['id'],'--format','json'])
            sprint=by_name['Sprint']
            if 'configuration' not in sprint:
                sprint=graphql('query($id:ID!){node(id:$id){... on ProjectV2IterationField{configuration{iterations{id}}}}}',id=sprint['id'])['node']|{'id':sprint['id']}
            gh(['project','item-edit','--id',item['id'],'--project-id',pid,'--field-id',by_name['Sprint']['id'],'--iteration-id',sprint['configuration']['iterations'][0]['id'],'--format','json'])
            if n==2:
                # Project status automation may close again while editing fields.
                # Reopen after the final edit; no historical dates are changed.
                subprocess.run(['gh','issue','reopen',str(issue['number']),'--repo',repo],check=True,capture_output=True)
            out['issues'].append(issue['url'])
    receipt.write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(out,ensure_ascii=False,indent=2))


if __name__=='__main__':main()
