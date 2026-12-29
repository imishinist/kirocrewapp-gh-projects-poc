// Run with `npm test` (node's built-in runner; no extra dependency).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getRevalidated} from '../src/sync.ts'
import {reportRows} from '../src/report.ts'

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

test('forecast extends the done line upward to meet the total at the forecast date',()=>{
  // Fri 2026-12-25: done 5 of 10, 1/weekday -> 5 weekdays -> Fri 2027-01-01.
  const basis=[{window:14,perDay:2,date:'2026-12-30'},{window:28,perDay:1,date:'2027-01-01'},{window:56,perDay:0.5,date:'2027-01-08'}]
  const report={points:[{date:'2026-12-24',total:10,done:4,remaining:6},{date:'2026-12-25',total:10,done:5,remaining:5}],forecast:{date:'2027-01-01',range:['2026-12-30','2027-01-08'],perDay:1,basis}}
  const rows=reportRows(report),at=(d:string)=>rows.find(r=>r.日===d)!
  assert.equal(rows[1].予測,5)
  assert.equal(at('2026-12-28').予測,6) // Monday: one weekday after Friday
  assert.equal(at('2027-01-01').予測,10) // meets the total
  assert.equal(at('2027-01-08').予測,10) // capped at the total, never above it or toward 0
  assert.ok(rows.every(r=>r.予測==null||r.予測>=5))
  assert.equal(at('2026-12-30').予測幅![1],10)
  assert.equal(at('2026-12-30').予測幅![0],6.5) // slowest pace .5 x 3 weekdays (Mon-Wed)
  assert.equal(rows[rows.length-1].日,'2027-01-08')
  assert.ok(rows.slice(2).every(r=>r.全体===10&&r.完了===null))
  assert.deepEqual(reportRows(report),rows) // deterministic
  assert.equal(reportRows({points:report.points,forecast:{date:null}}).length,2)
})

import {sortRows,nextSort,deadlineText} from '../src/progress.ts'
test('progress list sorts with empty values last and cycles back to the server order',()=>{
  const rows=[{name:'b',percent:50,remaining:2,status:'active',forecast:{date:null}},{name:'a',percent:null,remaining:0,status:'empty',forecast:{date:'2027-01-02'}},{name:'c',percent:10,remaining:9,status:'done',forecast:{date:'2027-01-01'}}]
  const names=(s:any)=>sortRows(rows,s).map(r=>r.name).join('')
  assert.equal(names(null),'bac')
  assert.equal(names({key:'percent',dir:'asc'}),'cba')
  assert.equal(names({key:'percent',dir:'desc'}),'bca')
  assert.equal(names({key:'forecast',dir:'asc'}),'cab')
  assert.equal(nextSort(nextSort(nextSort(null,'name'),'name'),'name'),null)
})
test('deadline text separates late, on time and overdue',()=>{
  assert.equal(deadlineText({due:null}),null)
  assert.equal(deadlineText({due:'2027-01-15',deadline:{state:'late',diff:3}})?.warn,true)
  assert.match(deadlineText({due:'2027-01-15',deadline:{state:'ontime',diff:-7}})!.text,/7日前/)
  assert.match(deadlineText({due:'2027-01-15',deadline:{state:'overdue',diff:null}})!.text,/期限超過/)
})
