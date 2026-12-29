import {test,expect} from '@playwright/test'
test.beforeEach(async({page})=>{await page.addInitScript(()=>{history.replaceState(null,'','/?legacy=1&fixture=1')})})
test('demo reports and roadmap are usable',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/')
 await expect(page.getByText('fixture • 架空の履歴 / 2026-12-25基準',{exact:false})).toBeVisible()
 await page.getByRole('combobox',{name:'Iterationフィールド',exact:true}).selectOption('sprint')
 await page.getByRole('combobox',{name:'Iteration',exact:true}).selectOption('dec2')
 await page.getByRole('combobox',{name:'チェックポイント',exact:true}).selectOption('checkpoint')
 await expect(page.getByRole('img')).toBeVisible()
 await page.getByText('日別の値（残り / 理想）').click()
 await expect(page.getByRole('rowheader',{name:'2026-12-26',exact:true})).toBeVisible()
 await page.getByText('日別の値（残り / 理想）').click()
 await page.evaluate(()=>window.scrollTo(0,0))
 await page.screenshot({path:new URL('../../evidence/overview.png',import.meta.url).pathname})
 await page.getByRole('combobox',{name:'集計',exact:true}).selectOption('points')
 await expect(page.getByText('数値未取得・未設定:',{exact:false})).toBeVisible()
 await page.getByRole('button',{name:'ロードマップ',exact:true}).click()
 await expect(page.getByRole('heading',{name:'チェックポイントのロードマップ'})).toBeVisible()
 await expect(page.getByRole('button',{name:'目標を保存'})).toBeDisabled()
 await page.screenshot({path:new URL('../../evidence/roadmap.png',import.meta.url).pathname})
 await page.setViewportSize({width:390,height:844})
 await expect(page.getByRole('heading',{name:'チームの見通し'})).toBeVisible()
 await page.getByRole('button',{name:'履歴',exact:true}).click()
 await expect(page.getByText('実測はまだありません。',{exact:false})).toBeVisible()
 expect(errors).toEqual([])
})

test('a slow manual reload cannot overwrite a newer field selection',async({page})=>{
 await page.goto('/')
 const total=page.locator('article').filter({has:page.getByText('総量',{exact:true})}).locator('strong')
 await expect(total).toHaveText('18')
 let holdNext=true,holding=false,finished=false
 let release!:()=>void
 const gate=new Promise<void>(r=>{release=r})
 await page.route('**/api/report?**',async route=>{
   if(!holdNext){await route.continue();return}
   holdNext=false
   const response=await route.fetch()
   holding=true
   await gate
   await route.fulfill({response})
   finished=true
 })
 await page.getByRole('button',{name:'再読取',exact:true}).click()
 await expect.poll(()=>holding).toBe(true)
 await page.getByRole('combobox',{name:'集計',exact:true}).selectOption('points')
 const response=await page.request.get('/api/report?'+new URLSearchParams({selection:JSON.stringify({numeric:'points'})}))
 const expected=String((await response.json()).report.total)
 await expect(total).toHaveText(expected)
 release()
 await expect.poll(()=>finished).toBe(true)
 await expect(total).toHaveText(expected)
})

test('empty iteration keeps project panels and shows their scope',async({page})=>{
 await page.goto('/')
 await page.getByRole('combobox',{name:'Iterationフィールド',exact:true}).selectOption('sprint')
 await page.getByRole('combobox',{name:'Iteration',exact:true}).selectOption('empty')
 await page.getByRole('combobox',{name:'チェックポイント',exact:true}).selectOption('checkpoint')
 await expect(page.getByTestId('burn-scope')).toContainText('次回（issueなし）')
 await expect(page.locator('article').filter({has:page.getByText('総量',{exact:true})}).locator('strong')).toHaveText('0')
 await expect(page.locator('#scope-iteration')).toHaveText('バーンと上の4数値のみ')
 await expect(page.getByText('選択repoの全Iteration比較。Iteration選択では絞り込みません。')).toBeVisible()
 await expect(page.locator('section').filter({has:page.getByRole('heading',{name:'月別issue完了数'})})).toContainText('11')
 await expect(page.locator('section').filter({has:page.getByRole('heading',{name:'チェックポイント別進捗'})})).toContainText('3/6')
 await page.getByRole('button',{name:'ロードマップ',exact:true}).click()
 await expect(page.getByText('選択repo内のProject全体。Iterationで絞り込みません。縦線はrepoのmilestone期日です。')).toBeVisible()
 await expect(page.locator('.roadrow')).toHaveCount(3)
})

test('missing completion history is visible and never shown as a future day',async({page})=>{
 await page.route('**/api/report?**',async route=>{
   const response=await route.fetch(),packet=await response.json()
   packet.report.missingHistory=1
   packet.report.burn=packet.report.burn.map((p:any)=>({...p,remaining:null}))
   packet.report.velocity=packet.report.velocity.map((v:any)=>({...v,value:null}))
   await route.fulfill({response,json:packet})
 })
 await page.goto('/')
 await page.getByRole('combobox',{name:'Iterationフィールド',exact:true}).selectOption('sprint')
 await page.getByRole('combobox',{name:'Iteration',exact:true}).selectOption('dec2')
 await expect(page.getByRole('alert')).toContainText('完了履歴なし: 1件')
 await page.getByText('日別の値（残り / 理想）').click()
 await expect(page.getByRole('row').filter({has:page.getByRole('rowheader',{name:'2026-12-14',exact:true})})).toContainText('不明')
})
