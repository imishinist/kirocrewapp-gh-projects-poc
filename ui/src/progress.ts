// Pure helpers for the progress list. Numbers come from the backend (same scope_report as the detail cards).
export type SortKey='name'|'status'|'percent'|'remaining'|'forecast'
export type Sort={key:SortKey;dir:'asc'|'desc'}|null
const ORDER:Record<string,number>={active:0,notstarted:1,done:2,empty:3,unknown:4}
const value=(r:any,key:SortKey):string|number|null=>key==='name'?r.name:key==='status'?ORDER[r.status]:key==='percent'?r.percent:key==='remaining'?r.remaining:r.forecast.date
// No sort = the server order (settings order / due date). Rows without a value (no forecast, no total) always go last.
export function sortRows(rows:any[],sort:Sort){
 if(!sort)return rows
 const sign=sort.dir==='asc'?1:-1
 return rows.map((r,n)=>[r,n] as const).sort(([a,i],[b,j])=>{
  const x=value(a,sort.key),y=value(b,sort.key)
  if(x===null&&y===null)return i-j
  if(x===null)return 1
  if(y===null)return -1
  const c=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'ja')
  return c?c*sign:i-j
 }).map(([r])=>r)
}
// Header click cycles: ascending, descending, back to the server order.
export const nextSort=(sort:Sort,key:SortKey):Sort=>!sort||sort.key!==key?{key,dir:'asc'}:sort.dir==='asc'?{key,dir:'desc'}:null
export const STATUS:Record<string,string>={unknown:'? 数値不足',done:'✓ 完了',active:'▶ 進行中',notstarted:'○ 未着手',empty:'– 対象なし'}
export function deadlineText(r:any):{text:string;warn:boolean}|null{
 if(!r.due)return null
 const d=r.deadline
 if(!d)return {text:`期限 ${r.due}`,warn:false}
 if(d.state==='overdue')return {text:`期限 ${r.due} · ⚠ 期限超過（残りあり）`,warn:true}
 if(d.state==='late')return {text:`期限 ${r.due} · ⚠ 予測日が期限の${d.diff}日後`,warn:true}
 if(d.state==='ontime')return {text:`期限 ${r.due} · 予測日は期限の${d.diff===0?'当日':`${-d.diff}日前`}`,warn:false}
 return {text:`期限 ${r.due} · 予測がないため期限との差は不明`,warn:false}
}
