import React,{useEffect,useMemo,useRef,useState} from 'react'
import {getRevalidated} from './sync'
import {Title} from './Info'
import {layout,flatten,dependencies,timeline,months,weeks,defaultSources,ancestors,todayJst,dayCount,clampZoom,ZOOM,NOTE,Issue,Field,Node,Row} from './ganttModel'
type Api={get(path:string):Promise<any>}
// Row height and column widths mirror the CSS in projects.css (Gantt section).
const ROW=28,HEAD=22,NAME=340,DATE=84,DAYS=52,PRED=200
const memory=new Map<string,any>() // last answer per project: the tab draws it at once while the backend revalidates
const storeKey=(id:string)=>'gh-projects-insights:gantt:'+id
const uiKey=(id:string)=>'gh-projects-insights:gantt-ui:'+id
const readChoice=(id:string)=>{try{return JSON.parse(localStorage.getItem(storeKey(id))||'null')||{}}catch{return {}}}
// UI state only (zoom, hidden columns, folded rows). Never sent anywhere.
type Ui={zoom:number;hide:boolean;collapsed:string[]}
const readUi=(id:string):Ui=>{try{const v=JSON.parse(localStorage.getItem(uiKey(id))||'null')||{};return {zoom:clampZoom(v.zoom),hide:v.hide===true,collapsed:Array.isArray(v.collapsed)?v.collapsed.filter((x:any)=>typeof x==='string'):[]}}catch{return {zoom:ZOOM.def,hide:false,collapsed:[]}}}
const stateLabel:Record<string,string>={OPEN:'OPEN',CLOSED:'CLOSED'}
const md=(iso:string)=>iso.slice(5).replace('-','/')

export default function Gantt({api,base,projectId,refresh}:{api:Api;base:string;projectId:string;refresh:number}){
 const [packet,setPacket]=useState<any>(memory.get(projectId)||null),[error,setError]=useState(''),[note,setNote]=useState('')
 const [choice,setChoice]=useState<{start?:string;end?:string}>(()=>readChoice(projectId))
 const [ui,setUi]=useState<Ui>(()=>readUi(projectId))
 const collapsed=useMemo(()=>new Set(ui.collapsed),[ui.collapsed]),[focusId,setFocusId]=useState('')
 const first=useRef(refresh),seq=useRef(0),wantFocus=useRef(false),scroller=useRef<HTMLDivElement>(null),tip=useRef<HTMLDivElement>(null)
 const patchUi=(p:Partial<Ui>)=>setUi(u=>{const n={...u,...p};try{localStorage.setItem(uiKey(projectId),JSON.stringify(n))}catch{}return n})
 useEffect(()=>{
  const n=++seq.current,alive=()=>n===seq.current
  setPacket(memory.get(projectId)||null);setError('');setNote('');setChoice(readChoice(projectId));setUi(readUi(projectId))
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
 const t=useMemo(()=>timeline(rows,today,ui.zoom),[rows,today,ui.zoom])
 const px=t.pxPerDay,LEFT=NAME+(ui.hide?0:2*DATE+DAYS+PRED)
 const index=new Map(rows.map((r,n)=>[r.node.id,n]))
 const conflicts=edges.filter(e=>e.state==='conflict'),conflictIds=new Set(conflicts.flatMap(e=>[e.from.id,e.to.id]))
 const drawn=edges.filter(e=>index.has(e.from.id)&&index.has(e.to.id)&&lay.own.get(e.from.id)!.state==='bar'&&lay.own.get(e.to.id)!.state==='bar')
 const real=[...lay.nodes.values()].filter(n=>!n.external),ghosts=lay.nodes.size-real.length
 const withBar=real.filter(n=>lay.own.get(n.id)!.state==='bar').length
 const parents=[...lay.nodes.values()].filter(n=>n.children.length)
 const allOpen=parents.every(p=>!collapsed.has(p.id))
 const total=useMemo(()=>{let s='',e='';for(const r of lay.roots){const v=lay.span.get(r.id);if(v){if(!s||v.start<s)s=v.start;if(!e||v.end>e)e=v.end}}return s&&e?{start:s,end:e}:null},[lay])
 const mon=useMemo(()=>months(t),[t]),wk=useMemo(()=>weeks(t),[t])
 const rowOf=(id:string)=>scroller.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
 useEffect(()=>{if(wantFocus.current){wantFocus.current=false;const el=rowOf(focusId);el?.focus();el?.scrollIntoView({block:'nearest',inline:'nearest'})}},[focusId,rows])
 const move=(id:string)=>{wantFocus.current=true;setFocusId(id)}
 const toggle=(n:Node,open:boolean)=>{const c=new Set(collapsed);if(open)c.delete(n.id);else c.add(n.id);patchUi({collapsed:[...c]})}
 const reveal=(n:Node)=>{const c=new Set(collapsed);ancestors(n).forEach(a=>c.delete(a.id));patchUi({collapsed:[...c]});move(n.id)}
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
 const setAll=(open:boolean)=>patchUi({collapsed:open?[]:parents.map(p=>p.id)})
 const options=(edge:'start'|'end')=><>
  <option value="">（なし）</option>
  {fields.filter(f=>f.dataType==='DATE').map(f=><option key={f.id} value={'date:'+f.id}>日付: {f.name}</option>)}
  {fields.filter(f=>f.dataType==='ITERATION').map(f=><option key={f.id} value={'iter:'+f.id}>Iteration「{f.name}」の{edge==='start'?'開始日':'最終日'}</option>)}</>
 const dayText=(r:Row)=>r.own.state==='bar'?`${r.own.start}〜${r.own.end}`:NOTE[r.own.state]
 const predText=(r:Row)=>{const i=r.node.issue;return i?i.blockedBy.map(x=>x.title).join('、')+(i.blockedByTotal>i.blockedBy.length?' ほか':''):''}
 // Hover tooltip is written straight into one element: a React state per mouse move would redraw every row.
 const showTip=(e:React.MouseEvent)=>{
  const el=tip.current;if(!el)return
  const id=(e.target as HTMLElement).closest<HTMLElement>('[data-bar]')?.dataset.bar
  const r=id!==undefined?rows[index.get(id)??-1]:undefined
  if(!r){el.style.display='none';return}
  const s=r.node.children.length&&r.span?r.span:r.own.state==='bar'?{start:r.own.start!,end:r.own.end!}:null
  const pred=predText(r)
  el.textContent=[`#${r.node.ref.number} ${r.node.ref.title}`,s?`${s.start}〜${s.end}（${dayCount(s.start,s.end)}日）${r.node.children.length?' 子孫の期間':''}`:'',
   r.node.children.length&&r.own.state==='bar'?`自身の日付 ${r.own.start}〜${r.own.end}`:'',r.own.tentative?'Iterationの期間から求めた未確定の期間':'',r.node.ref.state==='CLOSED'?'CLOSED':'',pred?`先行: ${pred}`:''].filter(Boolean).join('\n')
  el.style.display='block';el.style.left=Math.min(e.clientX+14,window.innerWidth-320)+'px';el.style.top=(e.clientY+16)+'px'
 }
 // Drag on an empty part of the chart scrolls sideways.
 const pan=(e:React.MouseEvent)=>{
  const el=scroller.current,tg=e.target as HTMLElement
  if(e.button!==0||!el||!tg.closest('.g-track')||tg.closest('a,button'))return
  e.preventDefault()
  const x0=e.clientX,s0=el.scrollLeft;el.classList.add('panning')
  const mv=(m:MouseEvent)=>{el.scrollLeft=s0-(m.clientX-x0)}
  const up=()=>{el.classList.remove('panning');window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up)}
  window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up)
 }
 const info=<>Projectのissueを、GitHubのsub issue（親issue）の関係で木にして並べます。親がProject外のissueは、その親を灰色の行（Project外）として残し、子をたどれるようにします。バーは、上で選んだ開始日・終了日の日付フィールド（終了日は含む）から描きます。Iterationを選ぶと、開始日はIterationの初日、終了日はIterationの最終日を使います。その場合のバーは斜線（未確定）です。Iterationの期間は個々のissueの予定ではなく枠なので、確定した日付とは区別しています。開始か終了のどちらかが無いissueは、日付を推測せずバーを出さず、行に理由を示します。親（sub issueを持つissue）は、両端に爪のある黒い要約バーで、子孫のバーの最小〜最大の範囲です。親自身の日付が要約と違う場合は、その下に細い青線で示します。CLOSEDのissueは、薄いバー、✓付きのラベル、取り消し線で示します。矢印は「ブロックされている（blocked by）」依存で、先行issueの終了から後続issueの開始へ引きます。後続の開始日が先行の終了日より前の場合は赤で警告します（同じ日は警告しません）。先行がProject外、または日付が足りない場合は矢印を引かず、「先行タスク」列に名前だけを示します。縦線は今日（Asia/Tokyo）です。同じ階層の並びは、開始が早い順（日付なしは後ろ）です。表示は読み取り専用で、GitHubへは何も書き込みません。操作: 見出しの◀/▶で日付などの列を隠す、▼/▶で全行の開閉、ズームで1日あたりの幅を変更、チャートの空き部分をドラッグで横スクロール、バーをクリックでissueを開く。キーボード: 行を選んで↑↓で移動、→で展開、←で折り畳みまたは親へ、Enterでissueを新しいタブで開きます。</>
 const H2=2*HEAD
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
    <label className="g-zoom">ズーム（{px}px/日）<input type="range" aria-label="ズーム" min={ZOOM.min} max={ZOOM.max} step={1} value={px} onChange={e=>patchUi({zoom:clampZoom(e.target.value)})}/></label>
   </div>
   {!fields.length&&<p className="alert" role="status">このProjectには日付（DATE）もIterationのフィールドがありません。バーは出せません。</p>}
   <p className="scope" data-testid="gantt-summary">issue {real.length}件{ghosts>0&&`（Project外の親 ${ghosts}件を灰色で表示）`} · バーあり {withBar}件 · 日付なし・不完全 {real.length-withBar}件（バーなし） · 依存 {edges.length}本（矢印 {drawn.length}本、矛盾 {conflicts.length}件）{data.omitted>0&&` · 除外 ${data.omitted}件（下書き・PR）`}{packet.syncedAt&&` · 同期: ${new Date(packet.syncedAt*1000).toLocaleString('ja-JP')}`}</p>
   {issues.some(i=>i.blockedByTotal>i.blockedBy.length)&&<p className="scope">一部のissueはblocked byが30件を超えるため、先頭30件のみ扱っています。</p>}
   {conflicts.length>0&&<details className="gantt-conflicts" open><summary role="status">⚠ 日付の矛盾 {conflicts.length}件（後続が先行の終了より前に開始）</summary><ul>{conflicts.map(e=><li key={e.from.id+e.to.id}><button type="button" onClick={()=>reveal(e.to)}>#{e.to.ref.number} {e.to.ref.title}</button> は開始 {lay.own.get(e.to.id)!.start}、先行 #{e.from.ref.number} は {lay.own.get(e.from.id)!.end} に終了</li>)}</ul></details>}
   {!rows.length?<p>Projectにissueがありません。</p>:
   <div className="gantt-scroll" ref={scroller} tabIndex={-1} onMouseDown={pan} onMouseMove={showTip} onMouseLeave={()=>{if(tip.current)tip.current.style.display='none'}} onScroll={()=>{if(tip.current)tip.current.style.display='none'}}>
    <div className="gantt-grid" style={{width:LEFT+t.width,height:H2+rows.length*ROW,'--g-left':LEFT+'px'} as React.CSSProperties}>
     <div className="g-head" style={{height:H2}}>
      <div className="g-corner" style={{width:LEFT}}>
       <div className="g-hrow" style={{height:HEAD}}><div className="g-c g-name" style={{width:NAME}}><span style={{flex:1}}>タスク名（親→子）</span><button type="button" className="g-mini" aria-expanded={!ui.hide} aria-label={ui.hide?'日付・先行タスクの列を表示':'日付・先行タスクの列を隠す'} onClick={()=>patchUi({hide:!ui.hide})}>{ui.hide?'▶':'◀'}</button></div>
        {!ui.hide&&<><div className="g-c g-d" style={{width:DATE}}>開始</div><div className="g-c g-d" style={{width:DATE}}>終了</div><div className="g-c g-n" style={{width:DAYS}}>日数</div><div className="g-c g-p" style={{width:PRED}}>先行タスク</div></>}</div>
       <div className="g-hrow" style={{height:HEAD}}><div className="g-c g-name" style={{width:NAME}}><button type="button" className="g-mini" aria-label="全行の開閉" title="すべて展開/折り畳み" onClick={()=>setAll(!allOpen)}>{allOpen?'▼':'▶'}</button><span className="g-hint">全体</span></div>
        {!ui.hide&&<><div className="g-c g-d" style={{width:DATE}}>{total?.start||'—'}</div><div className="g-c g-d" style={{width:DATE}}>{total?.end||'—'}</div><div className="g-c g-n" style={{width:DAYS}}>{total?dayCount(total.start,total.end)+'日':''}</div><div className="g-c g-p" style={{width:PRED}}/></>}</div>
      </div>
      <div className="g-timebar" style={{width:t.width}}>
       <div className="g-tl" style={{height:HEAD}}>{mon.map(m=><span key={m.label} style={{left:m.x,width:m.w}}>{m.label}</span>)}</div>
       <div className="g-tl w" style={{height:HEAD}}>{wk.map(w=><span key={w.x} style={{left:w.x,width:w.w}}>{px>=5?w.label:''}</span>)}</div>
      </div>
     </div>
     <div className="g-lines" aria-hidden="true" style={{left:LEFT,top:H2,width:t.width,height:rows.length*ROW}}>
      {wk.map(w=><i key={w.x} style={{left:w.x}}/>)}{mon.map(m=><i key={m.x} className="m" style={{left:m.x}}/>)}
     </div>
     <div role="tree" aria-label="issueの階層" onKeyDown={onKey}>
     {rows.map((r,n)=>{
      const nd=r.node,iss=nd.issue,has=nd.children.length>0,open=!collapsed.has(nd.id)
      const waiting=iss?iss.blockedByTotal:0,bad=conflictIds.has(nd.id),closed=nd.ref.state==='CLOSED'
      const label=`#${nd.ref.number} ${nd.ref.title}、${nd.external?'Project外':stateLabel[nd.ref.state]||nd.ref.state}、${dayText(r)}${waiting?`、先行${waiting}件`:''}${bad?'、日付の矛盾あり':''}`
      const shown=has&&r.span?r.span:r.own.state==='bar'?{start:r.own.start!,end:r.own.end!}:null
      const sumL=r.span?t.x(r.span.start):0,sumW=r.span?(dayCount(r.span.start,r.span.end))*px:0
      const ownDiffers=r.own.state==='bar'&&(!has||!r.span||r.span.start!==r.own.start||r.span.end!==r.own.end)
      const pred=predText(r)
      return <div key={nd.id} className={'g-row'+(nd.external?' ext':'')+(closed?' closed':'')+(has?' parent':'')} role="treeitem" aria-level={r.depth+1} aria-expanded={has?open:undefined} aria-label={label} data-id={nd.id} data-state={r.own.state} tabIndex={nd.id===focusable?0:-1} onFocus={()=>setFocusId(nd.id)} style={{height:ROW}}>
       <div className="g-left" style={{width:LEFT}}>
        <div className="g-c g-name" style={{width:NAME,paddingLeft:6+r.depth*16}}>
         {has?<button type="button" tabIndex={-1} className="g-toggle" aria-label={(open?'折り畳む: ':'展開: ')+nd.ref.title} onClick={e=>{e.stopPropagation();toggle(nd,!open)}}>{open?'▾':'▸'}</button>:<span className="g-toggle"/>}
         <a href={nd.ref.url} target="_blank" rel="noreferrer" tabIndex={-1} className="g-num" title={nd.ref.repo}>#{nd.ref.number}</a>
         <span className="g-title" title={nd.ref.title}>{nd.ref.title}</span>
         {nd.external&&<span className="g-chip">Project外</span>}{closed&&<span className="g-chip st-closed">CLOSED</span>}
         {bad&&<span className="g-chip warn" title="日付の矛盾">⚠</span>}
         {r.own.state!=='bar'&&!nd.external&&!(has&&r.span)&&<span className="g-note">{NOTE[r.own.state]}{r.own.state==='start-only'||r.own.state==='end-only'?`（${r.own.start||r.own.end}）`:''}</span>}
        </div>
        {!ui.hide&&<>
         <div className="g-c g-d" style={{width:DATE}}>{shown?shown.start:r.own.start||'—'}</div>
         <div className="g-c g-d" style={{width:DATE}}>{shown?shown.end:r.own.end||'—'}</div>
         <div className="g-c g-n" style={{width:DAYS}}>{shown?dayCount(shown.start,shown.end)+'日':''}</div>
         <div className="g-c g-p" style={{width:PRED}} title={pred}>{pred}</div></>}
       </div>
       <div className="g-track" style={{width:t.width}}>
        {has&&r.span&&<a className="g-sum" data-bar={nd.id} href={nd.ref.url} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true" style={{left:sumL,width:sumW}}><span className="g-label">{md(r.span.start)}〜{md(r.span.end)}</span></a>}
        {ownDiffers&&<a className={'g-bar'+(has?' slim':'')+(r.own.tentative?' tentative':'')+(bad?' bad':'')} data-bar={has?undefined:nd.id} href={nd.ref.url} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true" style={{left:t.x(r.own.start!),width:dayCount(r.own.start!,r.own.end!)*px}}>
         {!has&&<span className="g-label">{closed?'✓ ':''}{nd.ref.title} {md(r.own.start!)}〜{md(r.own.end!)}</span>}</a>}
       </div>
      </div>})}
     </div>
     <svg className="g-deps" aria-hidden="true" width={t.width} height={rows.length*ROW} style={{left:LEFT,top:H2}}>
      <defs>{[["ok","var(--gpi-muted)"],["conflict","var(--err,#dc2626)"]].map(([k,c])=><marker key={k} id={"g-arrow-"+k} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" style={{fill:c}}/></marker>)}</defs>
      <line className="g-today" x1={t.x(today)+px/2} x2={t.x(today)+px/2} y1={0} y2={rows.length*ROW}><title>今日 {today}</title></line>
      {drawn.map(e=>{
       const a=lay.own.get(e.from.id)!,c=lay.own.get(e.to.id)!,y1=index.get(e.from.id)!*ROW+ROW/2,y2=index.get(e.to.id)!*ROW+ROW/2
       const x1=t.x(a.end!)+px,x2=t.x(c.start!)
       // MS Project style: out of the predecessor's end, down/up, into the successor's start. When the successor starts too close (or before), go around via the row boundary.
       const d=x2>=x1+10?`M${x1},${y1} H${x1+6} V${y2} H${x2-1}`:`M${x1},${y1} H${x1+6} V${y1+(y2>y1?ROW/2:-ROW/2)} H${x2-8} V${y2} H${x2-1}`
       return <path key={e.from.id+'>'+e.to.id} className={'g-dep '+e.state} d={d} markerEnd={`url(#g-arrow-${e.state})`}/>
      })}
     </svg>
    </div>
   </div>}
   <div ref={tip} className="g-tip" role="presentation"/>
   {rows.length>0&&<p className="scope gantt-legend"><i className="g-bar"/> 期間（DATE） <i className="g-bar tentative"/> 未確定（Iterationの期間） <i className="g-sum"/> 親（子孫の範囲） <i className="g-bar slim"/> 親自身の日付 <span className="g-closed">✓ CLOSED（薄い・取り消し線）</span> <svg width="30" height="8" aria-hidden="true"><line x1="0" x2="30" y1="4" y2="4" className="g-dep ok"/></svg> 依存 <svg width="30" height="8" aria-hidden="true"><line x1="0" x2="30" y1="4" y2="4" className="g-dep conflict"/></svg> 日付の矛盾 <svg width="8" height="12" aria-hidden="true"><line x1="4" x2="4" y1="0" y2="12" className="g-today"/></svg> 今日</p>}
  </>}
 </div>
}
