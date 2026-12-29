// Pure helpers for the report chart and the CFD range. No Date.now(): inputs decide the output.
const DAY=86400000
const parse=(d:string)=>Date.parse(d+'T00:00:00Z')
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10)
export const MAX_FORECAST_ROWS=120

export type ReportRow={日:string;完了:number|null;残り:number|null;全体:number;予測?:number|null}

// Daily series up to today, then rows to the end of the forecast range so the x axis keeps a true time scale.
// The forecast line goes linearly from today's remaining to 0 at the forecast date.
// The forecast date and both range ends are always categories, so labels and the range band can sit on them.
export function reportRows(report:any):ReportRow[]{
 const rows:ReportRow[]=report.points.map((p:any)=>({日:p.date,完了:p.done,残り:p.remaining,全体:p.total}))
 const f=report.forecast
 if(!rows.length||!f?.date)return rows
 const last=rows[rows.length-1],from=parse(last.日),to=parse(f.date)
 if(last.残り===null||to<=from)return rows
 const ends=[to,...(f.range||[]).map(parse)].filter((t:number)=>t>from)
 const end=Math.max(...ends),span=Math.round((end-from)/DAY),step=Math.max(1,Math.ceil(span/MAX_FORECAST_ROWS))
 const remaining=last.残り
 const line=(at:number)=>at>=to?0:Math.round(remaining*(1-(at-from)/(to-from))*100)/100
 last.予測=remaining
 const times=new Set<number>(ends)
 for(let off=step;off<span;off+=step)times.add(from+off*DAY)
 for(const at of [...times].sort((a,b)=>a-b))rows.push({日:iso(at),完了:null,残り:null,全体:last.全体,予測:line(at)})
 return rows
}

export const FLOW_RANGES=[{key:'7',label:'7日'},{key:'14',label:'14日'},{key:'30',label:'30日'},{key:'90',label:'90日'},{key:'all',label:'全期間'}]
// Rows are {時刻: ISO string,...}. The window ends at the newest observation, so the result is a pure function of the data.
export function flowWindow<T extends {時刻:string}>(rows:T[],range:string):T[]{
 if(range==='all'||!rows.length)return rows
 const days=Number(range);if(!Number.isFinite(days))return rows
 const newest=Math.max(...rows.map(r=>Date.parse(r.時刻)))
 return rows.filter(r=>Date.parse(r.時刻)>=newest-days*DAY)
}
