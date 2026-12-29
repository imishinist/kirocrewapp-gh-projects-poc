import {test,expect,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
import {basename,join} from 'node:path'

// The production entry is served byte-for-byte, with the existing isolated SDK provider.
async function production(page:Page){
 const runtime=await build({entryPoints:['e2e/runtime.tsx'],bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}})
 const imports=Object.fromEntries(['react','react-dom','react-dom/client','react/jsx-runtime','@kirocrew/app-sdk'].map(name=>[name,'/runtime.mjs']))
 await page.route('**/runtime.mjs',route=>route.fulfill({contentType:'text/javascript',body:runtime.outputFiles[0].text}))
 await page.route(/\/dist\/index\.mjs(?:\?.*)?$/,async route=>route.fulfill({contentType:'text/javascript',body:await readFile('dist/index.mjs','utf8')}))
 await page.route('**/e2e/artifact.html',async route=>{
  const html=(await readFile('e2e/artifact.html','utf8')).replace("import manifest from '../../app.json';",'const manifest='+await readFile('../app.json','utf8')+';').replace("post:()=>Promise.reject(Error('read only'))",`post:async(path,body)=>{if(!path.startsWith('/apps/gh-projects-insights/api/'))throw Error('invalid API mount');const r=await fetch(path.replace('/apps/gh-projects-insights/api/','/api/'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);return d}`)
  await route.fulfill({contentType:'text/html',body:html.replace('<script type="module">',`<script type="importmap">${JSON.stringify({imports})}</script><script type="module">`)})
 })
}

async function fixture(page:Page){
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 const config={id:'A',name:'A',sources:[{owner:'owner',kind:'user',number:1}],repos:[],iterationField:'ITERATION:Sprint',numeric:'NUMBER:ストーリーポイント',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',epic:'バリデーション',milestone:demo.milestone}
 let saved=[config,{...config,id:'B',name:'B'}]
 const calls:any[]=[],replies:any[]=[]
 let failSave=false,delay:(s:any)=>number=()=>0
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{projects:saved}})
  const value=route.request().postDataJSON()
  if(failSave)return route.fulfill({status:503,json:{error:'fixture save failure'}})
  saved=saved.map(p=>p.id===value.id?value:p)
  await route.fulfill({json:value})
 })
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams,selection=JSON.parse(q.get('selection')||'{}')
  calls.push({id:q.get('id'),selection,refresh:q.get('refresh')})
  // Real backend computation over the declared synthetic data, not frozen response numbers.
  const response=await page.request.get('/api/project-report?'+new URLSearchParams({id:'demo',selection:JSON.stringify(selection)}))
  const packet=await response.json()
  await new Promise(resolve=>setTimeout(resolve,delay(selection)))
  await route.fulfill({json:packet})
  replies.push(selection)
 })
 return {demo,calls,replies,setDelay:(fn:(s:any)=>number)=>{delay=fn},setFail:(value:boolean)=>{failSave=value}}
}

test('production selections reach the API and numbers; epic and refresh keep chart nodes and open tables',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 const f=await fixture(page);await production(page)
 let documents=0;page.on('request',r=>{if(r.isNavigationRequest())documents++})
 await page.goto('/e2e/artifact.html')
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 await page.getByRole('combobox',{name:'fixtureの集計'}).selectOption('')
 await expect(page.getByRole('row',{name:'12月 後半 6 3',exact:false})).toBeVisible()
 expect(f.calls.at(-1).selection.numeric).toBe('')
 const epic=page.locator('[data-panel=epic]')
 await epic.locator('summary').click()
 await epic.scrollIntoViewIfNeeded()
 const before=await epic.locator('tbody').first().textContent()||''
 await page.evaluate(()=>{(window as any).charts=[...document.querySelectorAll('.recharts-wrapper')];(window as any).scrollBefore=scrollY})
 f.setDelay(()=>500)
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('新規登録')
 await expect(epic).toHaveAttribute('aria-busy','true')
 for(const name of ['burn','release','velocity'])await expect(page.locator(`[data-panel=${name}]`)).toHaveAttribute('aria-busy','false')
 expect(await page.evaluate(()=>(window as any).charts.every((node:any)=>node.isConnected))).toBe(true)
 await expect(epic).toHaveAttribute('aria-busy','false')
 await expect(epic.locator('tbody').first()).not.toHaveText(before)
 expect(await epic.locator('details').evaluate(node=>(node as HTMLDetailsElement).open)).toBe(true)
 expect(await page.evaluate(()=>Math.abs(scrollY-(window as any).scrollBefore))).toBeLessThan(3)
 expect(await page.evaluate(()=>(window as any).charts.every((node:any,n:number)=>node===document.querySelectorAll('.recharts-wrapper')[n]))).toBe(true)
 expect(f.calls.at(-1).selection.epic).toBe('新規登録')
 const release=page.locator('[data-panel=release]')
 await release.locator('summary').click()
 const releaseBefore=await release.locator('details tbody').textContent()||''
 await page.getByRole('combobox',{name:'マイルストーン',exact:true}).selectOption('demo-m1')
 await expect(release).toHaveAttribute('aria-busy','true')
 await expect(epic).toHaveAttribute('aria-busy','false')
 await expect(release).toHaveAttribute('aria-busy','false')
 await expect(release.locator('details tbody')).not.toHaveText(releaseBefore)
 expect(f.calls.at(-1).selection.milestone).toBe('demo-m1')
 await page.getByRole('combobox',{name:'バーンのIteration'}).selectOption('demo-i6')
 await expect(page.locator('[data-panel=burn]')).toHaveAttribute('aria-busy','true')
 await expect(page.locator('[data-panel=velocity]')).toHaveAttribute('aria-busy','false')
 await expect(page.getByText('このIterationのissueは0件です。他のパネルは全Iterationを表示します。')).toBeVisible()
 await expect(page.getByRole('row',{name:'12月 後半 6 3',exact:false})).toBeVisible()
 expect(f.calls.at(-1).selection.iteration).toBe('demo-i6')
 await page.getByRole('button',{name:'再読取',exact:true}).click()
 await expect(page.locator('[data-panel=velocity]')).toHaveAttribute('aria-busy','true')
 await expect(page.locator('[data-panel=velocity]')).toHaveAttribute('aria-busy','false')
 expect(f.calls.at(-1).refresh).toBe('1')
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('更新')
 await expect(epic).toHaveAttribute('aria-busy','false')
 expect(f.calls.at(-1).refresh).toBe(null)
 expect(await page.evaluate(()=>(window as any).charts.every((node:any)=>node.isConnected))).toBe(true)
 expect(documents).toBe(1)
 expect(errors).toEqual([])
 await test.info().attach('selection-requests.json',{body:JSON.stringify(f.calls,null,2),contentType:'application/json'})
})

test('reverse replies cannot restore an old epic; failed saves retain choices across projects and can retry',async({page})=>{
 const f=await fixture(page);await production(page)
 await page.goto('/e2e/artifact.html')
 const epic=page.getByRole('combobox',{name:'epic',exact:true}),project=page.getByRole('combobox',{name:'プロジェクト',exact:true})
 await expect(epic).toHaveValue('バリデーション')
 f.setDelay(s=>s.epic==='新規登録'?900:50)
 f.setFail(true)
 await epic.selectOption('新規登録')
 await epic.selectOption('更新')
 await expect(page.locator('[data-panel=epic] .scope').first()).toContainText('更新 / 全Iteration')
 await expect(page.getByRole('alert')).toContainText('保存に失敗しました')
 await project.selectOption('B')
 await expect(epic).toHaveValue('バリデーション')
 await expect(page.getByRole('alert')).toHaveCount(0)
 await project.selectOption('A')
 await expect(epic).toHaveValue('更新')
 await expect(page.getByRole('alert')).toContainText('保存に失敗しました')
 f.setFail(false)
 await page.getByRole('button',{name:'選択を再保存'}).click()
 await expect(page.getByRole('alert')).toHaveCount(0)
 // Wait for the earlier reply itself, not a timing guess.
 await expect.poll(()=>f.replies.some(c=>c.epic==='新規登録')).toBe(true)
 await expect(epic).toHaveValue('更新')
 await expect(page.locator('[data-panel=epic] .scope').first()).toContainText('更新 / 全Iteration')
 await page.reload()
 await expect(epic).toHaveValue('更新')
})

// Isolated transport/storage; calculations still use the real fixture API.
async function settingsFixture(page:Page,existing:boolean){
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 const template={name:'新規テストProject',sources:[{kind:'user',owner:'owner',number:13}],repos:['https://github.com/demo/api','https://github.com/demo/web'],iterationField:'ITERATION:Sprint',numeric:'',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',milestoneRepo:'https://github.com/demo/api'}
 let saved:any[]=existing?[{...template,id:'keep',name:'Keep',sources:[{kind:'user',owner:'owner',number:1}]}]:[]
 const original=JSON.stringify(saved),posts:any[]=[],calls:any[]=[],replies:any[]=[]
 let fail=false,holdNext=false,release:()=>void=()=>{}
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{projects:saved,fixture:true}})
  const body=route.request().postDataJSON();posts.push(body)
  if(fail)return route.fulfill({status:503,json:{error:'fixture save failure'}})
  const value={...body,id:body.id||'saved13'},old=saved.find(p=>p.id===value.id)
  if(old){const scope=['sources','repos'].some(k=>JSON.stringify(old[k])!==JSON.stringify(value[k]));for(const [choice,field] of [['iteration','iterationField'],['epic','enum'],['milestone','milestoneRepo']])if(scope||old[field]!==value[field])value[choice]=''}
  saved=old?saved.map(p=>p.id===value.id?value:p):[...saved,value]
  await route.fulfill({json:value})
 })
 await page.route('**/api/catalog?**',route=>route.fulfill({json:demo}))
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams,id=q.get('id'),config=saved.find(p=>p.id===id)
  const call={id,config:structuredClone(config),selection:JSON.parse(q.get('selection')||'{}')};calls.push(call)
  const held=holdNext;holdNext=false
  const response=await page.request.get('/api/project-report?'+new URLSearchParams({id:'demo',selection:JSON.stringify({...config,...call.selection})}))
  const packet=await response.json()
  if(held)await new Promise<void>(r=>{release=r})
  await route.fulfill({json:{...packet,data:{...packet.data,demo:!config},evidence:'Isolated synthetic fixture; not a live GitHub read.'}})
  replies.push(call)
 })
 return {template,posts,calls,replies,original,saved:()=>saved,setFail:(v:boolean)=>{fail=v},hold:()=>{holdNext=true},release:()=>release()}
}

for(const existing of [false,true])test(`settings flow saves a newly created project as an ordinary editable project; existing=${existing}`,async({page})=>{
 const f=await settingsFixture(page,existing);await production(page);await page.goto('/e2e/artifact.html')
 const picker=page.getByRole('combobox',{name:'プロジェクト',exact:true})
 await expect(picker).toHaveValue(existing?'keep':'demo')
 await expect(picker.locator('option[value="test-resources"]')).toHaveCount(0)
 await page.getByRole('button',{name:'設定',exact:true}).click()
 // Nothing is pre-filled: there is no built-in Project13/test template.
 await expect(page.getByRole('button',{name:/Project13/})).toHaveCount(0)
 await page.getByRole('button',{name:'projectを作成'}).click()
 await page.getByLabel('名称',{exact:true}).fill(f.template.name)
 await page.locator('summary',{hasText:'URLを直接入力'}).evaluateAll(e=>e.forEach(d=>((d.parentElement as HTMLDetailsElement).open=true)))
 await page.getByLabel('GitHub Projects URL').fill('https://github.com/users/owner/projects/13')
 await page.locator('summary',{hasText:'URLを直接入力'}).evaluateAll(e=>e.forEach(d=>((d.parentElement as HTMLDetailsElement).open=true)))
 await page.getByLabel('GitHub Repository URL').fill(f.template.repos.join('\n'))
 expect(f.posts).toHaveLength(0)
 expect(JSON.stringify(f.saved())).toBe(f.original)
 await page.getByRole('button',{name:'フィールドを読取'}).click()
 await page.getByRole('combobox',{name:'iterationフィールド',exact:true}).selectOption('ITERATION:Sprint')
 await page.getByRole('combobox',{name:'epicフィールド',exact:true}).selectOption('SINGLE_SELECT:チェックポイント')
 await page.getByRole('combobox',{name:'Statusフィールド',exact:true}).selectOption('SINGLE_SELECT:Status')
 await page.getByLabel('マイルストーンのrepo').selectOption('https://github.com/demo/api')
 await page.getByRole('combobox',{name:'集計',exact:true}).selectOption('NUMBER:ストーリーポイント')
 if(existing)await page.screenshot({path:test.info().outputPath('settings-new-project-form.png')})
 f.setFail(true)
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('alert')).toContainText('fixture save failure')
 expect(JSON.stringify(f.saved())).toBe(f.original)
 await expect(picker).toHaveValue(existing?'keep':'demo')
 f.setFail(false)
 await page.getByRole('button',{name:'設定を保存'}).dblclick()
 await expect(picker).toHaveValue('saved13')
 await expect.poll(()=>f.saved().length).toBe(existing?2:1)
 await page.getByRole('button',{name:'ダッシュボード',exact:true}).click()
 await expect(page.locator('.recharts-wrapper')).toHaveCount(6)
 await expect(page.getByRole('combobox',{name:'集計単位'})).toHaveValue('NUMBER:ストーリーポイント')
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 await expect.poll(()=>f.calls.at(-1)?.id).toBe('saved13')
 expect(f.calls.at(-1).selection.numeric).toBe('NUMBER:ストーリーポイント')
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('更新')
 await expect.poll(()=>f.saved().find(p=>p.id==='saved13').epic).toBe('更新')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByLabel('名称',{exact:true})).toHaveValue(f.template.name)
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByText('保存しました',{exact:true})).toBeVisible()
 expect(f.saved().filter(p=>p.sources[0].number===13)).toHaveLength(1)
 if(existing){await picker.selectOption('keep');await expect(page.getByLabel('名称',{exact:true})).toHaveValue('Keep');await picker.selectOption('saved13')}
 await page.reload()
 await expect(picker).toHaveValue('saved13')
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue('更新')
 if(existing)await page.screenshot({path:test.info().outputPath('settings-new-project-dashboard.png')})
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByLabel('名称',{exact:true})).toHaveValue(f.template.name)
 if(existing)expect(JSON.stringify(f.saved().filter(p=>p.id==='keep'))).toBe(f.original)
 await expect.poll(()=>f.replies.length).toBe(f.calls.length)
})

test('settings revisions discard old choices and delayed packets without destroying dashboard nodes',async({page})=>{
 const f=await settingsFixture(page,true);await production(page);await page.goto('/e2e/artifact.html')
 const picker=page.getByRole('combobox',{name:'プロジェクト',exact:true})
 await expect(page.locator('.recharts-wrapper')).toHaveCount(8)
 await page.locator('[data-panel=epic] summary').click()
 await page.evaluate(()=>{(window as any).charts=[...document.querySelectorAll('.recharts-wrapper')]})
 f.hold()
 await page.getByRole('combobox',{name:'集計単位'}).selectOption('NUMBER:ストーリーポイント')
 await expect.poll(()=>f.calls.at(-1)?.selection.numeric).toBe('NUMBER:ストーリーポイント')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await page.getByRole('button',{name:'フィールドを読取'}).click()
 await page.getByLabel('名称',{exact:true}).fill('Changed')
 await page.locator('summary',{hasText:'URLを直接入力'}).evaluateAll(e=>e.forEach(d=>((d.parentElement as HTMLDetailsElement).open=true)))
 await page.getByLabel('GitHub Repository URL').fill('https://github.com/demo/web')
 await page.getByRole('combobox',{name:'集計',exact:true}).selectOption('')
 await page.getByRole('combobox',{name:'epicフィールド',exact:true}).selectOption('SINGLE_SELECT:Status')
 await page.getByLabel('マイルストーンのrepo').selectOption('https://github.com/demo/web')
 f.setFail(true)
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('alert')).toContainText('fixture save failure')
 expect(f.saved()[0]).toMatchObject({id:'keep',name:'Keep',numeric:'NUMBER:ストーリーポイント'})
 f.setFail(false)
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByText('保存しました',{exact:true})).toBeVisible()
 await expect.poll(()=>f.calls.at(-1)?.config.name).toBe('Changed')
 expect(f.calls.at(-1)).toMatchObject({id:'keep',config:{repos:['https://github.com/demo/web'],enum:'SINGLE_SELECT:Status',numeric:'',milestoneRepo:'https://github.com/demo/web'},selection:{numeric:'',iteration:'',epic:'',milestone:''}})
 await page.getByRole('button',{name:'ダッシュボード',exact:true}).click()
 await expect(page.getByText('表示中: Changed',{exact:true})).toBeVisible()
 await expect(page.locator('[data-panel=release] .scope')).toContainText('demo/web')
 await expect(page.locator('[data-panel=velocity] .scope')).toContainText('issue件数')
 for(const name of ['burn','epic','release','velocity'])await expect(page.locator(`[data-panel=${name}] .scope`).first()).toContainText('0件')
 await expect(page.locator('[data-panel=velocity]').getByRole('row',{name:'12月 後半 0 0',exact:false})).toBeVisible()
 f.release()
 await expect.poll(()=>f.replies.some(c=>c.selection.numeric==='NUMBER:ストーリーポイント')).toBe(true)
 await expect(page.getByRole('combobox',{name:'集計単位'})).toHaveValue('')
 expect(await page.locator('[data-panel=epic] details').evaluate(n=>(n as HTMLDetailsElement).open)).toBe(true)
 expect(await page.evaluate(()=>(window as any).charts.map((n:any,i:number)=>n.isConnected&&n===document.querySelectorAll('.recharts-wrapper')[i]))).toEqual([true,true,true,true,false,false,false,false]) // no group and no milestone in the saved settings: the group card (2 charts) and the release report are unmounted; velocity shifts up
 await picker.selectOption('demo');await expect(page.locator('.notice strong')).toHaveText('fixture • 架空データ')
 await picker.selectOption('keep');await expect(page.getByText('表示中: Changed',{exact:true})).toBeVisible()
 await page.reload();await expect(picker).toHaveValue('keep')
 await expect(page.getByRole('combobox',{name:'集計単位'})).toHaveValue('')
 await expect(page.locator('[data-panel=release] .scope')).toContainText('demo/web')
 await expect.poll(()=>f.replies.length).toBe(f.calls.length)
})

for(const returnEarly of [false,true])test(`first uncached project keeps nodes, tables and scroll; return early=${returnEarly}`,async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 const a={id:'A',name:'Project A',iterationField:'ITERATION:Sprint',numeric:'NUMBER:ストーリーポイント',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',epic:'バリデーション'}
 const projects=[a,{...a,id:'B',name:'Project B',numeric:''}]
 let releaseB:()=>void=()=>{},bFinished=false,aFinished=0,documents=0
 page.on('request',r=>{if(r.isNavigationRequest())documents++})
 await page.route('**/api/projects',r=>r.fulfill({json:{projects}}))
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams,id=q.get('id'),config=projects.find(p=>p.id===id)!
  const response=await page.request.get('/api/project-report?'+new URLSearchParams({id:'demo',selection:JSON.stringify({...config,...JSON.parse(q.get('selection')||'{}')})}))
  const packet=await response.json()
  if(id==='B')await new Promise<void>(resolve=>{releaseB=resolve})
  await route.fulfill({json:packet});if(id==='B')bFinished=true;else aFinished++
 })
 await production(page);await page.goto('/e2e/artifact.html')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(8)
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 await page.locator('[data-panel=epic] summary').click()
 await page.evaluate(()=>{scrollTo(0,650);(window as any).charts=[...document.querySelectorAll('.recharts-wrapper')];(window as any).position=scrollY})
 const state=()=>page.evaluate(()=>({nodes:(window as any).charts.map((node:any,n:number)=>node.isConnected&&node===document.querySelectorAll('.recharts-wrapper')[n]),open:(document.querySelector('[data-panel=epic] details') as HTMLDetailsElement).open,scroll:scrollY-(window as any).position}))
 const project=page.getByRole('combobox',{name:'プロジェクト',exact:true})
 await project.selectOption('B')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(8)
 await expect(page.getByText('読取先: Project B / 表示中: Project A（前の値）',{exact:true})).toBeVisible()
 await expect(page.getByRole('combobox',{name:'fixtureの集計'})).toBeDisabled()
 for(const name of ['burn','epic','release','velocity'])await expect(page.locator(`[data-panel=${name}]`)).toHaveAttribute('aria-busy','true')
 expect(await state()).toEqual({nodes:Array(8).fill(true),open:true,scroll:0})
 if(returnEarly)await project.selectOption('A')
 releaseB()
 await expect.poll(()=>bFinished).toBe(true)
 if(!returnEarly){
  await expect(page.getByText('表示中: Project B',{exact:true})).toBeVisible()
  await expect(page.getByRole('row',{name:'12月 後半 6 3',exact:false})).toBeVisible()
  expect(await state()).toEqual({nodes:Array(8).fill(true),open:true,scroll:0})
  await project.selectOption('A')
 }
 await expect.poll(()=>aFinished).toBe(2)
 await expect(page.getByText('表示中: Project A',{exact:true})).toBeVisible()
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 expect(await state()).toEqual({nodes:Array(8).fill(true),open:true,scroll:0})
 expect(documents).toBe(1)
})

test('opt-in live receipt read with production ESM and installed host light/dark CSS',async({page})=>{
 test.skip(process.env.GPI_LIVE_READ!=='1'||!process.env.GPI_HOST_ASSETS,'Needs explicit read-only GitHub opt-in and installed host CSS')
 test.setTimeout(90000)
 const live=JSON.parse(execFileSync('python3',['-c',`
import json,time
from backend.server import project_template
from backend.github import fetch_project,resolve,fetch_repository_milestones
from backend.projects import merge_projects
p=dict(project_template(),id='live-fixture')
d=merge_projects([fetch_project(resolve(s['owner'],s['number'],s['kind'])) for s in p['sources']])
m=fetch_repository_milestones(p['milestoneRepo'].removeprefix('https://github.com/'))
known={i['id']:i for i in d['issues']}
d.update(milestoneCatalog=m['milestones'],milestoneIssues=[known.get(i['id'],i) for i in m['issues']])
at=time.time()
observed=dict(at=at,fields=[f['id'] for f in d['fields']],issues=[dict(id=i['id'],fields=i['fields'],state=i['state'],repo=i['repo']) for i in d['issues']])
print(json.dumps(dict(project=p,data=d,syncedAt=at,observations=[observed],stale=False)))
`],{cwd:'..',encoding:'utf8',timeout:80000}))
 expect(live.data.issues).toHaveLength(6)
 expect(new Set(live.data.issues.map((i:any)=>i.repo)).size).toBe(2)
 const requests:any[]=[]
 await page.route('**/api/projects',r=>r.fulfill({json:r.request().method()==='POST'?r.request().postDataJSON():{projects:[live.project]}}))
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams
  if(q.get('id')!=='live-fixture')return route.fulfill({status:404,json:{error:'Select the saved fixture project'}})
  const selection={...live.project,...JSON.parse(q.get('selection')||'{}')};requests.push(selection)
  // Current GitHub bytes; isolated transport and one fresh local observation only.
  const computed=JSON.parse(execFileSync('python3',['-c',`import json,sys;from backend.projects import charts;p=json.load(sys.stdin);print(json.dumps(charts(p['data'],p['selection'],p['observations'])))`],{cwd:'..',encoding:'utf8',input:JSON.stringify({...live,selection})}))
  await route.fulfill({json:{...live,...computed}})
 })
 await production(page)
 await page.goto('/e2e/artifact.html')
 await expect(page.getByRole('combobox',{name:'プロジェクト',exact:true})).toHaveValue('live-fixture')
 await expect(page.getByRole('link',{name:'imishinist / Project13'})).toBeVisible()
 await expect(page.locator('.recharts-wrapper')).toHaveCount(8)
 const epic=page.locator('[data-panel=epic]')
 await epic.locator('summary').click()
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('新規登録')
 await expect(epic.locator('.scope')).toContainText('新規登録 / 全Iteration · 2件')
 const countValues=await epic.locator('tbody').first().textContent()||''
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('更新')
 await expect(epic.locator('.scope')).toContainText('更新 / 全Iteration · 2件')
 await expect(epic.locator('tbody').first()).toHaveText(countValues)
 await expect(epic.locator('.comparison')).toContainText('対象の数値が同じため、形は同じです。')
 await page.getByRole('combobox',{name:'集計単位'}).selectOption('NUMBER:Points')
 await expect(epic.locator('.scope')).toContainText('単位: Points')
 await expect(epic.locator('tbody').first()).not.toHaveText(countValues)
 expect(requests.at(-1)).toMatchObject({numeric:'NUMBER:Points',epic:'更新'})
 const host=process.env.GPI_HOST_ASSETS!
 const hostCss=await readFile(join(host,'first-load-shared-BATq6wAH.css'),'utf8')
 await page.route('**/*.woff2',async route=>{
  const path=new URL(route.request().url()).pathname
  const file=path.startsWith('/fonts/')?join(host,'..',path.slice(1)):join(host,basename(path))
  try{await route.fulfill({contentType:'font/woff2',body:await readFile(file)})}catch{await route.fulfill({status:404,body:''})}
 })
 await page.addStyleTag({content:hostCss})
 await page.evaluate(()=>document.fonts.ready)
 await page.setViewportSize({width:1440,height:1800})
 const styles:any[]=[]
 for(const theme of ['light','dark']){
  await page.evaluate(t=>{document.documentElement.dataset.theme=t;document.documentElement.dataset.mode=t;scrollTo(0,0)},theme)
  const result=await page.evaluate(()=>{
   const app=getComputedStyle(document.querySelector('main.gpi')!),body=getComputedStyle(document.body),heading=getComputedStyle(document.querySelector('main.gpi h2')!),select=getComputedStyle(document.querySelector('main.gpi select')!),root=getComputedStyle(document.documentElement)
   return {font:app.fontFamily,hostFont:body.fontFamily,weight:app.fontWeight,headingWeight:heading.fontWeight,headingSize:heading.fontSize,formWeight:select.fontWeight,text:app.color,bg:app.backgroundColor,tokenText:root.getPropertyValue('--text').trim(),tokenBg:root.getPropertyValue('--bg').trim()}
  })
  expect(result.font).toBe(result.hostFont)
  expect(result.weight).toBe('400');expect(result.headingWeight).toBe('600');expect(result.headingSize).toBe('16px');expect(result.formWeight).toBe('500')
  expect(result.text).toBe(theme==='light'?'rgb(63, 63, 70)':'rgb(228, 228, 231)')
  expect(result.bg).toBe(theme==='light'?'rgb(250, 250, 250)':'rgb(18, 20, 26)')
  styles.push({theme,...result})
  await page.screenshot({path:test.info().outputPath('ui-data-feedback-'+theme+'.png'),animations:'disabled'})
 }
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await test.info().attach('live-receipt-summary.json',{body:JSON.stringify({syncedAt:live.syncedAt,issues:live.data.issues.map((i:any)=>({url:i.url,state:i.state,fields:i.fields})),requests,styles},null,2),contentType:'application/json'})
})
