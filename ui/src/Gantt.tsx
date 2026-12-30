import React,{useEffect,useMemo,useRef,useState} from 'react'
import {getRevalidated} from './sync'
import {Title} from './Info'
import {layout,flatten,dependencies,timeline,months,defaultSources,ancestors,todayJst,NOTE,Issue,Field,Node,Row} from './ganttModel'
type Api={get(path:string):Promise<any>}
const ROW=28,HEAD=28,LEFT=480
const memory=new Map<string,any>() // last answer per project: the tab draws it at once while the backend revalidates
const storeKey=(id:string)=>'gh-projects-insights:gantt:'+id
const readChoice=(id:string)=>{try{return JSON.parse(localStorage.getItem(storeKey(id))||'null')||{}}catch{return {}}}
const stateLabel:Record<string,string>={OPEN:'OPEN',CLOSED:'CLOSED'}

export default function Gantt({api,base,projectId,refresh}:{api:Api;base:string;projectId:string;refresh:number}){
 const [packet,setPacket]=useState<any>(memory.get(projectId)||null),[error,setError]=useState(''),[note,setNote]=useState('')
 const [choice,setChoice]=useState<{start?:string;end?:string}>(()=>readChoice(projectId))
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set()),[focusId,setFocusId]=useState('')
 const first=useRef(refresh),seq=useRef(0),wantFocus=useRef(false),scroller=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const n=++seq.current,alive=()=>n===seq.current
  setPacket(memory.get(projectId)||null);setError('');setNote('');setChoice(readChoice(projectId));setCollapsed(new Set())
  const url=`${base}/gantt?id=${encodeURIComponent(projectId)}${refresh!==first.current?'&refresh=1':''}`
  getRevalidated(u=>api.get(u),url,{alive,onStale:r=>{if(alive())setPacket(r)},onSyncing:s=>{if(alive())setNote(`GitHubと同期中です（${s}秒経過）。完了すると自動で表示します。`)}})
   .then(r=>{if(alive()&&r&&!r.syncing){memory.set(projectId,r);setPacket(r)}}).catch(e=>{if(alive())setError(String(e))}).finally(()=>{if(alive())setNote('')})
  return()=>{seq.current++}
 },[projectId,refresh])
 const data=packet?.data,issues:Issue[]=data?.issues||[],fields:Field[]=data?.fields||[]
 const defaults=useMemo(()=>defaultSources(fields,issues),[data])
 const valid=(v:string|undefined)=>v!==undefined&&(v===''||fields.some(f=>v==='date:'+f.id&&f.dataType==='DATE'||v==='iter:'+f.id&&f.dataType==='ITERATION'))
 const startSrc=valid(choice.start)?choice.start!:defaults.start,endSrc=valid(choice.end)?choice.end!:defaults.end
 const pick=(key:'start'|'end',v:string)=>{const next={...choice,[key]:v};setChoice(next);try{localStorage.setItem(storeKey(projectId),JSON.stringify(next))}catch{}}
 const today=todayJst()
 const lay=useMemo(()=>layout(issues,startSrc,endSrc),[data,startSrc,endSrc])
 const rows=useMemo(()=>flatten(lay,collapsed),[lay,collapsed])
 const edges=useMemo(()=>dependencies(lay),[lay])
 const t=useMemo(()=>timeline(rows,today),[rows,today])
 const index=new Map(rows.map((r,n)=>[r.node.id,n]))
 const blocking=useMemo(()=>{const m=new Map<string,number>();for(const e of edges)m.set(e.from.id,(m.get(e.from.id)||0)+1);return m},[edges])
 const conflicts=edges.filter(e=>e.state==='conflict'),conflictIds=new Set(conflicts.flatMap(e=>[e.from.id,e.to.id]))
 const drawn=edges.filter(e=>index.has(e.from.id)&&index.has(e.to.id)&&lay.own.get(e.from.id)!.state==='bar'&&lay.own.get(e.to.id)!.state==='bar')
 const real=[...lay.nodes.values()].filter(n=>!n.external),ghosts=lay.nodes.size-real.length
 const withBar=real.filter(n=>lay.own.get(n.id)!.state==='bar').length
 const parents=[...lay.nodes.values()].filter(n=>n.children.length)
 const rowOf=(id:string)=>scroller.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
 useEffect(()=>{if(wantFocus.current){wantFocus.current=false;const el=rowOf(focusId);el?.focus();el?.scrollIntoView({block:'nearest',inline:'nearest'})}},[focusId,rows])
 const move=(id:string)=>{wantFocus.current=true;setFocusId(id)}
 const toggle=(n:Node,open:boolean)=>setCollapsed(s=>{const c=new Set(s);if(open)c.delete(n.id);else c.add(n.id);return c})
 const reveal=(n:Node)=>{setCollapsed(s=>{const c=new Set(s);ancestors(n).forEach(a=>c.delete(a.id));return c});move(n.id)}
 const onKey=(e:React.KeyboardEvent)=>{
  const el=(e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]');if(!el||e.target!==el)return
  const n=rows.findIndex(r=>r.node.id===el.dataset.id);if(n<0)return
  const row=rows[n],has=row.node.children.length>0,open=!collapsed.has(row.node.id)
  const go=(m:number)=>{e.preventDefault();if(rows[m])move(rows[m].node.id)}
  if(e.key==='ArrowDown')go(n+1)
  else if(e.key==='ArrowUp')go(n-1)
  else if(e.key==='Home')go(0)
  else if(e.key==='End')go(rows.length-1)
  else if(e.key==='ArrowRight'){e.preventDefault();if(has&&!open)toggle(row.node,true);else if(has)go(n+1)}
  else if(e.key==='ArrowLeft'){e.preventDefault();if(has&&open)toggle(row.node,false);else if(row.node.parent)move(row.node.parent.id)}
  else if(e.key==='Enter'){e.preventDefault();window.open(row.node.ref.url,'_blank','noopener,noreferrer')}
 }
 const focusable=rows.some(r=>r.node.id===focusId)?focusId:rows[0]?.node.id
 const setAll=(open:boolean)=>setCollapsed(open?new Set():new Set(parents.map(p=>p.id)))
 const options=(edge:'start'|'end')=><>
  <option value="">（なし）</option>
  {fields.filter(f=>f.dataType==='DATE').map(f=><option key={f.id} value={'date:'+f.id}>日付: {f.name}</option>)}
  {fields.filter(f=>f.dataType==='ITERATION').map(f=><option key={f.id} value={'iter:'+f.id}>Iteration「{f.name}」の{edge==='start'?'開始日':'最終日'}</option>)}</>
 const dayText=(r:Row)=>r.own.state==='bar'?`${r.own.start}〜${r.own.end}`:NOTE[r.own.state]
 const weekOffset=((7-((t.lo+3)%7))%7)*t.pxPerDay
 const info=<>Projectのissueを、GitHubのsub issue（親issue）の関係で木にして並べます。親がProject外のissueは、その親を灰色の行（Project外）として残し、子をたどれるようにします。バーは、上で選んだ開始日・終了日の日付フィールド（終了日は含む）から描きます。Iterationを選ぶと、開始日はIterationの初日、終了日はIterationの最終日を使います。開始か終了のどちらかが無いissueは、日付を推測せずバーを出さず、行に理由を示します。親の薄い帯は、子孫のバーの最小〜最大の範囲で、親自身の日付（濃いバー）とは別です。矢印は「ブロックされている（blocked by）」依存で、先行issueの終了から後続issueの開始へ引きます。後続の開始日が先行の終了日より前の場合は赤で警告します（同じ日は警告しません）。先行がProject外、または日付が足りない場合は矢印を引かず、行のバッジだけで示します。縦線は今日（Asia/Tokyo）です。同じ階層の並びは、開始が早い順（日付なしは後ろ）です。キーボード: 行を選んで↑↓で移動、→で展開、←で折り畳みまたは親へ、Enterでissueを新しいタブで開きます。</>
 return <div className="gantt" data-testid="gantt">
  <Title label="ガントチャート" info={info}>ガントチャート</Title>
  {note&&<p role="status" className="notice">{note}</p>}{error&&<p role="alert" className="alert">{error}</p>}
  {packet?.stale&&packet.warning&&<p role="status" className="sync-state" data-testid="gantt-stale">{packet.warning}</p>}
  {!packet&&!error&&<p role="status">読取中…</p>}
  {data&&<>
   <div className="filters gantt-controls">
    <label>開始日<select aria-label="開始日" value={startSrc} onChange={e=>pick('start',e.target.value)}>{options('start')}</select></label>
    <label>終了日<select aria-label="終了日" value={endSrc} onChange={e=>pick('end',e.target.value)}>{options('end')}</select></label>
    <button type="button" onClick={()=>setAll(true)}>すべて展開</button><button type="button" onClick={()=>setAll(false)}>すべて折り畳み</button>
   </div>
   {!fields.length&&<p className="alert" role="status">このProjectには日付（DATE）もIterationのフィールドがありません。バーは出せません。</p>}
   <p className="scope" data-testid="gantt-summary">issue {real.length}件{ghosts>0&&`（Project外の親 ${ghosts}件を灰色で表示）`} · バーあり {withBar}件 · 日付なし・不完全 {real.length-withBar}件（バーなし） · 依存 {edges.length}本（矢印 {drawn.length}本、矛盾 {conflicts.length}件）{data.omitted>0&&` · 除外 ${data.omitted}件（下書き・PR）`}{packet.syncedAt&&` · 同期: ${new Date(packet.syncedAt*1000).toLocaleString('ja-JP')}`}</p>
   {issues.some(i=>i.blockedByTotal>i.blockedBy.length)&&<p className="scope">一部のissueはblocked byが30件を超えるため、先頭30件のみ扱っています。</p>}
   {conflicts.length>0&&<details className="gantt-conflicts" open><summary role="status">⚠ 日付の矛盾 {conflicts.length}件（後続が先行の終了より前に開始）</summary><ul>{conflicts.map(e=><li key={e.from.id+e.to.id}><button type="button" onClick={()=>reveal(e.to)}>#{e.to.ref.number} {e.to.ref.title}</button> は開始 {lay.own.get(e.to.id)!.start}、先行 #{e.from.ref.number} は {lay.own.get(e.from.id)!.end} に終了</li>)}</ul></details>}
   {!rows.length?<p>Projectにissueがありません。</p>:
   <div className="gantt-scroll" ref={scroller} tabIndex={-1}>
    <div className="gantt-grid" style={{width:LEFT+t.width,height:HEAD+rows.length*ROW}}>
     <div className="g-head" style={{height:HEAD}}><div className="g-corner" style={{width:LEFT}}>issue（親→子）· 状態</div><div className="g-months" style={{width:t.width}}>{months(t).map(m=><span key={m.label} style={{left:m.x,width:m.w}}>{m.label}</span>)}</div></div>
     <div role="tree" aria-label="issueの階層" onKeyDown={onKey}>
     {rows.map((r,n)=>{
      const nd=r.node,iss=nd.issue,has=nd.children.length>0,open=!collapsed.has(nd.id),b=iss?.blockedBy.length||0
      const waiting=iss?(iss.blockedByTotal):0,blockingN=blocking.get(nd.id)||0,bad=conflictIds.has(nd.id)
      const label=`#${nd.ref.number} ${nd.ref.title}、${nd.external?'Project外':stateLabel[nd.ref.state]||nd.ref.state}、${dayText(r)}${waiting?`、先行${waiting}件`:''}${bad?'、日付の矛盾あり':''}`
      return <div key={nd.id} className={'g-row'+(nd.external?' ext':'')+(nd.ref.state==='CLOSED'?' closed':'')} role="treeitem" aria-level={r.depth+1} aria-expanded={has?open:undefined} aria-label={label} data-id={nd.id} data-state={r.own.state} tabIndex={nd.id===focusable?0:-1} onFocus={()=>setFocusId(nd.id)} style={{height:ROW}}>
       <div className="g-left" style={{width:LEFT,paddingLeft:6+r.depth*16}}>
        {has?<button type="button" tabIndex={-1} className="g-toggle" aria-label={(open?'折り畳む: ':'展開: ')+nd.ref.title} onClick={e=>{e.stopPropagation();toggle(nd,!open)}}>{open?'▾':'▸'}</button>:<span className="g-toggle"/>}
        <a href={nd.ref.url} target="_blank" rel="noreferrer" tabIndex={-1} className="g-num" title={nd.ref.repo}>#{nd.ref.number}</a>
        <span className="g-title" title={nd.ref.title}>{nd.ref.title}</span>
        {nd.external?<span className="g-chip">Project外</span>:<span className={'g-chip st-'+nd.ref.state.toLowerCase()}>{stateLabel[nd.ref.state]||nd.ref.state}</span>}
        {waiting>0&&<span className="g-chip dep" title={`先行（blocked by）: ${iss!.blockedBy.map(x=>'#'+x.number).join(', ')}${waiting>b?' ほか':''}`}>⛔{waiting}</span>}
        {blockingN>0&&<span className="g-chip dep" title="このissueを待っているissue">→{blockingN}</span>}
        {bad&&<span className="g-chip warn" title="日付の矛盾">⚠</span>}
        {r.own.state!=='bar'&&!nd.external&&<span className="g-note">{NOTE[r.own.state]}{r.own.state==='start-only'||r.own.state==='end-only'?`（${r.own.start||r.own.end}）`:''}</span>}
       </div>
       <div className="g-track" style={{width:t.width,backgroundSize:`${7*t.pxPerDay}px 100%`,backgroundPositionX:weekOffset}}>
        {r.span&&has&&<i className="g-span" style={{left:t.x(r.span.start),width:t.x(r.span.end)+t.pxPerDay-t.x(r.span.start)}} title={`子を含む期間 ${r.span.start}〜${r.span.end}`}/>}
        {r.own.state==='bar'&&<i className={'g-bar'+(bad?' bad':'')} style={{left:t.x(r.own.start!),width:t.x(r.own.end!)+t.pxPerDay-t.x(r.own.start!)}} title={`#${nd.ref.number} ${r.own.start}〜${r.own.end}`}/>}
       </div>
      </div>})}
     </div>
     <svg className="g-deps" aria-hidden="true" width={t.width} height={rows.length*ROW} style={{left:LEFT,top:HEAD}}>
      <defs>{[["ok","var(--gpi-muted)"],["conflict","var(--err,#dc2626)"]].map(([k,c])=><marker key={k} id={"g-arrow-"+k} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" style={{fill:c}}/></marker>)}</defs>
      <line className="g-today" x1={t.x(today)+t.pxPerDay/2} x2={t.x(today)+t.pxPerDay/2} y1={0} y2={rows.length*ROW}><title>今日 {today}</title></line>
      {drawn.map(e=>{
       const a=lay.own.get(e.from.id)!,c=lay.own.get(e.to.id)!,y1=index.get(e.from.id)!*ROW+ROW/2,y2=index.get(e.to.id)!*ROW+ROW/2
       const x1=t.x(a.end!)+t.pxPerDay,x2=t.x(c.start!)
       return <path key={e.from.id+'>'+e.to.id} className={'g-dep '+e.state} d={`M${x1},${y1} H${x1+6} V${y2} H${x2}`} markerEnd={`url(#g-arrow-${e.state})`}/>
      })}
     </svg>
    </div>
   </div>}
   {rows.length>0&&<p className="scope gantt-legend"><i className="g-bar"/> 自身の期間 <i className="g-span"/> 子を含む期間 <svg width="30" height="8" aria-hidden="true"><line x1="0" x2="30" y1="4" y2="4" className="g-dep ok"/></svg> 依存 <svg width="30" height="8" aria-hidden="true"><line x1="0" x2="30" y1="4" y2="4" className="g-dep conflict"/></svg> 日付の矛盾 <svg width="8" height="12" aria-hidden="true"><line x1="4" x2="4" y1="0" y2="12" className="g-today"/></svg> 今日</p>}
  </>}
 </div>
}
