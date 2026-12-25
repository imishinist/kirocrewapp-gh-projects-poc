import {test,expect} from '@playwright/test'
test('demo reports and roadmap are usable',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/')
 await expect(page.getByText('デモ • 架空の履歴 / 2026-12-25基準',{exact:false})).toBeVisible()
 await page.getByRole('combobox',{name:'Iterationフィールド',exact:true}).selectOption('sprint')
 await page.getByRole('combobox',{name:'Iteration',exact:true}).selectOption('dec2')
 await page.getByRole('combobox',{name:'チェックポイント',exact:true}).selectOption('checkpoint')
 await expect(page.getByRole('img')).toBeVisible()
 await page.getByText('日別の値（残り / 理想）').click()
 await expect(page.getByRole('cell',{name:'2026-12-26',exact:true})).toHaveCount(0)
 await page.getByText('日別の値（残り / 理想）').click()
 await page.evaluate(()=>window.scrollTo(0,0))
 await page.screenshot({path:new URL('../../evidence/overview.png',import.meta.url).pathname})
 await page.getByRole('combobox',{name:'集計',exact:true}).selectOption('points')
 await expect(page.getByText('数値未設定:',{exact:false})).toBeVisible()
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
