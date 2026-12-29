import {test,expect,Page} from '@playwright/test'
import {join} from 'node:path'

const shots=process.env.KIROCREW_SCRATCH||'/tmp'
async function open(page:Page){
 const posts:any[]=[],suggests:string[]=[]
 await page.route('**/api/projects',async r=>{
  if(r.request().method()==='POST'){const p=r.request().postDataJSON();p.id='p1';posts.push(p);return r.fulfill({json:p})}
  return r.fulfill({json:{projects:[],fixture:false}})
 })
 page.on('request',q=>{if(q.url().includes('/api/suggest/'))suggests.push(decodeURIComponent(q.url().split('/api/suggest/')[1]))})
 await page.goto('/e2e/interactive.html')
 await page.getByRole('button',{name:'設定',exact:true}).click()
 return {posts,suggests}
}

test('owner, Project and repos are chosen from search results and saved in the existing format',async({page})=>{
 const {posts,suggests}=await open(page)
 const owner=page.getByRole('combobox',{name:/ownerを検索/}),project=page.getByRole('combobox',{name:/Projectを検索/}),repo=page.getByRole('combobox',{name:/repoを検索/})
 await expect(project).toBeDisabled()
 await owner.pressSequentially('demo',{delay:40})
 await expect(page.getByRole('listbox',{name:/ownerを検索/}).getByRole('option')).toHaveCount(2)
 await expect(owner).toHaveAttribute('aria-expanded','true')
 // Typing fast sends one request for the final text, never one per key.
 expect(suggests.filter(s=>s.startsWith('owners?q=')&&s!=='owners?q=')).toEqual(['owners?q=demo'])
 await owner.press('ArrowDown');await owner.press('ArrowDown')
 await expect(page.getByRole('option',{name:/demo-org/})).toHaveClass(/active/)
 await owner.press('Enter')
 await expect(page.getByRole('list',{name:/選択済み/}).first()).toContainText('demo-org')
 await expect(project).toBeEnabled()
 await project.fill('開発')
 await page.getByRole('option',{name:/開発チーム/}).click()
 await project.fill('運用')
 await page.getByRole('option',{name:/運用改善/}).click()
 await expect(page.getByRole('button',{name:'demo-org / Project1 開発チーム（架空）を削除'})).toBeVisible()
 await repo.pressSequentially('demo/',{delay:40})
 await expect(page.getByRole('option',{name:/demo\/api/})).toBeVisible()
 await repo.press('ArrowDown');await repo.press('Enter')
 await repo.fill('web');await page.getByRole('option',{name:/demo\/web/}).click()
 await repo.fill('mobile');await page.getByRole('option',{name:/demo\/mobile/}).click()
 await page.getByRole('button',{name:'demo/mobileを削除'}).click()
 await repo.press('Escape')
 await expect(repo).toHaveAttribute('aria-expanded','false')
 await page.screenshot({path:join(shots,'settings-combobox.png'),fullPage:true})
 await page.getByLabel('名称',{exact:true}).fill('P')
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('status')).toContainText('保存しました')
 expect(posts[0].sources).toEqual([{kind:'organization',owner:'demo-org',number:1},{kind:'organization',owner:'demo-org',number:2}])
 expect(posts[0].repos).toEqual(['https://github.com/demo/api','https://github.com/demo/web'])
 // The manual textareas show the same values (existing saved data keeps working).
 await page.locator('summary',{hasText:'URLを直接入力'}).evaluateAll(e=>e.forEach(d=>((d.parentElement as HTMLDetailsElement).open=true)))
 await expect(page.getByLabel('GitHub Repository URL')).toHaveValue('https://github.com/demo/api\nhttps://github.com/demo/web')
})

test('no search while an IME composition is in progress',async({page})=>{
 const {suggests}=await open(page)
 const repo=page.getByRole('combobox',{name:/repoを検索/})
 await repo.focus();await page.waitForTimeout(500)
 const before=suggests.length
 await repo.evaluate((el:HTMLInputElement)=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;set.call(el,'de');el.dispatchEvent(new Event('input',{bubbles:true}))})
 await page.waitForTimeout(700)
 expect(suggests.length).toBe(before)
 await repo.evaluate((el:HTMLInputElement)=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})))
 await expect.poll(()=>suggests.filter(s=>s==='repos?q=de').length).toBe(1)
})

test('when candidates cannot be fetched a reason is shown and manual entry still works',async({page})=>{
 const {posts}=await open(page)
 await page.route('**/api/suggest/repos?**',r=>r.fulfill({status:502,json:{error:'ghは起動しましたが終了コード1で失敗しました。GitHubの権限・認証・接続・API制限を確認してください。'}}))
 const repo=page.getByRole('combobox',{name:/repoを検索/})
 await repo.fill('my/own')
 await expect(page.getByText(/候補を取得できません/)).toContainText('終了コード1')
 await repo.press('Enter')
 await expect(page.getByRole('button',{name:'my/ownを削除'})).toBeVisible()
 await page.getByLabel('名称',{exact:true}).fill('P')
 await page.locator('summary',{hasText:'URLを直接入力'}).first().click()
 await page.getByLabel('GitHub Projects URL').fill('https://github.com/orgs/team/projects/2')
 await page.getByRole('button',{name:'設定を保存'}).click()
 await expect(page.getByRole('status')).toContainText('保存しました')
 expect(posts[0].repos).toEqual(['https://github.com/my/own'])
 expect(posts[0].sources).toEqual([{kind:'organization',owner:'team',number:2}])
})
