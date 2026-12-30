import {test,expect,Page} from '@playwright/test'

const shot=(name:string)=>(process.env.KIROCREW_SCRATCH||'/tmp')+'/'+name
async function open(page:Page){
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 await page.goto('/')
 await page.getByRole('button',{name:'ガント',exact:true}).click()
 await expect(page.getByTestId('gantt-summary')).toBeVisible()
}
const row=(page:Page,n:number)=>page.locator(`[role=treeitem][data-id="I_${n}"]`)

test('tab shows the sub issue tree, bars, dependencies, conflicts and today',async({page})=>{
 await open(page)
 await expect(page.getByRole('button',{name:'ガント',exact:true})).toHaveAttribute('aria-current','page')
 // hierarchy and depth
 await expect(page.locator('[role=treeitem]')).toHaveCount(14)
 await expect(row(page,5)).toHaveAttribute('aria-level','3')
 await expect(row(page,100)).toContainText('Project外')
 await expect(row(page,100)).toHaveAttribute('aria-level','2')
 // rows without both dates have no bar and say why
 for(const [n,text] of [[7,'開始日のみ'],[8,'日付なし'],[9,'終了日が開始日より前'],[11,'終了日のみ']] as const){
  await expect(row(page,n).locator('.g-bar')).toHaveCount(0)
  await expect(row(page,n)).toContainText(text)
 }
 await expect(row(page,2).locator('.g-bar')).toHaveCount(1)
 await expect(row(page,1).locator('.g-sum')).toHaveCount(1) // parent: black summary bar over the children's range
 await expect(row(page,100).locator('.g-bar')).toHaveCount(0)
 // dependencies: arrows only between dated rows; conflict is red and listed
 await expect(page.locator('path.g-dep.ok')).toHaveCount(2)       // 2->3, 4->12
 await expect(page.locator('path.g-dep.conflict')).toHaveCount(1) // 3->4
 await expect(page.getByTestId('gantt-summary')).toContainText('矛盾 1件')
 await expect(page.locator('.gantt-conflicts')).toContainText('#4')
 await expect(row(page,4).locator('.g-chip.warn')).toBeVisible()
 await expect(row(page,6).locator('.g-p')).not.toBeEmpty() // blockers listed by name in the 先行タスク column
 await expect(page.locator('svg.g-deps line.g-today')).toHaveCount(1) // a vertical line has no width, so toBeVisible does not apply
 await expect(page.getByTestId('gantt-summary')).toContainText('Project外の親 2件')
 // links
 await expect(row(page,2).getByRole('link')).toHaveAttribute('href','https://github.com/demo/api/issues/2')
 await page.screenshot({path:shot('gantt-fixture.png'),fullPage:true})
})

test('fold and unfold, with the keyboard',async({page})=>{
 await open(page)
 await row(page,1).focus()
 await page.keyboard.press('ArrowLeft')
 await expect(row(page,1)).toHaveAttribute('aria-expanded','false')
 await expect(page.locator('[role=treeitem]')).toHaveCount(9)
 await page.keyboard.press('ArrowRight')
 await expect(page.locator('[role=treeitem]')).toHaveCount(14)
 await page.keyboard.press('ArrowRight') // on an open node: first child
 await expect(row(page,2)).toBeFocused()
 await page.keyboard.press('ArrowDown')
 await expect(row(page,3)).toBeFocused()
 await page.keyboard.press('ArrowLeft') // leaf-or-closed: ArrowLeft on open parent folds it
 await expect(row(page,3)).toHaveAttribute('aria-expanded','false')
 await page.keyboard.press('ArrowLeft') // already closed: go to the parent
 await expect(row(page,1)).toBeFocused()
 await page.getByRole('button',{name:'すべて折り畳み'}).click()
 await expect(page.locator('[role=treeitem]')).toHaveCount(6)
 await page.getByRole('button',{name:'すべて展開'}).click()
 await expect(page.locator('[role=treeitem]')).toHaveCount(14)
})

test('choosing the Iteration as the period source replaces the bars; the choice is remembered',async({page})=>{
 await open(page)
 await expect(row(page,10).locator('.g-bar')).toHaveCount(0)
 await page.getByLabel('開始日',{exact:true}).selectOption('iter:ITERATION:Sprint')
 await page.getByLabel('終了日',{exact:true}).selectOption('iter:ITERATION:Sprint')
 await expect(row(page,10).locator('.g-bar.tentative')).toHaveCount(1) // Iteration frame: hatched
 await expect(row(page,2).locator('.g-bar')).toHaveCount(0) // dated by fields only: no Iteration, no bar
 await page.reload()
 await page.getByRole('button',{name:'ガント',exact:true}).click()
 await expect(page.getByLabel('開始日',{exact:true})).toHaveValue('iter:ITERATION:Sprint')
})

test('columns hide, zoom changes the scale, and the UI state is remembered',async({page})=>{
 await open(page)
 await expect(row(page,2).locator('.g-d')).toHaveCount(2)
 const w0=(await row(page,2).locator('.g-bar').boundingBox())!.width
 await page.getByLabel('ズーム').fill('12')
 expect((await row(page,2).locator('.g-bar').boundingBox())!.width).toBeGreaterThan(w0*1.5)
 await page.getByRole('button',{name:'日付・先行タスクの列を隠す'}).click()
 await expect(row(page,2).locator('.g-d')).toHaveCount(0)
 await page.getByRole('button',{name:'すべて折り畳み'}).click()
 await page.reload()
 await page.getByRole('button',{name:'ガント',exact:true}).click()
 await expect(page.getByTestId('gantt-summary')).toBeVisible()
 await expect(page.getByLabel('ズーム')).toHaveValue('12')
 await expect(row(page,2)).toHaveCount(0)
 await expect(page.locator('[role=treeitem]')).toHaveCount(6)
 await expect(page.getByRole('button',{name:'日付・先行タスクの列を表示'})).toBeVisible()
})

test('hover: row highlight spans the table and the chart, the bar has a tooltip, a click opens the issue',async({page})=>{
 await open(page)
 await row(page,2).locator('.g-bar').hover()
 await expect(page.locator('.g-tip')).toContainText('#2')
 await expect(page.locator('.g-tip')).toContainText('日')
 const bg=(e:string)=>page.locator(`[data-id="I_2"] ${e}`).evaluate(el=>getComputedStyle(el).backgroundColor)
 expect(await bg('.g-left')).toBe(await row(page,2).evaluate(el=>getComputedStyle(el).backgroundColor)) // same colour left and right
 const [popup]=await Promise.all([page.waitForEvent('popup'),row(page,2).locator('.g-bar').click()])
 expect(popup).toBeTruthy() // opened in a new tab (the URL is not loaded offline)
 await expect(row(page,2).locator('.g-bar')).toHaveAttribute('href',/\/issues\/2$/)
})

test('dragging an empty part of the chart scrolls sideways',async({page})=>{
 await open(page)
 await page.getByLabel('ズーム').fill('12')
 const sc=page.locator('.gantt-scroll'),b=(await row(page,2).locator('.g-track').boundingBox())!
 await page.mouse.move(b.x+400,b.y+14);await page.mouse.down();await page.mouse.move(b.x+100,b.y+14,{steps:5});await page.mouse.up()
 expect(await sc.evaluate(el=>el.scrollLeft)).toBeGreaterThan(100)
})

test('conflict list jumps to the row',async({page})=>{
 await open(page)
 await page.getByRole('button',{name:/#4 /}).click()
 await expect(row(page,4)).toBeFocused()
})

test('info popover explains the chart',async({page})=>{
 await open(page)
 await page.getByRole('button',{name:'ガントチャートの説明'}).click()
 await expect(page.getByRole('tooltip')).toContainText('Project外')
})

test('stale answer is drawn first and replaced by the fresh one',async({page})=>{
 const fixture=await (await page.request.get('/api/gantt?id=demo')).json()
 const seen:string[]=[]
 await page.route('**/api/gantt?**',async route=>{
  const first=seen.length===0;seen.push(route.request().url())
  const issues=first?fixture.data.issues:fixture.data.issues.slice(0,3)
  await route.fulfill({json:first?{...fixture,stale:true,refreshing:true,warning:'最新データを同期中です。前回データを表示しています。',data:fixture.data}:{...fixture,data:{...fixture.data,issues}}})
 })
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 await page.goto('/')
 await page.getByRole('button',{name:'ガント',exact:true}).click()
 await expect(page.getByTestId('gantt-stale')).toContainText('同期中')
 await expect(page.locator('[role=treeitem]')).toHaveCount(3,{timeout:15000})
 await expect(page.getByTestId('gantt-stale')).toHaveCount(0)
})

test('600 issues render quickly and the page stays responsive',async({page})=>{
 const fixture=await (await page.request.get('/api/gantt?id=demo')).json()
 const ref=(n:number)=>({id:'B_'+n,number:n,title:'issue '+n,url:'https://github.com/demo/api/issues/'+n,state:n%3?'OPEN':'CLOSED',repo:'demo/api'})
 const day=(n:number)=>new Date(Date.UTC(2026,9,1)+n*864e5).toISOString().slice(0,10)
 const issues=Array.from({length:600},(_,k)=>{const n=k+1,epic=Math.floor(k/30)*30+1,isEpic=k%30===0
  return {...ref(n),parent:isEpic?null:{...ref(epic),parent:null},blockedBy:!isEpic&&k%30>1?[ref(n-1)]:[],blockedByTotal:!isEpic&&k%30>1?1:0,
   dates:{'DATE:開始日':day(k%30*4+Math.floor(k/30)),'DATE:終了日':day(k%30*4+Math.floor(k/30)+(k%7===0?-1:6))},iterations:{}}})
 await page.route('**/api/gantt?**',r=>r.fulfill({json:{...fixture,data:{...fixture.data,issues}}}))
 await page.clock.setFixedTime(new Date('2026-12-25T12:00:00+09:00'))
 await page.goto('/')
 const t0=Date.now()
 await page.getByRole('button',{name:'ガント',exact:true}).click()
 await expect(page.locator('[role=treeitem]')).toHaveCount(600)
 const ms=Date.now()-t0
 console.log('render 600 issues ms',ms)
 expect(ms).toBeLessThan(5000)
 await expect(page.locator('path.g-dep')).not.toHaveCount(0)
 // collapsing all and expanding again is quick too
 const t1=Date.now()
 await page.getByRole('button',{name:'すべて折り畳み'}).click()
 await expect(page.locator('[role=treeitem]')).toHaveCount(20)
 await page.getByRole('button',{name:'すべて展開'}).click()
 await expect(page.locator('[role=treeitem]')).toHaveCount(600)
 console.log('collapse+expand ms',Date.now()-t1)
 await page.screenshot({path:shot('gantt-600.png')})
})
