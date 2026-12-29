// Run with `npm test` (node's built-in runner; no extra dependency).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getRevalidated} from '../src/sync.ts'
import {reportRows,flowWindow} from '../src/report.ts'

test('stale cache is drawn first, then replaced by the fresh response',async()=>{
  const seen:string[]=[],calls:string[]=[]
  const answers=[{stale:true,refreshing:true,v:'old'},{stale:true,refreshing:true,v:'old'},{stale:false,v:'new'}]
  const get=async(p:string)=>{calls.push(p);return answers.shift()}
  const final=await getRevalidated(get,'/r?id=1&refresh=1',{onStale:r=>seen.push(r.v),pollMs:1})
  assert.equal(final.v,'new')
  assert.deepEqual(seen,['old','old'])
  assert.ok(calls[0].includes('refresh=1')&&!calls[1].includes('refresh'))
})

test('a superseded request stops polling and a fresh first answer is returned as is',async()=>{
  let n=0
  const r=await getRevalidated(async()=>(++n,{stale:true,refreshing:true}),'/r',{alive:()=>false,pollMs:1})
  assert.equal(n,1)
  assert.equal(r.stale,true)
  assert.deepEqual(await getRevalidated(async()=>({v:1}),'/r'),{v:1})
})

test('stale without refreshing (sync failed) is returned without polling',async()=>{
  let n=0
  const r=await getRevalidated(async()=>(++n,{stale:true,warning:'x'}),'/r',{pollMs:1})
  assert.equal(n,1);assert.equal(r.warning,'x')
})

test('report rows extend to the forecast date with a straight line to zero',()=>{
  const report={points:[{date:'2026-12-24',total:10,done:4,remaining:6},{date:'2026-12-25',total:10,done:5,remaining:5}],forecast:{date:'2026-12-30',range:['2026-12-28','2027-01-01']}}
  const rows=reportRows(report)
  assert.equal(rows[1].予測,5)
  assert.equal(rows.find(r=>r.日==='2026-12-30')!.予測,0)
  assert.equal(rows[rows.length-1].日,'2027-01-01')
  assert.deepEqual(reportRows(report),rows) // deterministic
  assert.equal(reportRows({points:report.points,forecast:{date:null}}).length,2)
})

test('flow window is relative to the newest observation',()=>{
  const rows=[0,10,20,29,30].map(d=>({時刻:new Date(Date.UTC(2026,0,1+d)).toISOString()}))
  assert.equal(flowWindow(rows,'all').length,5)
  assert.equal(flowWindow(rows,'7').length,2)
  assert.equal(flowWindow(rows,'14').length,3)
  assert.equal(flowWindow(rows,'30').length,5)
  assert.equal(flowWindow([],'7').length,0)
})
