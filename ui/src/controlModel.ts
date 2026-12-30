// Pure logic of the control chart: cycle time from Status change events. Deterministic and DOM free.
// Nothing is guessed: an issue that has no usable start or end time is left out and counted, with the reason.
export type Ev={at:string;from:string;to:string}
export type CIssue={id:string;number:number;title:string;url:string;repo:string;state:string;createdAt:string;closedAt:string|null;status:string|null;events:Ev[];epic?:string|null;milestone?:string|null}
export type Done={issue:CIssue;start:number;end:number;days:number}
export type Aging={issue:CIssue;start:number;days:number;stagnant:boolean}
export type Stats={n:number;mean:number;sd:number;threshold:number}
export type Result={done:Done[];aging:Aging[];noStart:number;noEnd:number;noStartOpen:number;stats:Stats|null;reason:string;average:{end:number;days:number}[]}
// The start side may also be the issue's creation time (a lead time, not the work time).
export const CREATED='__created__'
export const DAY=864e5
export const MIN_SAMPLES=5,WINDOW=5
export const RANGES=[{key:'30',label:'30日',days:30},{key:'90',label:'90日',days:90},{key:'180',label:'180日',days:180},{key:'all',label:'全期間',days:0}]

const ms=(iso:string)=>Date.parse(iso)
export const jstDate=(t:number)=>new Date(t+9*36e5).toISOString().slice(0,10)

/** Status the issues usually end in: the last option. Start default: 'In progress'-like middle option, else the second. */
export function defaults(statuses:string[]){
 const end=statuses[statuses.length-1]||''
 const start=statuses.find(s=>/in\s*progress|進行中|doing|wip/i.test(s))||statuses[1]||statuses[0]||''
 return {start,end}
}

export function mean(values:number[]){return values.reduce((a,b)=>a+b,0)/values.length}
/** Sample standard deviation (n-1). Needs n>=2. */
export function sd(values:number[]){const m=mean(values);return Math.sqrt(values.reduce((a,b)=>a+(b-m)**2,0)/(values.length-1))}

/** Trailing average over the last WINDOW completions, drawn from the 3rd completion on. */
export function rollingAverage(done:Done[]){
 return done.map((d,n)=>({end:d.end,days:mean(done.slice(Math.max(0,n-WINDOW+1),n+1).map(x=>x.days)),n})).filter(p=>p.n>=2).map(({end,days})=>({end,days}))
}

export function compute(issues:CIssue[],statuses:string[],startKey:string,endKey:string,now:number,rangeDays:number):Result{
 const empty:Result={done:[],aging:[],noStart:0,noEnd:0,noStartOpen:0,stats:null,reason:'',average:[]}
 const idx=(s:string|null)=>s===null?-1:statuses.indexOf(s)
 const si=startKey===CREATED?-1:idx(startKey),ei=idx(endKey)
 if(ei<0||(startKey!==CREATED&&si<0))return {...empty,reason:'開始・終了のStatusがProjectのStatus選択肢にありません。'}
 if(startKey!==CREATED&&si>=ei)return {...empty,reason:'開始Statusは終了Statusより前の列を選んでください。'}
 const since=rangeDays?now-rangeDays*DAY:-Infinity
 const startOf=(i:CIssue,before:number)=>{
  if(startKey===CREATED)return ms(i.createdAt)
  const e=i.events.find(e=>e.to===startKey&&ms(e.at)<=before)
  return e?ms(e.at):undefined
 }
 const done:Done[]=[],aging:Aging[]=[]
 let noStart=0,noEnd=0,noStartOpen=0
 for(const i of issues){
  const c=idx(i.status)
  if(c>=ei){
   // Completed: now at or past the end column; the end is the last time it entered the end column.
   const e=[...i.events].reverse().find(e=>e.to===endKey)
   if(!e){noEnd++;continue}
   const end=ms(e.at)
   if(end<since||end>now)continue
   const start=startOf(i,end)
   if(start===undefined){noStart++;continue}
   done.push({issue:i,start,end,days:Math.max(0,(end-start)/DAY)})
  }else if(i.state==='OPEN'&&c>=Math.max(si,0)){
   // In flight: past the start column, before the end column.
   const start=startOf(i,now)
   if(start===undefined){noStartOpen++;continue}
   aging.push({issue:i,start,days:Math.max(0,(now-start)/DAY),stagnant:false})
  }
 }
 done.sort((a,b)=>a.end-b.end||a.issue.number-b.issue.number)
 const base={done,noStart,noEnd,noStartOpen,average:rollingAverage(done)}
 if(done.length<MIN_SAMPLES){
  aging.sort((a,b)=>b.days-a.days)
  return {...base,aging,stats:null,reason:`期間内の完了が${done.length}件です。平均・標準偏差・停滞の判定には${MIN_SAMPLES}件以上必要です。`}
 }
 const days=done.map(d=>d.days),m=mean(days),s=sd(days),threshold=m+s
 for(const a of aging)a.stagnant=a.days>threshold
 aging.sort((a,b)=>b.days-a.days)
 return {...base,aging,stats:{n:done.length,mean:m,sd:s,threshold},reason:''}
}

export const fmtDays=(d:number)=>(Math.round(d*10)/10).toFixed(1)
/** Round the axis maximum up to 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 x 10^k. */
export function niceMax(v:number){
 if(v<=1)return 1
 const p=10**Math.floor(Math.log10(v)),f=v/p
 return ([1,1.2,1.5,2,2.5,3,4,5,6,8,10].find(s=>f<=s)||10)*p
}
