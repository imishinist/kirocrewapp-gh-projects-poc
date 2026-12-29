import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from 'esbuild'
test('manifest entry builds, imports and renders inside the API provider',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 // Import the production bytes unchanged, without Vite's NODE_ENV transform.
 const runtime=await build({entryPoints:['e2e/runtime.tsx'],bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}})
 const imports=Object.fromEntries(['react','react-dom','react-dom/client','react/jsx-runtime','@kirocrew/app-sdk'].map(name=>[name,'/runtime.mjs']))
 await page.route('**/runtime.mjs',route=>route.fulfill({contentType:'text/javascript',body:runtime.outputFiles[0].text}))
 let rawImports=0
 await page.route(/\/dist\/index\.mjs(?:\?.*)?$/,async route=>{rawImports++;await route.fulfill({contentType:'text/javascript',body:await readFile('dist/index.mjs','utf8')})})
 await page.route('**/e2e/artifact.html',async route=>{
  const html=(await readFile('e2e/artifact.html','utf8')).replace("import manifest from '../../app.json';",'const manifest='+await readFile('../app.json','utf8')+';')
  await route.fulfill({contentType:'text/html',body:html.replace('<script type="module">',`<script type="importmap">${JSON.stringify({imports})}</script><script type="module">`)})
 })
 await page.goto('/e2e/artifact.html')
 expect(await page.evaluate(()=>typeof (globalThis as any).process)).toBe('undefined')
 await expect(page.getByRole('heading',{name:'Projects Insight',exact:true})).toBeVisible().catch(error=>{throw new Error(JSON.stringify(errors)+': '+error.message)})
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 expect(errors).toEqual([])
 expect(rawImports).toBe(1)
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await page.getByRole('combobox',{name:'デモの集計'}).selectOption('NUMBER:ストーリーポイント')
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 expect(await page.evaluate(()=>typeof (globalThis as any).process)).toBe('undefined')
 expect(errors).toEqual([])
})
test('logical demo dashboard renders all five charts and labels synthetic history',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/')
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'epicバーンダウン'})).toBeVisible()
 await expect(page.getByRole('heading',{name:'リリースバーンダウン'})).toBeVisible()
 await expect(page.getByRole('heading',{name:'ベロシティ',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'累積フロー図'})).toBeVisible()
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await page.getByText('データと履歴の範囲',{exact:true}).click()
 await expect(page.getByText('2026-12-25基準', {exact:false})).toBeVisible()
 await expect(page.getByText('架空のStatus履歴を積み上げます。実測履歴ではありません。')).toBeVisible()
 await page.screenshot({path:'../evidence/projects-dashboard.png'})
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
 await expect(page.getByLabel('名称',{exact:true})).toHaveValue('新しいproject')
 await expect(page.getByRole('button',{name:'設定を保存'})).toBeDisabled()
 await page.screenshot({path:'../evidence/projects-settings.png'})
 await page.setViewportSize({width:390,height:844})
 await expect(page.getByRole('button',{name:'projectを作成'})).toBeVisible()
 expect(errors).toEqual([])
})

test('settings catalog, projects and last epic survive a reload',async({page})=>{
 let saved:any[]=[]
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='POST'){const p=route.request().postDataJSON();p.id=p.id||'p'+(saved.length+1);saved=[...saved.filter(v=>v.id!==p.id),p];await route.fulfill({json:p})}
  else await route.fulfill({json:{projects:saved}})
 })
 await page.route('**/api/catalog?**',route=>route.fulfill({json:demo}))
 await page.route('**/api/project-report?**',async route=>{const id=new URL(route.request().url()).searchParams.get('id');const p=saved.find(v=>v.id===id);await route.fulfill({json:{...demo,epic:p?.epic||demo.epic}})})
 await page.goto('/e2e/interactive.html')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await page.getByLabel('名称',{exact:true}).fill('開発')
 await page.getByLabel('GitHub Projects URL').fill('https://github.com/users/owner/projects/1\nhttps://github.com/orgs/team/projects/2')
 await page.getByRole('button',{name:'フィールドを読取'}).click()
 await page.getByRole('combobox',{name:'iterationフィールド',exact:true}).selectOption('ITERATION:Sprint')
 await page.getByRole('combobox',{name:'epicフィールド',exact:true}).selectOption('SINGLE_SELECT:チェックポイント')
 await page.getByRole('combobox',{name:'Statusフィールド',exact:true}).selectOption('SINGLE_SELECT:チェックポイント')
 await page.getByLabel('マイルストーンのrepo').selectOption('https://github.com/demo/api')
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('status')).toContainText('保存しました')
 expect(saved[0].sources).toHaveLength(2)
 await page.getByRole('button',{name:'ダッシュボード',exact:true}).click()
 const epic=demo.epics.at(-1)
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption(epic)
 await expect.poll(()=>saved[0].epic).toBe(epic)
 await page.reload()
 await expect(page.getByRole('combobox',{name:'プロジェクト',exact:true})).toHaveValue(saved[0].id)
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue(epic)
})

test('all five library graphs render observed fixture data',async({page})=>{
 const packet=await (await page.request.get('/api/project-report?id=demo')).json()
 packet.releaseBurn=packet.epicBurn
 packet.milestones=[{id:'test-milestone',title:'Fixture release'}]
 packet.milestone='test-milestone'
 packet.flow=[{at:'2026-12-24T00:00:00Z',values:{Todo:3,Done:1}},{at:'2026-12-25T00:00:00Z',values:{Todo:2,Done:2}}]
 const config={id:'fixture',name:'試験データ',statusField:'SINGLE_SELECT:Status',iterationField:'ITERATION:Sprint'}
 await page.route('**/api/projects',route=>route.fulfill({json:{projects:[config]}}))
 await page.route('**/api/project-report?**',route=>route.fulfill({json:packet}))
 await page.goto('/')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await page.getByRole('heading',{name:'累積フロー図'}).scrollIntoViewIfNeeded()
 await page.screenshot({path:'../evidence/projects-flow-fixture.png'})
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
})

test('A to B to A keeps latest choices and serializes delayed saves',async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 demo.milestones=[{id:'m1',title:'Release 1'},{id:'m2',title:'Release 2'}]
 const initial={name:'A',id:'A',sources:[{owner:'owner',kind:'user',number:1}],iterationField:'ITERATION:Sprint',enum:'SINGLE_SELECT:チェックポイント',epic:demo.epics[0],milestone:'m1'}
 let saved=[initial,{...initial,id:'B',name:'B'}]
 const posts:any[]=[];let active=0,maxActive=0
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='GET'){await route.fulfill({json:{projects:saved}});return}
  const value=route.request().postDataJSON();posts.push(value);active++;maxActive=Math.max(maxActive,active)
  await new Promise(resolve=>setTimeout(resolve,posts.length===1?1600:50))
  saved=saved.map(p=>p.id===value.id?value:p);active--
  await route.fulfill({json:value})
 })
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams,p=saved.find(p=>p.id===q.get('id'))||initial
  const selection=JSON.parse(q.get('selection')||'{}')
  await route.fulfill({json:{...demo,epic:selection.epic||p.epic,milestone:selection.milestone||p.milestone}})
 })
 await page.goto('/e2e/interactive.html')
 const project=page.getByRole('combobox',{name:'プロジェクト',exact:true}),epic=page.getByRole('combobox',{name:'epic',exact:true}),milestone=page.getByRole('combobox',{name:'マイルストーン',exact:true})
 await expect(project).toHaveValue('A')
 const latestEpic=demo.epics.at(-1)
 await epic.selectOption(latestEpic)
 await expect.poll(()=>posts.length).toBe(1)
 await project.selectOption('B')
 await expect(epic).toHaveValue(initial.epic)
 await project.selectOption('A')
 await expect(milestone).toHaveValue('m1')
 const immediateEpic=await epic.inputValue()
 await milestone.selectOption('m2')
 await expect.poll(()=>posts.length===2&&active===0?saved[0].milestone:'pending').toBe('m2')
 expect(immediateEpic).toBe(latestEpic)
 expect(posts[1]).toMatchObject({id:'A',epic:latestEpic,milestone:'m2'})
 expect(maxActive).toBe(1)
 await page.reload()
 await expect(epic).toHaveValue(latestEpic)
 await expect(milestone).toHaveValue('m2')
})

// Real demo API + real charts. No transport fixtures or user-setting writes.
test('demo count and Number show fixed values, weekend, choices and five graphs',async({page})=>{
 const writes:string[]=[];page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())})
 await page.goto('/')
 await expect(page.getByRole('combobox',{name:'プロジェクト',exact:true})).toHaveValue('demo')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await expect(page.getByRole('row',{name:'12月 後半 6 3',exact:false})).toBeVisible()
 await page.getByRole('combobox',{name:'デモの集計'}).selectOption('NUMBER:ストーリーポイント')
 await expect(page.getByRole('row',{name:'12月 後半 20 10',exact:false})).toBeVisible()
 await page.getByText('日別の値',{exact:true}).click()
 for(const d of ['2026-12-18','2026-12-19','2026-12-20']){
  const row=page.getByRole('row').filter({has:page.getByRole('rowheader',{name:d,exact:true})})
  await expect(row).toHaveText(d+'1315.5')
 }
 await page.getByText('日別の値',{exact:true}).click()
 await page.setViewportSize({width:1440,height:1800})
 await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence','demo-project-number.png')})
 await page.setViewportSize({width:1440,height:1000})
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption('新規登録')
 await page.getByRole('combobox',{name:'マイルストーン',exact:true}).selectOption('demo-m1')
 await expect(page.getByRole('combobox',{name:'マイルストーン',exact:true})).toHaveValue('demo-m1')
 await page.getByRole('heading',{name:'累積フロー図'}).scrollIntoViewIfNeeded()
 await expect(page.locator('.recharts-area')).toHaveCount(3)
 await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence','demo-project-flow.png')})
 await page.getByRole('combobox',{name:'バーンのIteration'}).selectOption('demo-i6')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 expect(writes).toEqual([])
})
