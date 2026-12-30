import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compute,defaults,rollingAverage,sd,mean,niceMax,CREATED,DAY} from '../src/controlModel.ts'

const data=JSON.parse(readFileSync(new URL('../../fixtures/demo-control.json',import.meta.url),'utf8'))
const now=Date.parse(data.now)
const run=(start:string,end:string,range=0,issues=data.issues)=>compute(issues,data.statuses,start,end,now,range)

test('defaults: In progress -> last column',()=>{
  assert.deepEqual(defaults(data.statuses),{start:'In progress',end:'Done'})
})

test('completed issues get cycle time from the first entry into start to the last entry into end',()=>{
  const r=run('In progress','Done')
  assert.equal(r.done.length,26)               // 3 skipped In progress, 1 has no history
  assert.equal(r.noStart,3)
  assert.equal(r.noEnd,1)
  const one=r.done.find(d=>d.issue.number===1)!
  const ev=data.issues[0].events
  assert.equal(one.days,(Date.parse(ev[ev.length-1].at)-Date.parse(ev[1].at))/DAY)
  assert.deepEqual(r.done.map(d=>d.end),[...r.done.map(d=>d.end)].sort((a,b)=>a-b))
})

test('stats use the sample standard deviation and stagnation is age > mean + sd',()=>{
  const r=run('In progress','Done')
  const days=r.done.map(d=>d.days)
  assert.equal(r.stats!.mean,mean(days))
  assert.equal(r.stats!.sd,sd(days))
  assert.equal(r.stats!.threshold,r.stats!.mean+r.stats!.sd)
  for(const a of r.aging)assert.equal(a.stagnant,a.days>r.stats!.threshold)
  const names=r.aging.filter(a=>a.stagnant).map(a=>a.issue.number)
  assert.ok(names.length>=1&&names.length<r.aging.length)
  assert.equal(r.noStartOpen,1)                 // In progress without any history event
  assert.ok(!r.aging.some(a=>a.issue.status==='Todo'))
  assert.deepEqual(r.aging.map(a=>a.days),[...r.aging.map(a=>a.days)].sort((a,b)=>b-a))
})

test('range keeps completions inside the window; too few samples give no stats and a reason',()=>{
  assert.ok(run('In progress','Done',30).stats)
  const r=run('In progress','Done',7)
  assert.ok(r.done.every(d=>d.end>=now-7*DAY))
  assert.ok(r.done.length<5)
  assert.equal(r.stats,null)
  assert.match(r.reason,/5件以上/)
  assert.ok(r.aging.every(a=>!a.stagnant))
})

test('creation as start is a lead time and counts issues that skipped In progress',()=>{
  const r=run(CREATED,'Done')
  assert.equal(r.noStart,0)
  assert.equal(r.done.length,29)
  const skipped=r.done.find(d=>d.issue.title.startsWith('In progressを経由せず'))!
  assert.equal(skipped.days,5)
})

test('invalid or reversed selection gives a reason, never a guess',()=>{
  assert.match(run('Done','In progress').reason,/前の列/)
  assert.match(run('Nope','Done').reason,/選択肢にありません/)
  assert.equal(run('Done','In progress').done.length,0)
})

test('an issue that moved back before the end column is not completed; reopened ones use the last entry',()=>{
  const t=(d:number)=>new Date(now-d*DAY).toISOString()
  const mk=(n:number,status:string,events:[number,string,string][])=>({id:'x'+n,number:n,title:'t',url:'u',repo:'r',state:'OPEN',createdAt:t(30),closedAt:null,status,events:events.map(([d,a,b])=>({at:t(d),from:a,to:b}))})
  const r=compute([mk(1,'In progress',[[10,'','In progress'],[8,'In progress','Done'],[6,'Done','In progress']]),mk(2,'Done',[[10,'','In progress'],[8,'In progress','Done'],[6,'Done','In progress'],[2,'In progress','Done']])],data.statuses,'In progress','Done',now,0)
  assert.deepEqual(r.done.map(d=>d.issue.number),[2])
  assert.equal(r.done[0].days,8)
  assert.deepEqual(r.aging.map(a=>a.issue.number),[1])
  assert.equal(r.aging[0].days,10)
})

test('rolling average starts at the 3rd completion and uses at most 5',()=>{
  const done=[1,2,3,4,5,6,7].map((d,n)=>({issue:{} as any,start:0,end:n,days:d}))
  const a=rollingAverage(done)
  assert.equal(a.length,5)
  assert.equal(a[0].days,2)    // mean(1,2,3)
  assert.equal(a[4].days,5)    // mean(3..7)
})

test('niceMax rounds up to a short list of round steps',()=>{
  assert.deepEqual([0.3,1.2,3,7,23,80].map(niceMax),[1,1.2,3,8,25,80])
})
