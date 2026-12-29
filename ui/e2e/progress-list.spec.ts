import {test,expect,Page} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from 'esbuild'

const evidence=new URL('../../evidence/',import.meta.url).pathname
// Import production bytes unchanged, inside the isolated SDK fixture (same as release-burndown.spec.ts).
async function production(page:Page){
 const runtime=await build({entryPoints:['e2e/runtime.tsx'],bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}})
 const imports=Object.fromEntries(['react','react-dom','react-dom/client','react/jsx-runtime','@kirocrew/app-sdk'].map(name=>[name,'/runtime.mjs']))
 await page.route('**/runtime.mjs',route=>route.fulfill({contentType:'text/javascript',body:runtime.outputFiles[0].text}))
 await page.route(/\/dist\/index\.mjs(?:\?.*)?$/,async route=>route.fulfill({contentType:'text/javascript',body:await readFile('dist/index.mjs','utf8')}))
 await page.route('**/e2e/artifact.html',async route=>{
  const html=(await readFile('e2e/artifact.html','utf8')).replace("import manifest from '../../app.json';",'const manifest='+await readFile('../app.json','utf8')+';')
  await route.fulfill({contentType:'text/html',body:html.replace('<script type="module">',`<script type="importmap">${JSON.stringify({imports})}</script><script type="module">`)})
 })
 await page.goto('/e2e/artifact.html')
 await expect(page.getByRole('heading',{name:'Projects Insight',exact:true})).toBeVisible()
}
const card=(page:Page)=>page.locator('[data-panel="progress"]')
const detail=(page:Page,kind:'epic'|'release'|'group')=>page.locator(`[data-panel="${kind}"]`)
const tab=(page:Page,name:string)=>card(page).getByRole('tab',{name:new RegExp('^'+name+'(（|$)')})

// A generated project: `epics` epics, `per` issues each, 12 milestones, 3 epic groups. Backend output is used unchanged.
const SCRIPT=`
import json,sys
from backend.projects import charts
epics,per,enum,milestone_repo,groups=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3],sys.argv[4],int(sys.argv[5])
ms=[dict(id=f'm{k}',title=f'v{k}',url='',dueOn=None if k==11 else f'2027-0{1+k%9}-15T00:00:00Z',state='OPEN') for k in range(12)]
issues=[]
for e in range(epics):
    for k in range(per):
        n=e*per+k
        closed=[dict(at=f'2026-12-{1+k%24:02d}T03:00:00Z',closed=True)] if (k+e)%3 else []
        issues.append(dict(id=f'i{n}',repo='o/api',state='CLOSED' if closed else 'OPEN',createdAt='2026-11-01T00:00:00Z',events=closed,fields={'sprint':'i1','epic':f'epic{e:03d}','points':1+n%5},milestone=ms[n%12]))
d=dict(id='x',title='t',url='',demo=True,omitted=0,warnings=[],issues=issues,milestoneCatalog=ms,
  fields=[dict(id='sprint',name='Sprint',dataType='ITERATION',configuration=dict(iterations=[dict(id='i1',title='I1',startDate='2026-12-21',duration=14)],completedIterations=[])),
          dict(id='points',name='Points',dataType='NUMBER'),dict(id='epic',name='Epic',dataType='SINGLE_SELECT',options=[])])
order=[f'epic{e:03d}' for e in reversed(range(min(epics,5)))]
s=dict(iterationField='sprint',iteration='i1',enum=enum,numeric=sys.argv[6],**json.loads(sys.argv[7]),milestoneRepo=milestone_repo,epicOrder=order,
  epicGroups=[dict(name=f'G{g}',epics=[f'epic{e:03d}' for e in range(g,epics,3)][:4]) for g in range(groups)])
print(json.dumps(dict(data=d,**charts(d,s,[],'2026-12-28'))))
`
const generate=(epics:number,per:number,field='epic',repo='https://github.com/o/api',groups=3,numeric='',pick={})=>JSON.parse(execFileSync('python3',['-c',SCRIPT,String(epics),String(per),field,repo,String(groups),numeric,JSON.stringify(pick)],{cwd:'..',encoding:'utf8',maxBuffer:1<<28}))
// `respond` answers by the request's selection, so detail cards show the picked element like the real server.
async function open(page:Page,response:any,respond?:(pick:any)=>any){
 await page.route('**/api/projects',route=>route.fulfill({json:{projects:[],fixture:true}}))
 await page.route('**/api/project-report?**',route=>route.fulfill({json:respond?respond(JSON.parse(new URL(route.request().url()).searchParams.get('selection')||'{}')):response}))
 await production(page)
}
const cell=(row:ReturnType<Page['locator']>,n:number)=>row.locator('td').nth(n)

test('list rows match the detail card for every element of every kind',async({page})=>{
 const response=generate(8,6,'epic','https://github.com/o/api',3,'points')
 await open(page,response,pick=>generate(8,6,'epic','https://github.com/o/api',3,'points',Object.fromEntries(['epic','epicGroup','milestone'].filter(k=>pick[k]).map(k=>[k,pick[k]]))))
 await expect(card(page).getByRole('heading',{name:'進捗一覧（全要素）'})).toBeVisible()
 for(const [name,kind,count] of [['epic','epic',8],['リリース','release',12],['epic group','group',3]] as const){
  await tab(page,name).click()
  const rows=card(page).locator('tbody tr')
  await expect(rows).toHaveCount(count)
  const model=response.progress[kind].rows
  for(let n=0;n<count;n++){
   const row=rows.nth(n),m=model[n]
   await expect(row.locator('.row-pick')).toHaveText(m.name)
   await expect(row.locator('.bar-cell')).toContainText(`${m.done} / ${m.total}`)
   await row.locator('.row-pick').click()
   const summary=detail(page,kind).locator('.report-summary')
   await expect(summary).toContainText(`残り ${m.remaining} / 全体 ${m.total}（Points）`)
   if(m.forecast.date)await expect(summary).toContainText(`完了予測: ${m.forecast.date}`)
   else if(m.status!=='done')await expect(summary).toContainText(`予測なし: ${m.forecast.reason}`)
   await expect(row).toHaveAttribute('aria-current','true')
  }
 }
})

test('order: epics by the configured order, groups by settings, releases by due date with none last',async({page})=>{
 const response=generate(8,4)
 await open(page,response)
 const names=async()=>card(page).locator('tbody th .row-pick').allTextContents()
 expect((await names()).slice(0,5)).toEqual(['epic004','epic003','epic002','epic001','epic000'])
 await tab(page,'epic group').click()
 expect(await names()).toEqual(['G0','G1','G2'])
 await tab(page,'リリース').click()
 const releases=await names(),due=response.progress.release.rows.map((r:any)=>r.due)
 expect(releases[releases.length-1]).toBe('v11')
 expect(due.slice(0,-1)).toEqual([...due.slice(0,-1)].sort())
 expect(due[due.length-1]).toBeNull()
 // Header sort: ascending, descending, back to the original order. State is in aria-sort, not color.
 const header=card(page).getByRole('columnheader',{name:/^名前/})
 await header.getByRole('button').click()
 await expect(header).toHaveAttribute('aria-sort','ascending')
 expect(await names()).toEqual([...releases].sort((a,b)=>a.localeCompare(b,'ja')))
 await header.getByRole('button').click()
 await expect(header).toHaveAttribute('aria-sort','descending')
 await header.getByRole('button').click()
 await expect(header).not.toHaveAttribute('aria-sort','ascending')
 expect(await names()).toEqual(releases)
 await card(page).getByRole('columnheader',{name:/^完了 \/ 全体/}).getByRole('button').click()
 const pct=await card(page).locator('tbody .pct').allTextContents()
 expect(pct.map(p=>parseInt(p))).toEqual([...pct.map(p=>parseInt(p))].sort((a,b)=>a-b))
})

test('click selects in the detail card and scrolls to it; keyboard works',async({page})=>{
 await page.setViewportSize({width:1440,height:700})
 await open(page,generate(8,6))
 const target=card(page).locator('tbody tr').nth(5)
 await target.locator('.row-pick').click()
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue('epic005')
 await expect.poll(()=>page.evaluate(()=>{const r=document.querySelector('[data-panel="epic"]')!.getBoundingClientRect();return r.top>=-5&&r.top<400})).toBe(true)
 await expect(detail(page,'epic')).toBeFocused()
 await page.evaluate(()=>window.scrollTo(0,0))
 // Keyboard only: tab to a row's button, Enter.
 await card(page).locator('tbody tr').nth(2).locator('.row-pick').focus()
 await page.keyboard.press('Enter')
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue('epic002')
 await expect(card(page).locator('tbody tr').nth(2)).toHaveAttribute('aria-current','true')
 // Tabs move with arrow keys.
 await tab(page,'epic').focus()
 await page.keyboard.press('ArrowRight')
 await expect(tab(page,'リリース')).toBeFocused()
 await expect(tab(page,'リリース')).toHaveAttribute('aria-selected','true')
 await page.keyboard.press('ArrowRight')
 await expect(tab(page,'epic group')).toBeFocused()
 await page.keyboard.press('ArrowRight')
 await expect(tab(page,'epic')).toHaveAttribute('aria-selected','true')
})

test('empty and unconfigured states say what to do next',async({page})=>{
 const response=generate(3,3,'','')
 await open(page,response)
 await expect(card(page)).toContainText('設定でepicフィールドを選ぶと、全epicの進捗をここに一覧します。')
 await tab(page,'リリース').click()
 await expect(card(page)).toContainText('設定でマイルストーンのrepoを選ぶと')
 await tab(page,'epic group').click()
 await expect(card(page)).toContainText('設定でepicフィールドを選ぶと')
 await expect(card(page).getByRole('button',{name:'設定を開く'})).toBeVisible()
 await page.screenshot({path:join(evidence,'progress-list-unconfigured.png'),fullPage:true})
 await card(page).getByRole('button',{name:'設定を開く'}).click()
 await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
})
test('no groups yet: epic group tab asks to create one',async({page})=>{
 await open(page,generate(3,3,'epic','https://github.com/o/api',0))
 await tab(page,'epic group').click()
 await expect(card(page)).toContainText('設定でepic groupを作成すると')
})

test('the explanation lives in the info button; always-visible text is state only',async({page})=>{
 await open(page,generate(4,4))
 await expect(card(page).getByText('直近28日の完了ペース',{exact:false})).toHaveCount(0)
 await card(page).getByRole('button',{name:'進捗一覧の説明'}).click()
 await expect(page.getByRole('tooltip')).toContainText('下の詳細カードと同じ計算')
 await expect(page.getByRole('tooltip')).toContainText('現在のスコープのissueの作成日から再構成')
 await expect(page.getByRole('tooltip')).toContainText('現在のIterationまで')
 await page.keyboard.press('Escape')
})

// Every ⓘ, at three widths, dashboard and settings: the opened popover stays inside the viewport,
// and no visible element sticks out past the left edge.
const leftOverflow=(page:Page)=>page.evaluate(()=>{
 const out:string[]=[]
 for(const el of document.querySelectorAll<HTMLElement>('.gpi *')){
  if(el.closest('[inert]')||el.closest('.recharts-wrapper'))continue
  const r=el.getBoundingClientRect(),s=getComputedStyle(el)
  if(r.width&&s.visibility!=='hidden'&&r.left<-0.5&&!el.closest('.sr-only'))out.push(`${el.tagName}.${String(el.className).slice(0,40)} left=${Math.round(r.left)}`)
 }
 return out.slice(0,10)
})
for(const width of [360,768,1280]){
 test(`info popovers stay inside the viewport at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await open(page,generate(6,4))
  const check=async(tag:string)=>{
   const buttons=page.locator('.gpi .info-btn'),count=await buttons.count()
   expect(count).toBeGreaterThan(3)
   for(let n=0;n<count;n++){
    const b=buttons.nth(n)
    if(!await b.isVisible())continue
    await b.scrollIntoViewIfNeeded()
    await b.click()
    const pop=page.getByRole('tooltip')
    await expect(pop).toBeVisible()
    const r=await pop.evaluate(e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,vw:document.documentElement.clientWidth}})
    expect(r.left,`${tag} #${n} left`).toBeGreaterThanOrEqual(0)
    expect(r.right,`${tag} #${n} right`).toBeLessThanOrEqual(r.vw)
    if(n===0)await page.screenshot({path:join(evidence,`info-popover-${tag}-${width}.png`)})
    await page.keyboard.press('Escape')
   }
  }
  expect(await leftOverflow(page)).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await check('dashboard')
  await page.getByRole('button',{name:'設定',exact:true}).click()
  await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
  expect(await leftOverflow(page)).toEqual([])
  await check('settings')
 })
}
test('an info button at the very left edge opens its popover inside the viewport',async({page})=>{
 await page.setViewportSize({width:360,height:800})
 await open(page,generate(4,4))
 const b=page.locator('.gpi .info-btn').first()
 await b.evaluate(e=>{const w=e.closest('.info') as HTMLElement;w.style.position='fixed';w.style.left='0px';w.style.top='120px'})
 await b.click()
 const r=await page.getByRole('tooltip').evaluate(e=>{const x=e.getBoundingClientRect();return {left:x.left,right:x.right,width:x.width}})
 expect(r.left).toBeGreaterThanOrEqual(0);expect(r.right).toBeLessThanOrEqual(360)
 await b.evaluate(e=>{(e.closest('.info') as HTMLElement).style.left='auto';(e.closest('.info') as HTMLElement).style.right='0px'})
 await page.keyboard.press('Escape');await b.click()
 const q=await page.getByRole('tooltip').evaluate(e=>{const x=e.getBoundingClientRect();return {left:x.left,right:x.right}})
 expect(q.left).toBeGreaterThanOrEqual(0);expect(q.right).toBeLessThanOrEqual(360)
})

const hostLike:Record<string,string>={
 transform:'transform:translate(-70px,25px)',
 scale:'transform:scale(.8);transform-origin:0 0',
 'overflow hidden':'overflow:hidden;height:600px;position:relative',
 'overflow auto':'overflow:auto;height:500px;position:relative',
 'filter+contain':'filter:drop-shadow(0 0 1px #000);contain:layout paint',
 'all of them':'transform:translate(-30px,15px) scale(.9);transform-origin:0 0;overflow:auto;height:560px;filter:blur(0);contain:paint',
}
for(const width of [360,768,1280])for(const [name,css] of Object.entries(hostLike)){
 test(`popover stays on screen next to the button under host-like ancestor (${name}) at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:800})
  await open(page,generate(4,4))
  await page.locator('#root').evaluate((e,c)=>{const w=document.createElement('div');w.setAttribute('style',c);e.parentElement!.insertBefore(w,e);w.appendChild(e)},css)
  const buttons=page.locator('.gpi .info-btn'),count=await buttons.count()
  const picks=[0,Math.floor(count/2),count-1]
  for(const n of picks){
   const b=buttons.nth(n)
   if(!await b.isVisible())continue
   await b.scrollIntoViewIfNeeded()
   await b.click()
   const pop=page.getByRole('tooltip');await expect(pop).toBeVisible()
   const box=await pop.evaluate(e=>{const x=e.getBoundingClientRect();return {l:x.left,r:x.right,t:x.top,b:x.bottom,vw:document.documentElement.clientWidth,vh:innerHeight,inBody:e.closest('.gpi-portal')?.parentElement===document.body}})
   const bb=(await b.boundingBox())!
   const ctx=`${name} #${n}`
   expect(box.inBody,ctx).toBe(true)
   expect(box.l,ctx).toBeGreaterThanOrEqual(0);expect(box.r,ctx).toBeLessThanOrEqual(box.vw)
   expect(box.t,ctx).toBeGreaterThanOrEqual(0);expect(box.b,ctx).toBeLessThanOrEqual(box.vh)
   // vertically adjacent to the button (below, or above when there is no room)
   const gap=box.t>=bb.y?box.t-(bb.y+bb.height):bb.y-box.b
   expect(gap,ctx).toBeLessThanOrEqual(12)
   expect(box.l<=bb.x+bb.width&&box.r>=bb.x,ctx).toBe(true)
   await page.keyboard.press('Escape')
  }
 })
}

// Zoom/scale on <html> or <body> itself (host UI scale): a portal under <body> cannot escape these.
const rootLike:Record<string,[string,string]>={
 'html zoom 1.25':['html','zoom:1.25'],
 'html zoom .8':['html','zoom:.8'],
 'body zoom 1.5':['body','zoom:1.5'],
 'body scale .8':['body','transform:scale(.8);transform-origin:0 0'],
}
for(const width of [360,1280])for(const [name,[sel,css]] of Object.entries(rootLike)){
 test(`popover stays on screen next to the button with ${name} at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:800})
  await open(page,generate(4,4))
  await page.evaluate(([s,c])=>{(s==='html'?document.documentElement:document.body).setAttribute('style',c)},[sel,css])
  const buttons=page.locator('.gpi .info-btn'),count=await buttons.count()
  for(const n of [0,Math.floor(count/2),count-1]){
   const b=buttons.nth(n)
   if(!await b.isVisible())continue
   await b.scrollIntoViewIfNeeded();await b.click()
   const pop=page.getByRole('tooltip');await expect(pop).toBeVisible()
   const box=await pop.evaluate(e=>{const x=e.getBoundingClientRect();return {l:x.left,r:x.right,t:x.top,b:x.bottom,vw:innerWidth,vh:innerHeight}})
   const bb=(await b.boundingBox())!,ctx=`${name} #${n} ${JSON.stringify(box)} btn ${JSON.stringify(bb)}`
   expect(box.l,ctx).toBeGreaterThanOrEqual(-1);expect(box.r,ctx).toBeLessThanOrEqual(box.vw+1)
   expect(box.t,ctx).toBeGreaterThanOrEqual(-1);expect(box.b,ctx).toBeLessThanOrEqual(box.vh+1)
   const gap=box.t>=bb.y?box.t-(bb.y+bb.height):bb.y-box.b
   expect(gap,ctx).toBeLessThanOrEqual(14)
   expect(box.l<=bb.x+bb.width+1&&box.r>=bb.x-1,ctx).toBe(true)
   await page.keyboard.press('Escape')
  }
 })
}

// The app inside a narrow iframe of a wide page (host side panel).
test('popover stays on screen inside a narrow iframe',async({page})=>{
 await page.setViewportSize({width:1280,height:800})
 await open(page,generate(4,4))
 await page.evaluate(()=>{document.body.innerHTML='<iframe id="f" src="/e2e/artifact.html" style="position:absolute;left:300px;top:0;width:360px;height:760px;border:1px solid red"></iframe>'})
 const f=page.frameLocator('#f')
 await expect(f.getByRole('heading',{name:'Projects Insight',exact:true})).toBeVisible()
 const buttons=f.locator('.gpi .info-btn'),count=await buttons.count()
 for(const n of [0,Math.floor(count/2),count-1]){
  const b=buttons.nth(n);await b.scrollIntoViewIfNeeded();await b.click()
  const box=await f.getByRole('tooltip').evaluate(e=>{const x=e.getBoundingClientRect();return {l:x.left,r:x.right,vw:innerWidth}})
  expect(box.l,`#${n} ${JSON.stringify(box)}`).toBeGreaterThanOrEqual(0);expect(box.r,`#${n}`).toBeLessThanOrEqual(box.vw)
  await page.keyboard.press('Escape')
 }
})

test('150+ epics render and respond quickly',async({page})=>{
 const response=generate(150,30)
 expect(response.progress.epic.rows).toHaveLength(150)
 const started=Date.now()
 await open(page,response)
 await expect(card(page).locator('tbody tr')).toHaveCount(150)
 const render=Date.now()-started
 await card(page).getByRole('columnheader',{name:/^状態/}).getByRole('button').click()
 await card(page).locator('tbody tr').nth(149).locator('.row-pick').click()
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue('epic149')
 console.log(`150 epics: first render of the list ${render}ms, response ${JSON.stringify(response).length} bytes`)
 expect(render).toBeLessThan(5000)
})

test('demo fixture: screenshots of the list',async({page})=>{
 await page.goto('/')
 await production(page)
 await expect(card(page).locator('tbody tr').first()).toBeVisible()
 await card(page).scrollIntoViewIfNeeded()
 await card(page).screenshot({path:join(evidence,'progress-list-epic.png')})
 await tab(page,'リリース').click()
 await card(page).screenshot({path:join(evidence,'progress-list-release.png')})
 await tab(page,'epic group').click()
 await card(page).screenshot({path:join(evidence,'progress-list-group.png')})
 await page.setViewportSize({width:390,height:900})
 await card(page).screenshot({path:join(evidence,'progress-list-narrow.png')})
})
