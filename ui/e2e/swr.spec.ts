import {test,expect} from '@playwright/test'

const project={id:'A',name:'Project A',sources:[],repos:[],iterationField:'ITERATION:Sprint',numeric:'',enum:'SINGLE_SELECT:チェックポイント',statusField:'SINGLE_SELECT:Status',epic:'バリデーション'}

test('cached cards stay on screen while the data refreshes, then are replaced',async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 let release:()=>void=()=>{},calls=0,held=false
 // release() before the route handler is parked would be a no-op and leave the request hanging (the old flake): wait for it.
 const go=async()=>{await expect.poll(()=>held).toBe(true);held=false;release()}
 await page.route('**/api/projects',r=>r.fulfill({json:{projects:[project]}}))
 await page.route('**/api/project-report?**',async route=>{
  calls++
  await new Promise<void>(resolve=>{release=resolve;held=true})
  // The second read answers with a different total so the replacement is observable.
  await route.fulfill({json:{...demo,syncedAt:calls>1?1798167600:1790000000,scopes:{...demo.scopes,project:calls>1?99:demo.scopes.project}}})
 })
 await page.goto('/')
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toHaveCount(0)
 await expect(page.getByText('読取中…').first()).toBeVisible() // no cache yet: only the first load shows a placeholder
 await go()
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 await expect(page.getByTestId('stale-note')).toHaveCount(0)
 await page.reload()
 // Held request: the cards from the previous visit must already be drawn, marked as old data.
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 await expect(page.locator('.recharts-wrapper').first()).toBeVisible()
 await expect(page.getByTestId('stale-note')).toContainText('前回取得したデータ')
 await expect(page.locator('[data-panel=velocity] .scope')).toContainText(`${demo.scopes.project}件`)
 await page.screenshot({path:(process.env.KIROCREW_SCRATCH||'/tmp')+'/swr-cached-while-loading.png'})
 await go()
 await expect(page.getByTestId('stale-note')).toHaveCount(0)
 await expect(page.locator('[data-panel=velocity] .scope')).toContainText('99件')
 await expect(page.getByText('最終同期:')).toBeVisible()
})

test('a stale response with refreshing=true is drawn at once and replaced when the backend finishes',async({page})=>{
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 const seen:string[]=[]
 await page.route('**/api/projects',r=>r.fulfill({json:{projects:[project]}}))
 await page.route('**/api/project-report?**',async route=>{
  const fresh=seen.length>0
  seen.push(route.request().url())
  await route.fulfill({json:fresh?{...demo,syncedAt:1798167600,scopes:{...demo.scopes,project:77}}:{...demo,stale:true,refreshing:true,syncedAt:1790000000,warning:'最新データを同期中です。前回データを表示しています。'}})
 })
 await page.goto('/')
 await expect(page.locator('[data-panel=velocity] .scope')).toContainText('77件',{timeout:15000})
 expect(seen.length).toBe(2)
 expect(seen[1]).not.toContain('refresh=1')
 await expect(page.getByTestId('stale-note')).toHaveCount(0)
})
