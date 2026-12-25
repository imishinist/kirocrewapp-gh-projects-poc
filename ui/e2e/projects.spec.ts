import {test,expect} from '@playwright/test'
test('manifest entry builds, imports and renders inside the API provider',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/e2e/artifact.html')
 await expect(page.getByRole('heading',{name:'Projects分析',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 expect(errors).toEqual([])
})
test('logical dashboard renders library charts and honest unknowns',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('/')
 await expect(page.getByRole('heading',{name:'バーンダウン',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'epicバーンダウン'})).toBeVisible()
 await expect(page.getByRole('heading',{name:'リリースバーンダウン'})).toBeVisible()
 await expect(page.getByRole('heading',{name:'ベロシティ',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'累積フロー図'})).toBeVisible()
 await expect(page.locator('.recharts-wrapper')).toHaveCount(3)
 await expect(page.getByText('Statusの観測データがありません。')).toBeVisible()
 await expect(page.getByRole('cell',{name:'不明',exact:true}).first()).toBeVisible()
 await page.screenshot({path:'../evidence/projects-dashboard.png'})
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await expect(page.getByRole('heading',{name:'project設定'})).toBeVisible()
 await expect(page.getByRole('button',{name:'設定を保存'})).toBeDisabled()
 await page.screenshot({path:'../evidence/projects-settings.png'})
 await page.setViewportSize({width:390,height:844})
 await expect(page.getByRole('button',{name:'projectを作成'})).toBeVisible()
 expect(errors).toEqual([])
})

test('settings catalog, projects and last epic survive a reload',async({page})=>{
 let saved:any[]=[]
 const demo=await (await page.request.get('/api/project-report?id=demo')).json()
 await page.route('**/api/projects',async route=>{
  if(route.request().method()==='POST'){const p=route.request().postDataJSON();p.id=p.id||'p'+(saved.length+1);saved=[...saved.filter(v=>v.id!==p.id),p];await route.fulfill({json:p})}
  else await route.fulfill({json:{projects:saved}})
 })
 await page.route('**/api/catalog?**',route=>route.fulfill({json:demo}))
 await page.route('**/api/project-report?**',async route=>{const id=new URL(route.request().url()).searchParams.get('id');const p=saved.find(v=>v.id===id);await route.fulfill({json:{...demo,epic:p?.epic||demo.epic}})})
 await page.goto('/e2e/interactive.html')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 await page.getByLabel('名称',{exact:true}).fill('開発')
 await page.getByLabel('GitHub Projects URL').fill('https://github.com/users/owner/projects/1\nhttps://github.com/orgs/team/projects/2')
 await page.getByRole('button',{name:'フィールドを読取'}).click()
 await page.getByRole('combobox',{name:'iterationフィールド',exact:true}).selectOption('ITERATION:Sprint')
 await page.getByRole('combobox',{name:'epicフィールド',exact:true}).selectOption('SINGLE_SELECT:チェックポイント')
 await page.getByRole('combobox',{name:'Statusフィールド',exact:true}).selectOption('SINGLE_SELECT:チェックポイント')
 await page.getByLabel('マイルストーンのrepo').selectOption('https://github.com/demo/api')
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('status')).toContainText('保存しました')
 expect(saved[0].sources).toHaveLength(2)
 await page.getByRole('button',{name:'ダッシュボード',exact:true}).click()
 const epic=demo.epics.at(-1)
 await page.getByRole('combobox',{name:'epic',exact:true}).selectOption(epic)
 await expect.poll(()=>saved[0].epic).toBe(epic)
 await page.reload()
 await expect(page.getByRole('combobox',{name:'プロジェクト',exact:true})).toHaveValue(saved[0].id)
 await expect(page.getByRole('combobox',{name:'epic',exact:true})).toHaveValue(epic)
})

test('all five library graphs render observed fixture data',async({page})=>{
 const packet=await (await page.request.get('/api/project-report?id=demo')).json()
 packet.releaseBurn=packet.epicBurn
 packet.milestones=[{id:'test-milestone',title:'Fixture release'}]
 packet.milestone='test-milestone'
 packet.flow=[{at:'2026-12-24T00:00:00Z',values:{Todo:3,Done:1}},{at:'2026-12-25T00:00:00Z',values:{Todo:2,Done:2}}]
 const config={id:'fixture',name:'試験データ',statusField:'SINGLE_SELECT:Status',iterationField:'ITERATION:Sprint'}
 await page.route('**/api/projects',route=>route.fulfill({json:{projects:[config]}}))
 await page.route('**/api/project-report?**',route=>route.fulfill({json:packet}))
 await page.goto('/')
 await expect(page.locator('.recharts-wrapper')).toHaveCount(5)
 await page.getByRole('heading',{name:'累積フロー図'}).scrollIntoViewIfNeeded()
 await page.screenshot({path:'../evidence/projects-flow-fixture.png'})
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
})
