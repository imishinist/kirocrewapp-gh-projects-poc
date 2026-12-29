// Pure helpers for the scope report chart. No Date.now(): inputs decide the output.
const DAY=86400000
const parse=(d:string)=>Date.parse(d+'T00:00:00Z')
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10)
export const MAX_FORECAST_ROWS=120

export type ReportRow={日:string;完了:number|null;全体:number;予測?:number|null;予測幅?:[number,number]|null}

// Daily series up to today, then rows to the end of the forecast so the x axis keeps a true time scale.
// Jira version/epic report style: the done line continues from today at the recent pace (per weekday)
// and the forecast date is where it meets the total line. The total stays flat at today's value.
// The band spans the slowest and fastest of the windows that have a pace; the forecast date and
// every window's date are always rows, so labels and the band can sit on them.
export function reportRows(report:any):ReportRow[]{
 const rows:ReportRow[]=report.points.map((p:any)=>({日:p.date,完了:p.done,全体:p.total}))
 const f=report.forecast
 if(!rows.length||!f?.date)return rows
 const last=rows[rows.length-1],from=parse(last.日),to=parse(f.date)
 if(last.完了===null||to<=from)return rows
 const paces:number[]=(f.basis||[]).filter((b:any)=>b.date&&b.perDay>0).map((b:any)=>b.perDay)
 const ends=[to,...(f.basis||[]).map((b:any)=>b.date&&parse(b.date))].filter((t:number)=>t&&t>from)
 const end=Math.max(...ends),span=Math.round((end-from)/DAY),step=Math.max(1,Math.ceil(span/MAX_FORECAST_ROWS))
 const done=last.完了,total=last.全体
 // Weekdays after `from` up to and including `at` (done grows only on weekdays, as the backend counts them).
 const weekdays=(at:number)=>{let n=0;for(let t=from+DAY;t<=at;t+=DAY)n+=new Date(t).getUTCDay()%6!==0?1:0;return n}
 const line=(pace:number,at:number)=>Math.min(total,Math.round((done+pace*weekdays(at))*100)/100)
 const head=f.perDay
 last.予測=done
 if(paces.length>1)last.予測幅=[done,done]
 const times=new Set<number>(ends)
 for(let off=step;off<span;off+=step)times.add(from+off*DAY)
 for(const at of [...times].sort((a,b)=>a-b)){
  const row:ReportRow={日:iso(at),完了:null,全体:total,予測:line(head,at)}
  if(paces.length>1)row.予測幅=[line(Math.min(...paces),at),line(Math.max(...paces),at)]
  rows.push(row)
 }
 return rows
}
