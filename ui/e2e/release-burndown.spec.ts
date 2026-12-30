import {test,expect,Page} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from 'esbuild'

// Import production bytes unchanged, inside the existing isolated SDK fixture.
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
 expect(await page.evaluate(()=>typeof (globalThis as any).process)).toBe('undefined')
}

function section(page:Page,name:string){return page.locator('section').filter({has:page.getByRole('heading',{name,exact:true})})}

for(const numeric of ['points','']){
 test(`release and epic share production geometry and values: ${numeric||'count'}`,async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
  const data=JSON.parse(execFileSync('python3',['-c',`
import json,sys
from backend.projects import charts
d=json.load(open('fixtures/burndown-feedback.json'))
m=dict(id='release',title='Release',url='',dueOn=None)
for i in d['issues']: i['milestone']=m
d['fields'][0]['configuration']['iterations'].append(dict(id='future',title='Future',startDate='2027-01-04',duration=7))
s=dict(iterationField='sprint',iteration='i1',enum='epic',numeric=sys.argv[1],milestone='release',milestoneRepo='https://github.com/demo/api')
print(json.dumps(dict(data=d,**charts(d,s,[],'2026-12-28'))))
`,numeric],{cwd:'..',encoding:'utf8'}))
  await page.route('**/api/projects',route=>route.fulfill({json:{projects:[],fixture:true}}))
  await page.route('**/api/project-report?**',route=>route.fulfill({json:data}))
  await production(page)
  const epic=section(page,'epicバーンダウン'),release=section(page,'リリースバーンダウン')
  for(const [card,name] of [[epic,'epic'],[release,'リリース']] as const){
   await card.getByText(`${name}の数値（再構成）`,{exact:true}).click()
   const expected=numeric?[[3,4,-3,10,9],[2,5,-5,9,6],[0,2,-5,6,4]]:[[1,1,-1,3,3],[1,1,-2,3,3],[0,1,-2,3,2]]
   for(let n=0;n<3;n++){
    await expect(card.getByRole('row').filter({has:page.getByRole('rowheader',{name:`I${n+1}`,exact:true})}).getByRole('cell')).toHaveText([`${data.releaseBurn[n].start}〜${data.releaseBurn[n].through}`,...expected[n].map(String),'0'])
   }
   await expect(card.getByRole('rowheader',{name:'Future',exact:true})).toHaveCount(0) // iterations after the current one are not drawn
   await card.getByText(`${name}の数値（再構成）`,{exact:true}).click()
  }
  await expect(release.getByText('過去のmilestone割当・数値変更は不明です。',{exact:false})).toHaveCount(0) // an explanation: only inside the closed tooltip
  await release.getByRole('button',{name:'リリースバーンダウンの説明'}).click()
  await expect(page.getByRole('tooltip')).toContainText('過去のmilestone割当・数値変更は不明です。')
  await page.keyboard.press('Escape')
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:1000})
   await expect.poll(async()=>{
    const geometry=async(card:ReturnType<typeof section>)=>card.locator('.recharts-bar-rectangle path').evaluateAll(nodes=>nodes.map(n=>['fill','x','y','width','height'].map(k=>n.getAttribute(k))))
    const a=await geometry(epic),b=await geometry(release)
    return a.length===8&&JSON.stringify(a)===JSON.stringify(b)
   }).toBe(true)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  }
  if(numeric){
   await page.setViewportSize({width:1440,height:1000})
   await epic.scrollIntoViewIfNeeded()
   await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence','release-epic-production.png')})
  }
  expect(errors).toEqual([])
 })
}

test('40 issue demo shows additions and consumption in both releases, count and Number',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 const writes:string[]=[];page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())})
 await production(page)
 const release=section(page,'リリースバーンダウン')
 for(const numeric of ['', 'NUMBER:ストーリーポイント']){
  await page.getByRole('combobox',{name:'fixtureの集計'}).selectOption(numeric)
  for(const milestone of ['demo-m1','demo-m2']){
   await page.getByRole('combobox',{name:'マイルストーン',exact:true}).selectOption(milestone)
   const expected=numeric?(milestone==='demo-m1'?[[31,23,-31,28],[31,31,-62,28],[11,31,-73,8],[0,8,-73,0],[0,0,-73,0]]:[[0,0,0,0],[0,0,0,0],[20,0,-20,20],[31,18,-51,33],[11,23,-62,21]]):(milestone==='demo-m1'?[[8,7,-8,7],[8,8,-16,7],[2,8,-18,1],[0,1,-18,0],[0,0,-18,0]]:[[0,0,0,0],[0,0,0,0],[6,0,-6,6],[8,6,-14,8],[2,5,-16,5]])
   await release.getByText('リリースの数値（再構成）',{exact:true}).click()
   for(let n=0;n<5;n++){
    const cells=release.locator('details tbody tr').nth(n).getByRole('cell')
    for(const [index,value] of [[1,expected[n][0]],[2,expected[n][1]],[3,expected[n][2]],[5,expected[n][3]]]) await expect(cells.nth(index)).toHaveText(String(value))
   }
   await expect(release.locator('details tbody tr')).toHaveCount(5)
   await release.getByText('リリースの数値（再構成）',{exact:true}).click()
   await expect(release.locator('.recharts-bar-rectangle path[fill="#0284c7"]')).not.toHaveCount(0)
   await expect(release.locator('.recharts-bar-rectangle path[fill="#6ee7b7"]')).not.toHaveCount(0)
  }
 }
 await section(page,'epicバーンダウン').scrollIntoViewIfNeeded()
 await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence','release-demo-production.png')})
 expect(await page.evaluate(()=>typeof (globalThis as any).process)).toBe('undefined')
 expect(writes).toEqual([])
 expect(errors).toEqual([])
})
