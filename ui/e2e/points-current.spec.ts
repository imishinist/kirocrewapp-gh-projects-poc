import {test,expect,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'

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

function response(numeric:string, allMissing=false){
 return JSON.parse(execFileSync('python3',['-c',`
import json,runpy,sys
m=runpy.run_path('tests/test_points_current.py')
d=m['packet']()
if sys.argv[2]=='true':
    for i in d['issues']: i['fields'].pop('points',None)
s=dict(m['SELECTION'],numeric=sys.argv[1])
print(json.dumps(dict(data=d,**m['charts'](d,s,[],m['NOW']))))
`,numeric,String(allMissing)],{cwd:'..',encoding:'utf8'}))
}

test('production points: known bars, report, progress and count round trip agree',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 const calls:string[]=[],packets:any[]=[]
 let allMissing=false
 let project={id:'points',name:'匿名検証',sources:[{owner:'example',kind:'user',number:1}],repos:[],iterationField:'sprint',iteration:'i1',enum:'epic',numeric:'points',epic:'A',epicGroups:[{name:'G',epics:['A']}],epicGroup:'G',milestone:'m',milestoneRepo:'https://github.com/example/a'}
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='POST'){project=route.request().postDataJSON();return route.fulfill({json:project})}
  return route.fulfill({json:{projects:[project]}})
 })
 await page.route('**/api/project-report?**',async route=>{
  const s=JSON.parse(new URL(route.request().url()).searchParams.get('selection')||'{}')
  const numeric=s.numeric??project.numeric;calls.push(numeric)
  const packet=response(numeric,allMissing);packets.push(packet)
  await route.fulfill({json:packet})
 })
 await production(page)
 await page.goto('/e2e/artifact.html')
 const unit=page.getByRole('combobox',{name:'集計単位',exact:true})
 await expect(unit).toHaveValue('points')
 const epic=page.locator('[data-panel=epic]'),release=page.locator('[data-panel=release]'),group=page.locator('[data-panel=group]')
 for(const panel of [epic,release,group]){
  await expect(panel.locator('.report-summary')).toContainText('残り 5 / 全体 8（Points）')
  await expect(panel).toContainText('数値未取得・未設定: 1件')
  await panel.locator('summary').click()
  const rows=panel.locator('details tbody tr')
  await expect(rows).toHaveCount(3)
  const expected=[['2026-12-01〜2026-12-07','3','5','-3','5','3','0'],['2026-12-08〜2026-12-14','0','-2','-3','3','5','1'],['2026-12-15〜2026-12-17','0','0','-3','5','5','1']]
  for(let n=0;n<3;n++)await expect(rows.nth(n).locator('td')).toHaveText(expected[n])
 }
 const progress=page.locator('[data-panel=progress]')
 await expect(progress).toContainText('既知分 3 / 8')
 await expect(progress).toContainText('数値不足 1件')
 await expect(progress.locator('progress')).toHaveCount(0)
 await expect(progress).not.toContainText('完了済み')
 // A reopen grows the second bar, while its addition baseline carries -3.
 const bars=await epic.locator('.recharts-bar-rectangle path').evaluateAll(nodes=>nodes.map(n=>({fill:n.getAttribute('fill'),h:Number(n.getAttribute('height')),w:Number(n.getAttribute('width'))})))
 const remain=bars.filter(b=>b.fill==='#93c5fd'),added=bars.filter(b=>b.fill==='#0284c7'),done=bars.filter(b=>b.fill==='#6ee7b7')
 expect(added).toHaveLength(1);expect(done).toHaveLength(1);expect(remain).toHaveLength(2)
 expect(added[0].h/done[0].h).toBeCloseTo(3/5)
 expect(remain[0].h/done[0].h).toBeCloseTo(1)
 expect(remain[0].w).toBeCloseTo(remain[1].w)
 for(const panel of [epic,release,group])await panel.locator('summary').click()
 await epic.scrollIntoViewIfNeeded()
 await page.screenshot({path:process.env.KIROCREW_SCRATCH?join(process.env.KIROCREW_SCRATCH,'points-known.png'):testInfo.outputPath('points-known.png')})
 await unit.selectOption('')
 await expect(epic.locator('.report-summary')).toContainText('残り 3 / 全体 4（issue件数）')
 await expect(release.locator('.report-summary')).toContainText('残り 2 / 全体 3（issue件数）')
 await expect(progress).not.toContainText('数値不足 1件')
 await unit.selectOption('points')
 await expect(epic.locator('.report-summary')).toContainText('残り 5 / 全体 8（Points）')
 expect(calls).toEqual(['points','','points'])
 expect(packets[2].epicBurn).toEqual(packets[0].epicBurn)
 expect(packets[2].epicReport).toEqual(packets[0].epicReport)
 allMissing=true
 await page.getByRole('button',{name:'再読取',exact:true}).click()
 await expect(progress).toContainText('既知分 0 / 0')
 await expect(progress).toContainText('数値不足 4件')
 await expect(progress).not.toContainText('対象なし')
 await expect(progress).not.toContainText('完了済み')
 await expect(epic).toContainText('数値未取得・未設定: 4件')
 await progress.scrollIntoViewIfNeeded()
 await page.screenshot({path:process.env.KIROCREW_SCRATCH?join(process.env.KIROCREW_SCRATCH,'points-all-missing.png'):testInfo.outputPath('points-all-missing.png')})
 expect(errors).toEqual([])
})
