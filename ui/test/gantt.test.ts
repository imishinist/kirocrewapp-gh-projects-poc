import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {layout,flatten,dependencies,defaultSources,ownBar,timeline,months} from '../src/ganttModel.ts'

const data=JSON.parse(readFileSync(new URL('../../fixtures/demo-gantt.json',import.meta.url),'utf8'))
const {start,end}=defaultSources(data.fields)
const lay=layout(data.issues,start,end)
const numbers=(rows:any[])=>rows.map(r=>`${'-'.repeat(r.depth)}${r.node.ref.number}`)

test('default sources pick the start/end DATE fields by name and fall back to the Iteration',()=>{
  assert.deepEqual([start,end],['date:DATE:開始日','date:DATE:終了日'])
  assert.deepEqual(defaultSources([{id:'I',name:'Sprint',dataType:'ITERATION'}]),{start:'iter:I',end:'iter:I'})
  assert.deepEqual(defaultSources([]),{start:'',end:''})
})

test('sub issues form a tree; a parent outside the Project stays as a ghost row with its own parent above it',()=>{
  const rows=flatten(lay,new Set())
  // siblings: earliest span start first, undated last (then by number)
  assert.deepEqual(numbers(rows),['1','-2','-3','--5','--6','-4','12','9','10','11','101','-100','--7','--8'])
  const ghost=lay.nodes.get('I_100')!
  assert.equal(ghost.external,true);assert.equal(ghost.parent!.id,'I_101');assert.deepEqual(ghost.children.map(c=>c.ref.number),[7,8])
  assert.deepEqual(numbers(flatten(lay,new Set(['I_3','I_100']))),['1','-2','-3','-4','12','9','10','11','101','-100'])
})

test('bars need both dates; nothing is filled in',()=>{
  const st=(n:number)=>lay.own.get('I_'+n)!.state
  assert.equal(st(2),'bar');assert.equal(st(7),'start-only');assert.equal(st(11),'end-only');assert.equal(st(8),'none');assert.equal(st(9),'reversed')
  assert.equal(st(1),'bar')
  assert.equal(ownBar(data.issues.find((i:any)=>i.number===10),start,end).state,'none') // Sprint only: not used unless chosen
  const it=defaultSources([{id:'ITERATION:Sprint',name:'Sprint',dataType:'ITERATION'}])
  assert.deepEqual(ownBar(data.issues.find((i:any)=>i.number===10),it.start,it.end),{start:'2026-12-28',end:'2027-01-08',state:'bar'})
})

test('a parent without dates shows the range of its children, separate from its own dates',()=>{
  const g=lay.span.get('I_100'),p=lay.span.get('I_3')
  assert.equal(g,undefined) // children have no complete bar
  assert.deepEqual(p,{start:'2026-12-14',end:'2026-12-25'})
  assert.deepEqual(lay.span.get('I_1'),{start:'2026-12-07',end:'2027-01-29'})
})

test('dependencies: ok, conflict (successor starts before the blocker ends), unknown (dates missing), outside blockers skipped',()=>{
  const e=dependencies(lay),by=(f:number,t:number)=>e.find(x=>x.from.ref.number===f&&x.to.ref.number===t)
  assert.equal(by(2,3)!.state,'ok')
  assert.equal(by(3,4)!.state,'conflict')
  assert.equal(by(7,8)!.state,'unknown')
  assert.equal(by(9,12)!.state,'unknown') // blocker has a reversed range
  assert.equal(by(4,12)!.state,'ok')
  assert.equal(by(5,6)!.state,'unknown') // #6 has only an Iteration, not the chosen DATE fields
  assert.equal(e.length,6) // #200 is outside the Project: no edge
})

test('parent cycles and self parents do not loop',()=>{
  const ref=(n:number)=>({id:'I'+n,number:n,title:'t',url:'u',state:'OPEN',repo:'r'})
  const mk=(n:number,p:number)=>({...ref(n),parent:{...ref(p),parent:null},blockedBy:[],blockedByTotal:0,dates:{},iterations:{}})
  const l=layout([mk(1,2),mk(2,1),mk(3,3)],'','')
  assert.equal(flatten(l,new Set()).length,3)
})

test('timeline always contains today and keeps the width bounded',()=>{
  const rows=flatten(lay,new Set()),t=timeline(rows,'2026-12-25')
  assert.ok(t.x('2026-12-25')>=0&&t.x('2026-12-25')<t.width)
  const wide=timeline([{node:lay.roots[0],depth:0,own:{start:'2020-01-01',end:'2030-01-01',state:'bar'}}],'2026-12-25')
  assert.equal(wide.pxPerDay,3) // never thinner than 3px/day: very long ranges scroll
  assert.equal(months(t).reduce((s,m)=>s+m.w,0),t.width)
})
