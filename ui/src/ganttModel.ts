// Pure logic of the Gantt tab: sub issue tree, bars from date fields, dependency checks.
// Deterministic and DOM free. Nothing is guessed: an issue without a usable start AND end gets no bar.
export type Ref={id:string;number:number;title:string;url:string;state:string;repo:string}
export type Issue=Ref&{parent:(Ref&{parent:Ref|null})|null;blockedBy:Ref[];blockedByTotal:number;dates:Record<string,string>;iterations:Record<string,{start:string;end:string}>}
export type Field={id:string;name:string;dataType:string}
// 'date:<field id>' reads a DATE field; 'iter:<field id>' reads the start (for the start side) or the last day (end side) of an Iteration.
export type Source=string
export type Node={id:string;ref:Ref;external:boolean;issue?:Issue;parent:Node|null;children:Node[]}
// tentative: a date came from an Iteration (the sprint's frame), not from a DATE field, so the span is a frame and not the issue's own plan.
export type Own={start?:string;end?:string;state:'bar'|'none'|'start-only'|'end-only'|'reversed';tentative?:boolean}
export type Row={node:Node;depth:number;own:Own;span?:{start:string;end:string}}
export type Edge={from:Node;to:Node;state:'ok'|'conflict'|'unknown'}

export const dayNumber=(iso:string)=>Math.round(Date.parse(iso+'T00:00:00Z')/864e5)
export const isoOf=(n:number)=>new Date(n*864e5).toISOString().slice(0,10)
const ISO=/^\d{4}-\d{2}-\d{2}$/

export function readDate(issue:Issue|undefined,source:Source,edge:'start'|'end'):string|undefined{
 if(!issue||!source)return undefined
 const [kind,...rest]=source.split(':'),fid=rest.join(':')
 const v=kind==='date'?issue.dates[fid]:kind==='iter'?issue.iterations[fid]?.[edge]:undefined
 return v&&ISO.test(v)?v:undefined
}
export function ownBar(issue:Issue|undefined,startSource:Source,endSource:Source):Own{
 const start=readDate(issue,startSource,'start'),end=readDate(issue,endSource,'end')
 if(start&&end){
  if(end<start)return {start,end,state:'reversed'}
  const tentative=startSource.startsWith('iter:')||endSource.startsWith('iter:')
  return tentative?{start,end,state:'bar',tentative}:{start,end,state:'bar'}
 }
 return start?{start,state:'start-only'}:end?{end,state:'end-only'}:{state:'none'}
}
// Preference: DATE fields named like start/end; an Iteration when those are missing or no issue has a value in them.
export function defaultSources(fields:Field[],issues:Issue[]=[]):{start:Source;end:Source}{
 const dates=fields.filter(f=>f.dataType==='DATE'),iters=fields.filter(f=>f.dataType==='ITERATION')
 const find=(re:RegExp)=>dates.find(f=>re.test(f.name))
 const s=find(/start|開始|着手/i),e=find(/target|end|due|finish|終了|期限|締切|完了/i)
 const it=iters[0]?'iter:'+iters[0].id:''
 const used=(src:Source,edge:'start'|'end')=>!issues.length||issues.some(i=>readDate(i,src,edge))
 const ps=s?'date:'+s.id:'',pe=e?'date:'+e.id:''
 return {start:ps&&used(ps,'start')?ps:it,end:pe&&used(pe,'end')?pe:it}
}

// ---- tree ----
export function buildTree(issues:Issue[]):{roots:Node[];nodes:Map<string,Node>}{
 const nodes=new Map<string,Node>()
 for(const i of issues)nodes.set(i.id,{id:i.id,ref:i,external:false,issue:i,parent:null,children:[]})
 const ghost=(r:Ref)=>{let n=nodes.get(r.id);if(!n){n={id:r.id,ref:r,external:true,parent:null,children:[]};nodes.set(r.id,n)}return n}
 const reaches=(from:Node|null,target:Node)=>{for(let n=from,k=0;n&&k<10000;n=n.parent,k++)if(n===target)return true;return false}
 const link=(child:Node,parent:Node)=>{if(child.parent||parent===child||reaches(parent,child))return;child.parent=parent;parent.children.push(child)}
 for(const i of issues){
  if(!i.parent)continue
  const child=nodes.get(i.id)!,parent=ghost(i.parent)
  link(child,parent)
  // One more level up is known (the parent's parent), so a ghost parent can sit under its own parent.
  if(parent.external&&i.parent.parent)link(parent,ghost(i.parent.parent))
 }
 const roots=[...nodes.values()].filter(n=>!n.parent)
 return {roots,nodes}
}

export function layout(issues:Issue[],startSource:Source,endSource:Source){
 const {roots,nodes}=buildTree(issues)
 const own=new Map<string,Own>(),span=new Map<string,{start:string;end:string}>()
 for(const n of nodes.values())own.set(n.id,n.external?{state:'none'}:ownBar(n.issue,startSource,endSource))
 const visit=(n:Node):{start:string;end:string}|undefined=>{
  let s:string|undefined,e:string|undefined
  const o=own.get(n.id)!
  if(o.state==='bar'){s=o.start;e=o.end}
  for(const c of n.children){const r=visit(c);if(r){if(!s||r.start<s)s=r.start;if(!e||r.end>e)e=r.end}}
  const r=s&&e?{start:s,end:e}:undefined
  if(r)span.set(n.id,r)
  return r
 }
 roots.forEach(visit)
 const key=(n:Node)=>[span.get(n.id)?.start??'9999-99-99',n.ref.number] as const
 const cmp=(a:Node,b:Node)=>{const x=key(a),y=key(b);return x[0]<y[0]?-1:x[0]>y[0]?1:x[1]-y[1]}
 const sortAll=(list:Node[])=>{list.sort(cmp);list.forEach(n=>sortAll(n.children))}
 sortAll(roots)
 return {roots,nodes,own,span}
}
export type Layout=ReturnType<typeof layout>

export function flatten(lay:Layout,collapsed:Set<string>):Row[]{
 const rows:Row[]=[]
 const walk=(n:Node,depth:number)=>{
  rows.push({node:n,depth,own:lay.own.get(n.id)!,span:lay.span.get(n.id)})
  if(!collapsed.has(n.id))n.children.forEach(c=>walk(c,depth+1))
 }
 lay.roots.forEach(r=>walk(r,0))
 return rows
}
export const ancestors=(n:Node)=>{const a:Node[]=[];for(let p=n.parent;p;p=p.parent)a.push(p);return a}

// ---- dependencies ----
// blockedBy: the blocker must finish before the blocked issue starts. Conflict = the blocked issue starts before the blocker's last day.
// Same-day (start == blocker's end) is not flagged. Judged on the issues' OWN dates only (never on parent roll-ups).
export function dependencies(lay:Layout):Edge[]{
 const edges:Edge[]=[]
 for(const n of lay.nodes.values()){
  if(!n.issue)continue
  for(const b of n.issue.blockedBy){
   const from=lay.nodes.get(b.id)
   if(!from||from.external)continue // blocker outside the Project: listed in the row, no dates to compare
   const a=lay.own.get(from.id)!,c=lay.own.get(n.id)!
   const known=a.end&&c.start&&a.state!=='reversed'&&c.state!=='reversed'
   edges.push({from,to:n,state:!known?'unknown':c.start!<a.end!?'conflict':'ok'})
  }
 }
 return edges
}

// ---- timeline ----
// Whole months around the data (and today), plus room on the right for the bar labels. px is the zoom (pixels per day).
export const ZOOM={min:3,max:12,def:6}
export const clampZoom=(px:unknown)=>{const n=Math.round(Number(px));return Number.isFinite(n)&&n>0?Math.max(ZOOM.min,Math.min(ZOOM.max,n)):ZOOM.def}
export function timeline(rows:Row[],today:string,px:number=ZOOM.def,tailPx=260){
 const pxPerDay=clampZoom(px)
 let lo=dayNumber(today),hi=lo
 for(const r of rows){
  for(const d of [r.own.start,r.own.end,r.span?.start,r.span?.end])if(d){lo=Math.min(lo,dayNumber(d));hi=Math.max(hi,dayNumber(d))}
 }
 hi+=Math.ceil(tailPx/pxPerDay)
 const [ly,lm]=isoOf(lo).split('-').map(Number),[hy,hm]=isoOf(hi).split('-').map(Number)
 lo=Date.UTC(ly,lm-1,1)/864e5;hi=Date.UTC(hy,hm,1)/864e5-1
 const days=hi-lo+1
 return {lo,hi,days,pxPerDay,width:days*pxPerDay,x:(iso:string)=>(dayNumber(iso)-lo)*pxPerDay}
}
export function months(t:{lo:number;hi:number;pxPerDay:number}){
 const out:{label:string;x:number;w:number}[]=[]
 for(let d=t.lo;d<=t.hi;){
  const iso=isoOf(d),[y,m]=iso.split('-').map(Number)
  const next=Date.UTC(y,m,1)/864e5,end=Math.min(next,t.hi+1)
  out.push({label:`${y}-${String(m).padStart(2,'0')}`,x:(d-t.lo)*t.pxPerDay,w:(end-d)*t.pxPerDay})
  d=end
 }
 return out
}
// Weeks start on Monday (day 0 = 1970-01-01, a Thursday). label = day of the month of the week's first shown day; the first and last week may be partial.
export function weeks(t:{lo:number;hi:number;pxPerDay:number}){
 const out:{label:string;x:number;w:number}[]=[]
 for(let d=t.lo;d<=t.hi;){
  const end=Math.min(d+7-((d+3)%7),t.hi+1)
  out.push({label:String(+isoOf(d).slice(8)),x:(d-t.lo)*t.pxPerDay,w:(end-d)*t.pxPerDay})
  d=end
 }
 return out
}
export const dayCount=(start:string,end:string)=>dayNumber(end)-dayNumber(start)+1
export const todayJst=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo'}).format(new Date())

export const NOTE:Record<Own['state'],string>={bar:'',none:'日付なし','start-only':'開始日のみ','end-only':'終了日のみ',reversed:'終了日が開始日より前'}
