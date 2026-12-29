import {test,expect} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'

// Render the real Python aggregate, rather than duplicating its bar geometry in JS.
function packet(numeric:string,start='2026-12-07',duration=7){
 return JSON.parse(execFileSync('python3',['-c',`
import json,sys
from backend.projects import charts
d=json.load(open('fixtures/burndown-feedback.json'))
d['fields'][0]['configuration']['iterations'][0].update(startDate=sys.argv[2],duration=int(sys.argv[3]))
s=dict(iterationField='sprint',iteration='i1',enum='epic',numeric=sys.argv[1])
print(json.dumps(dict(data=d,**charts(d,s,[],'2026-12-28'))))
`,numeric,start,String(duration)],{cwd:'..',encoding:'utf8'}))
}

for(const numeric of ['points','']){
 test(`epic ${numeric||'count'} bars match aggregate and cumulative bases`,async({page})=>{
  const data=packet(numeric),errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/api/projects',route=>route.fulfill({json:{projects:[],fixture:true}}))
  await page.route('**/api/project-report?**',route=>route.fulfill({json:data}))
  await page.goto('/')
  const epic=page.locator('section').filter({has:page.getByRole('heading',{name:'epicバーンダウン',exact:true})})
  await epic.getByText('epicの数値（再構成）',{exact:true}).click()
  const expected=numeric?[[3,4,0,-3,10,9],[2,5,-3,-5,9,6],[0,2,-5,-5,6,4]]:[[1,1,0,-1,3,3],[1,1,-1,-2,3,3],[0,1,-2,-2,3,2]]
  for(let n=0;n<3;n++){
   const row=epic.getByRole('row').filter({has:page.getByRole('rowheader',{name:`I${n+1}`,exact:true})})
   await expect(row.getByRole('cell')).toHaveText([`${data.epicBurn[n].start}〜${data.epicBurn[n].through}`,...expected[n].filter((_v,k)=>k!==2).map(String)])
  }
  // All floating ranges must use the same X, and their pixel sizes must match units.
  const bars=await epic.locator('.recharts-bar-rectangle path').evaluateAll(nodes=>nodes.map(node=>({
   fill:node.getAttribute('fill'),x:Number(node.getAttribute('x')),y:Number(node.getAttribute('y')),
   width:Number(node.getAttribute('width')),height:Number(node.getAttribute('height'))
  })))
  const remaining=bars.filter(b=>b.fill==='#93c5fd'),added=bars.filter(b=>b.fill==='#0284c7'),completed=bars.filter(b=>b.fill==='#6ee7b7')
  expect(remaining).toHaveLength(3)
  expect(added).toHaveLength(2)
  expect(completed).toHaveLength(3)
  const unit=completed[0].height/expected[0][1]
  for(let n=0;n<3;n++){
   expect(remaining[n].x).toBeCloseTo(completed[n].x)
   expect(remaining[n].width).toBeCloseTo(completed[n].width)
   expect(completed[n].y+completed[n].height).toBeCloseTo(remaining[n].y)
   const height=remaining[n].height+(added[n]?.height||0)
   expect(height/unit).toBeCloseTo(expected[n][5])
   if(n<2){
    expect(added[n].x).toBeCloseTo(remaining[n].x)
    expect(remaining[n].y+remaining[n].height).toBeCloseTo(added[n].y)
   }
  }
  expect(added[1].y+added[1].height).toBeCloseTo(remaining[2].y+remaining[2].height)
  await page.getByText('日別の値',{exact:true}).click()
  const daily=page.locator('section').filter({has:page.getByRole('heading',{name:'バーンダウン',exact:true})})
  const ideals=await daily.locator('tbody tr').evaluateAll(rows=>rows.map(row=>row.lastElementChild?.textContent))
  expect(ideals).toHaveLength(7)
  expect(ideals.slice(4)).toEqual(['0','0','0'])
  // Show the rendered chart without the wide details table.
  await epic.getByText('epicの数値（再構成）',{exact:true}).click()
  await page.getByText('日別の値',{exact:true}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence',`burndown-feedback-${numeric||'count'}.png`)})
  await epic.getByText('epicの数値（再構成）',{exact:true}).click()
  await epic.scrollIntoViewIfNeeded()
  await page.screenshot({path:join(process.env.KIROCREW_SCRATCH||'../evidence',`epic-feedback-${numeric||'count'}.png`)})
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  expect(errors).toEqual([])
 })
}

test('weekend start, end and only-weekend ranges stay on the daily axis',async({page})=>{
 for(const [start,duration] of [['2026-12-11',5],['2026-12-12',4],['2026-12-10',4],['2026-12-12',2]] as const){
  const data=packet('points',start,duration)
  await page.route('**/api/projects',route=>route.fulfill({json:{projects:[],fixture:true}}))
  await page.route('**/api/project-report?**',route=>route.fulfill({json:data}))
  await page.goto('/')
  await page.getByText('日別の値',{exact:true}).click()
  const daily=page.locator('section').filter({has:page.getByRole('heading',{name:'バーンダウン',exact:true})})
  await expect(daily.locator('tbody tr')).toHaveCount(duration)
  for(const row of data.report.burn){
   await expect(daily.getByRole('row').filter({has:page.getByRole('rowheader',{name:row.date,exact:true})}).getByRole('cell').last()).toHaveText(String(row.ideal))
  }
  if(start==='2026-12-12'&&duration===2){
   expect(data.report.burn.map((p:any)=>p.ideal)).toEqual([13,13])
   const path=await daily.locator('.recharts-line-curve').last().getAttribute('d')
   const y=path!.match(/-?\d+(?:\.\d+)?/g)!.filter((_v,n)=>n%2===1)
   expect(new Set(y).size).toBe(1)
  }
  await page.unrouteAll({behavior:'wait'})
 }
})

test('epic ranges stay aligned with many iterations and at phone width',async({page})=>{
 const data=packet('points')
 data.epicBurn=Array.from({length:30},(_,n)=>({...data.epicBurn[n%3],title:`I${n}`}))
 await page.route('**/api/projects',route=>route.fulfill({json:{projects:[],fixture:true}}))
 await page.route('**/api/project-report?**',route=>route.fulfill({json:data}))
 await page.goto('/')
 const epic=page.locator('section').filter({has:page.getByRole('heading',{name:'epicバーンダウン',exact:true})})
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1000})
  await expect.poll(async()=>{
   const paths=await epic.locator('.recharts-bar-rectangle path').evaluateAll(nodes=>nodes.filter(n=>['#93c5fd','#6ee7b7'].includes(n.getAttribute('fill')||'')).map(n=>({fill:n.getAttribute('fill'),x:n.getAttribute('x')})))
   const blue=paths.filter(p=>p.fill==='#93c5fd'),green=paths.filter(p=>p.fill==='#6ee7b7')
   return blue.length===30&&green.length===30&&blue.every((p,n)=>p.x===green[n].x)
  }).toBe(true)
 }
})
