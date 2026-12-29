// Pure helpers for the report chart and the CFD range. No Date.now(): inputs decide the output.
const DAY=86400000
const parse=(d:string)=>Date.parse(d+'T00:00:00Z')
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10)
export const MAX_FORECAST_ROWS=120

export type ReportRow={日:string;完了:number|null;残り:number|null;全体:number;予測?:number|null}

// Daily series up to today, then rows to the forecast end so the x axis keeps a true time scale.
// The forecast line goes linearly from today's remaining to 0 at the forecast date.
export function reportRows(report:any):ReportRow[]{
 const rows:ReportRow[]=report.points.map((p:any)=>({日:p.date,完了:p.done,残り:p.remaining,全体:p.total}))
 const f=report.forecast
 if(!rows.length||!f?.date)return rows
 const last=rows[rows.length-1],from=parse(last.日),to=parse(f.date)
 if(last.残り===null||to<=from)return rows
 const end=Math.max(to,f.range?parse(f.range[1]):to),span=Math.round((end-from)/DAY),step=Math.max(1,Math.ceil(span/MAX_FORECAST_ROWS))
 last.予測=last.残り
 const seen=new Set<number>()
 for(let off=step;off<span+step;off+=step){
  const at=Math.min(from+off*DAY,end);if(seen.has(at))continue;seen.add(at)
  rows.push({日:iso(at),完了:null,残り:null,全体:last.全体,予測:at>=to?0:Math.round(last.残り*(1-(at-from)/(to-from))*100)/100})
 }
 // The forecast date itself must be a category so the label can be drawn on it.
 if(!rows.some(r=>r.日===f.date)){rows.push({日:f.date,完了:null,残り:null,全体:last.全体,予測:0});rows.sort((a,b)=>a.日<b.日?-1:1)}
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
