import {test,expect,Page} from '@playwright/test'
import {join} from 'node:path'

const shots=process.env.KIROCREW_SCRATCH||'/tmp'
const label=process.env.SHOT_LABEL||'after'
const epics=['バリデーション','新規登録','更新','削除','検索','通知','権限','請求','レポート','設定']
const project={id:'A',name:'Project A',sources:[{owner:'o',kind:'user',number:1}],repos:[],iterationField:'ITERATION:Sprint',numeric:'',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',
 epicGroups:[{name:'登録まわり',epics:['バリデーション','新規登録','更新']},{name:'運用',epics:['通知','権限','請求','レポート']},{name:'その他',epics:['削除','検索','設定','消えたepic']}]}

test('settings page stays compact with several epic groups',async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 await page.route('**/api/projects',r=>r.fulfill({json:{projects:[project]}}))
 await page.route('**/api/project-report?**',r=>r.fulfill({json:{...demo,epics,epicGroups:project.epicGroups.map(g=>g.name)}}))
 await page.goto('/')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
 const form=await page.locator('.project-settings form').boundingBox()
 const group=await page.locator('.epic-groups').boundingBox()
 console.log(`${label}: form=${form!.height} epic-groups=${group!.height}`)
 await page.screenshot({path:join(shots,`settings-${label}.png`),fullPage:true})
 // Before this change: form 1506px, epic groups 958px for the same three groups.
 expect(form!.height).toBeLessThan(1000)
 expect(group!.height).toBeLessThan(250)
 // Opening one group is bounded too, and only one group is open at a time.
 const summary=(name:string)=>page.locator('.epic-group-edit summary',{hasText:name})
 await summary('運用').click()
 await expect(page.getByLabel('epic group 2のepic')).toBeVisible()
 await summary('その他').click()
 await expect(page.getByLabel('epic group 2のepic')).toBeHidden()
 const open=await page.locator('.project-settings form').boundingBox()
 console.log(`${label}: form with one group open=${open!.height}`)
 expect(open!.height).toBeLessThan(1150)
 await page.screenshot({path:join(shots,`settings-${label}-open.png`),fullPage:true})
})

async function orderFixture(page:Page,initial:any){
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 let saved=[initial];const posts:any[]=[]
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='GET')return route.fulfill({json:{projects:saved}})
  const value=route.request().postDataJSON();posts.push(value);saved=saved.map(p=>p.id===value.id?value:p)
  await route.fulfill({json:value})
 })
 await page.route('**/api/catalog?**',route=>route.fulfill({json:demo}))
 await page.route('**/api/project-report?**',async route=>{
  const q=new URL(route.request().url()).searchParams,config=saved.find(p=>p.id===q.get('id'))
  const response=await page.request.get('/api/project-report?'+new URLSearchParams({id:'demo',selection:JSON.stringify({...config,...JSON.parse(q.get('selection')||'{}')})}))
  await route.fulfill({json:await response.json()})
 })
 return {demo,posts,saved:()=>saved}
}
const base={id:'A',name:'A',sources:[{owner:'owner',kind:'user',number:1}],repos:[],iterationField:'ITERATION:Sprint',numeric:'',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',epicGroups:[]}
const dashboardEpics=(page:Page)=>page.getByRole('combobox',{name:'epic',exact:true}).locator('option').allTextContents()

test('epic order is set in settings, by keyboard too, and drives every epic picker',async({page})=>{
 const f=await orderFixture(page,{...base,epicOrder:['消えたepic']})
 await page.goto('/e2e/interactive.html')
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toBeVisible()
 const natural=await dashboardEpics(page)
 expect(natural.length).toBeGreaterThan(2)
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await page.getByText(/^epicの並び順/).click()
 const items=page.locator('.epic-order-list li')
 // The stale name is first in the saved order, flagged, and the real epics follow it unchanged.
 await expect(items.first()).toContainText('消えたepic')
 await expect(items.first()).toContainText('現在の選択肢にありません')
 await expect(items.nth(1)).toContainText(natural[0])
 // Keyboard only: focus a button, press Enter. Focus stays on the moved row's button.
 const last=natural.at(-1)!
 const up=page.getByRole('button',{name:`${last}を上へ`})
 await up.focus()
 for(let n=0;n<natural.length-1;n++)await page.keyboard.press('Enter')
 await expect(page.getByRole('button',{name:`${last}を上へ`})).toBeFocused()
 await page.getByRole('button',{name:'消えたepicを並びから削除'}).click()
 await expect(items.first()).toContainText(last)
 await expect(page.getByRole('button',{name:`${last}を上へ`})).toBeDisabled()
 await page.screenshot({path:join(shots,'epic-order-settings.png'),fullPage:true})
 // Group candidates follow the same order.
 await page.getByRole('button',{name:'epic groupを追加'}).click()
 await expect(page.locator('.chips button').first()).toHaveText(last)
 await page.getByLabel('epic group 1の名前').fill('G')
 await page.getByRole('button',{name:last,exact:true}).click()
 await expect(page.getByLabel('epic group 1のepic')).toHaveValue(last)
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByText('保存しました',{exact:true})).toBeVisible()
 expect(f.posts.at(-1).epicOrder).toEqual([last,...natural.slice(0,-1)])
 await page.getByRole('button',{name:'ダッシュボード',exact:true}).click()
 await expect.poll(()=>dashboardEpics(page)).toEqual([last,...natural.slice(0,-1)])
 await page.getByRole('combobox',{name:'epic',exact:true}).scrollIntoViewIfNeeded()
 await page.screenshot({path:join(shots,'epic-order-dashboard.png')})
})

test('a project saved without epicOrder keeps working and epics added later go last',async({page})=>{
 const f=await orderFixture(page,{...base})
 await page.goto('/')
 const natural=await (async()=>{await expect(page.getByRole('combobox',{name:'epic',exact:true})).toBeVisible();return dashboardEpics(page)})()
 expect(natural).toEqual([...natural].sort())
 f.saved()[0].epicOrder=[natural[1]]  // only one epic is ordered: it comes first, the others follow
 await page.reload()
 await expect.poll(()=>dashboardEpics(page)).toEqual([natural[1],natural[0],...natural.slice(2)])
})

test('no demo or Project13 entry is offered when nothing is saved',async({page})=>{
 await page.route('**/api/projects',r=>r.fulfill({json:{projects:[],fixture:false}}))
 await page.goto('/e2e/interactive.html')
 await expect(page.getByText('projectがありません')).toBeVisible()
 await expect(page.getByRole('combobox',{name:'プロジェクト',exact:true}).locator('option')).toHaveCount(0)
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByRole('button',{name:/Project13|実テスト|デモ/})).toHaveCount(0)
 await expect(page.getByLabel('GitHub Projects URL')).toHaveValue('')
})
