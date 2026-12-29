import {test,expect,Page} from '@playwright/test'
import {join} from 'node:path'

// Explanations live in an "i" popover; status, warnings and results stay on screen.
const evidence=join(process.cwd(),'..','evidence')
const VELOCITY='開始日17:00前は「確定前」'
const velocity=(page:Page)=>page.locator('[data-panel=velocity]')
const velocityInfo=(page:Page)=>velocity(page).getByRole('button',{name:'ベロシティの説明'})
const project={id:'A',name:'Project A',sources:[{owner:'o',kind:'user',number:1}],repos:[],iterationField:'ITERATION:Sprint',numeric:'',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',epicGroups:[{name:'登録まわり',epics:['バリデーション','新規登録']}]}

async function dashboard(page:Page){
 await page.goto('/')
 await expect(velocity(page).getByRole('heading',{name:'ベロシティ'})).toBeVisible()
}

test('explanations are hidden until the info button is used; status stays visible',async({page})=>{
 await dashboard(page)
 await expect(page.getByRole('tooltip')).toHaveCount(0)
 await expect(page.getByText(VELOCITY)).toHaveCount(0)
 await expect(page.getByText('追加は作成日と現在の')).toHaveCount(0)
 await expect(page.getByText('全パネルに適用')).toHaveCount(0)
 // The per-Iteration state ("復元不可" etc.) and the scope line are results, not explanations.
 await expect(velocity(page).locator('.scope')).toContainText('単位:')
 await expect(velocity(page).locator('tbody')).toContainText(/確定前|復元不可|\d/)
 await page.screenshot({path:join(evidence,'info-velocity-closed.png'),fullPage:true})
})

test('report and burndown titles carry their own explanations',async({page})=>{
 await dashboard(page)
 for(const [panel,name,text] of [['epic','epicレポートの説明','単純外挿'],['release','リリースレポートの説明','単純外挿'],['epic','epicバーンダウンの説明','作成日と現在のepic'],['release','リリースバーンダウンの説明','milestone所属']]){
  const section=page.locator(`[data-panel=${panel}]`)
  await section.scrollIntoViewIfNeeded()
  if(panel==='epic'&&name==='epicレポートの説明'||panel==='release'&&name==='リリースレポートの説明'){
   await expect(section.getByText('全体は、現在このスコープにある')).toHaveCount(0)
   await page.screenshot({path:join(evidence,`info-${panel}-report-closed.png`)})
  }
  await section.getByRole('button',{name}).click()
  await expect(page.getByRole('tooltip')).toContainText(text)
  if(name.includes('レポート'))await page.screenshot({path:join(evidence,`info-${panel}-report-open.png`)})
  await page.keyboard.press('Escape')
 }
})

test('mouse: hover opens, pointer can move onto the popover, leaving closes, click pins, outside click closes',async({page})=>{
 await dashboard(page)
 const button=velocityInfo(page)
 await button.hover()
 const tip=page.getByRole('tooltip')
 await expect(tip).toContainText(VELOCITY)
 await expect(button).toHaveAttribute('aria-expanded','true')
 await expect(button).toHaveAttribute('aria-describedby',(await tip.getAttribute('id'))!)
 await page.screenshot({path:join(evidence,'info-velocity-open.png'),fullPage:true})
 // Move the pointer across the gap onto the popover: it must stay.
 const box=(await tip.boundingBox())!
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:8})
 await page.waitForTimeout(500)
 await expect(tip).toBeVisible()
 await page.mouse.move(5,5)
 await expect(tip).toBeHidden()
 await expect(button).toHaveAttribute('aria-expanded','false')
 // Click pins it even after the pointer leaves.
 await button.click()
 await page.mouse.move(5,5)
 await page.waitForTimeout(500)
 await expect(tip).toBeVisible()
 await page.mouse.click(5,5)
 await expect(tip).toBeHidden()
 // A second click on the open button closes it.
 await button.click();await expect(tip).toBeVisible()
 await button.click();await expect(tip).toBeHidden()
})

test('keyboard: Enter/Space toggle, Esc closes and keeps focus, only one popover is open',async({page})=>{
 await dashboard(page)
 const button=velocityInfo(page),tip=page.getByRole('tooltip')
 await button.focus()
 await expect(tip).toHaveCount(0)
 await page.keyboard.press('Enter')
 await expect(tip).toContainText(VELOCITY)
 await expect(button).toHaveAttribute('aria-expanded','true')
 await page.keyboard.press('Space')
 await expect(tip).toHaveCount(0)
 await page.keyboard.press('Space')
 await expect(tip).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(tip).toHaveCount(0)
 await expect(button).toBeFocused()
 await expect(button).toHaveAttribute('aria-expanded','false')
 // Opening another one by pointer closes the first (outside pointerdown).
 await page.keyboard.press('Enter')
 const other=page.locator('[data-panel=burn]').getByRole('button',{name:'バーンダウンの説明'})
 await other.click()
 await expect(tip).toHaveCount(1)
 await expect(tip).toContainText('ガイドライン')
})

for(const width of [1440,390])test(`popover stays inside the viewport at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:800})
 await dashboard(page)
 for(const name of ['ベロシティの説明','epicバーンダウンの説明','集計単位の説明']){
  const button=page.getByRole('button',{name}).first()
  await button.scrollIntoViewIfNeeded()
  await button.click()
  const box=(await page.getByRole('tooltip').boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x+box.width).toBeLessThanOrEqual(width)
  expect(box.y+box.height).toBeLessThanOrEqual(800)
  await page.keyboard.press('Escape')
 }
})

test.describe('touch',()=>{
 test.use({hasTouch:true})
 test('tap opens, tap outside closes',async({page})=>{
  await dashboard(page)
  await velocityInfo(page).tap()
  await expect(page.getByRole('tooltip')).toContainText(VELOCITY)
  await page.touchscreen.tap(5,5)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
 })
})

test('settings: explanations are in popovers and the form does not get taller',async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 await page.route('**/api/projects',r=>r.fulfill({json:{projects:[project]}}))
 await page.route('**/api/project-report?**',r=>r.fulfill({json:{...demo,epics:['バリデーション','新規登録'],epicGroups:['登録まわり']}}))
 await page.goto('/')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
 for(const text of ['同じ名前・種類のフィールドをまとめます','含むepicを選ぶと','ここで決めた順に'])await expect(page.getByText(text)).toHaveCount(0)
 const height=(await page.locator('.project-settings form').boundingBox())!.height
 console.log('settings form height',height)
 expect(height).toBeLessThan(1000) // same bound as settings-layout.spec; the removed paragraphs only lower it
 await page.screenshot({path:join(evidence,'info-settings-closed.png'),fullPage:true})
 await page.getByRole('button',{name:'epic groupの説明'}).click()
 await expect(page.getByRole('tooltip')).toContainText('重複なく合算')
 await page.screenshot({path:join(evidence,'info-settings-open.png'),fullPage:true})
 await page.keyboard.press('Escape')
 // The info button inside <summary> must not toggle the <details>.
 const details=page.locator('details.epic-order')
 const before=await details.evaluate(d=>(d as HTMLDetailsElement).open)
 await page.getByRole('button',{name:'epicの並び順の説明'}).click()
 await expect(page.getByRole('tooltip')).toContainText('ここで決めた順に')
 expect(await details.evaluate(d=>(d as HTMLDetailsElement).open)).toBe(before)
})
