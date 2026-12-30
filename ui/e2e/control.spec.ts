import {test,expect,Page} from '@playwright/test'

const shot=(name:string)=>(process.env.KIROCREW_SCRATCH||'/tmp')+'/'+name
async function open(page:Page){
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 await page.goto('/')
 await expect(page.getByTestId('control-chart')).toBeVisible()
 await expect(page.getByTestId('control-definition')).toBeVisible()
}
const urlOf=async(p:Page)=>{await p.waitForLoadState();return p.url()}
const card=(page:Page)=>page.getByTestId('control-chart')

test('card shows completed points, aging points, stagnation and what is measured',async({page})=>{
 await open(page)
 await expect(card(page).getByTestId('control-definition')).toContainText('「In progress」に最初に入った時刻 → 「Done」に最後に入った時刻')
 await expect(card(page).getByTestId('control-definition')).toContainText('完了 23件')
 await expect(card(page).locator('svg.cc circle.cc-done')).toHaveCount(23)
 await expect(card(page).locator('svg.cc path.cc-aging, svg.cc path.cc-stag')).toHaveCount(6)
 await expect(card(page).locator('svg.cc path.cc-stag')).toHaveCount(2)
 await expect(card(page).getByTestId('control-stagnant-count')).toHaveText('2')
 await expect(card(page).locator('svg.cc .cc-mean')).toHaveCount(1)
 await expect(card(page).locator('svg.cc .cc-band')).toHaveCount(1)
 await expect(card(page).locator('svg.cc polyline.cc-avg')).toHaveCount(1)
 // stagnation is not colour only: a triangle with a label, and the list says so
 await expect(card(page).locator('text.cc-stag-label')).toHaveCount(2)
 await expect(card(page).locator('tr[data-stagnant]')).toHaveCount(2)
 await expect(card(page).locator('tr[data-stagnant]').first()).toContainText('▲ 停滞')
 // nothing is guessed: skipped / history-less issues are listed as excluded
 await expect(card(page).getByTestId('control-excluded')).toContainText('開始Statusを経由していない完了 3件')
 await expect(card(page).getByTestId('control-excluded')).toContainText('終了Statusに入った記録が無い 1件')
 await expect(card(page).getByTestId('control-excluded')).toContainText('開始時刻が不明な進行中 1件')
 await page.screenshot({path:shot('control-fixture.png'),fullPage:true})
})

test('hover and focus show the issue; click and Enter open it',async({page,context})=>{
 await context.route('https://github.com/**',r=>r.fulfill({body:'ok'}))
 await open(page)
 const point=card(page).locator('g.cc-pt').first()
 await point.hover()
 await expect(card(page).getByRole('tooltip')).toContainText('サイクルタイム')
 await page.mouse.move(0,0)
 await expect(card(page).getByRole('tooltip')).toHaveCount(0)
 await point.focus()
 await expect(card(page).getByRole('tooltip')).toContainText('#')
 const [popup]=await Promise.all([page.waitForEvent('popup'),page.keyboard.press('Enter')])
 expect(await urlOf(popup)).toMatch(/^https:\/\/github\.com\/demo\/api\/issues\/\d+$/)
 const [popup2]=await Promise.all([page.waitForEvent('popup'),point.click()])
 expect(await urlOf(popup2)).toMatch(/issues\/\d+$/)
})

test('start/end Status, period and scope change the measurement',async({page})=>{
 await open(page)
 await card(page).locator('select[aria-label="開始"]').selectOption('__created__')
 await expect(card(page).getByTestId('control-definition')).toContainText('issue作成 →')
 await expect(card(page).getByTestId('control-definition')).toContainText('リードタイム')
 await expect(card(page).getByTestId('control-excluded')).not.toContainText('開始Statusを経由していない')
 await card(page).locator('select[aria-label="開始"]').selectOption('In progress')
 await card(page).locator('select[aria-label="期間"]').selectOption('30')
 await expect(card(page).getByTestId('control-definition')).toContainText('完了 7件')
 await card(page).locator('select[aria-label="期間"]').selectOption('all')
 await card(page).locator('select[aria-label="絞り込み"]').selectOption('epic:認証')
 await expect(card(page).locator('svg.cc circle.cc-done')).toHaveCount(13)
 await card(page).locator('select[aria-label="絞り込み"]').selectOption('')
 // too few completions: no mean, no band, no stagnation, and the reason is shown
 await card(page).locator('select[aria-label="期間"]').selectOption('30')
 await card(page).locator('select[aria-label="絞り込み"]').selectOption('epic:認証')
 await expect(card(page).getByTestId('control-reason')).toContainText('5件以上必要')
 await expect(card(page).locator('svg.cc .cc-mean')).toHaveCount(0)
 await expect(card(page).locator('svg.cc path.cc-stag')).toHaveCount(0)
})

test('info explains the calculation; stale cache is shown while syncing',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 const fixture=await (await page.request.get('/api/control?id=demo')).json()
 let calls=0
 await page.route('**/api/control?**',async route=>{
  calls++
  if(calls===1)return route.fulfill({json:{...fixture,stale:true,refreshing:true,warning:'最新データを同期中です。前回データを表示しています。'}})
  return route.fulfill({json:fixture})
 })
 await page.goto('/')
 await expect(page.getByTestId('control-stale')).toContainText('同期中')
 await expect(card(page).locator('svg.cc circle.cc-done')).toHaveCount(23)
 await expect(page.getByTestId('control-stale')).toHaveCount(0,{timeout:15000})
 await page.getByRole('button',{name:'コントロールチャートの説明'}).click()
 await expect(page.getByRole('tooltip')).toContainText('平均＋1標準偏差')
 await page.keyboard.press('Escape')
 await card(page).getByText('計算方法').click()
 await expect(card(page).locator('details').first()).toContainText('ProjectV2ItemStatusChangedEvent')
})

test('no Status history: the card says why instead of drawing',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 const fixture=await (await page.request.get('/api/control?id=demo')).json()
 await page.route('**/api/control?**',r=>r.fulfill({json:{...fixture,data:{...fixture.data,issues:fixture.data.issues.map((i:any)=>({...i,events:[]}))}}}))
 await page.goto('/')
 await expect(page.getByTestId('control-empty')).toContainText('Status変更の履歴')
})
