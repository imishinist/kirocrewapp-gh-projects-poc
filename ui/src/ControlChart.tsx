import React,{useEffect,useMemo,useRef,useState} from 'react'
import {getRevalidated} from './sync'
import {Title} from './Info'
import {CIssue,CREATED,RANGES,MIN_SAMPLES,WINDOW,DAY,compute,defaults,fmtDays,jstDate,niceMax} from './controlModel'
type Api={get(path:string):Promise<any>}
const memory=new Map<string,any>() // last answer per project: the card draws it at once while the backend revalidates
const storeKey=(id:string)=>'gh-projects-insights:control:'+id
const readChoice=(id:string)=>{try{return JSON.parse(localStorage.getItem(storeKey(id))||'null')||{}}catch{return {}}}
const W=960,H=380,L=52,R=16,T=16,B=34,LANE=300
const open=(url:string)=>window.open(url,'_blank','noopener,noreferrer')

type Hot={x:number;y:number;text:string}
export default function ControlChart({api,base,projectId,refresh}:{api:Api;base:string;projectId:string;refresh:number}){
 const [packet,setPacket]=useState<any>(memory.get(projectId)||null),[error,setError]=useState(''),[note,setNote]=useState('')
 const [choice,setChoice]=useState<{start?:string;end?:string;range?:string;scope?:string}>(()=>readChoice(projectId)),[hot,setHot]=useState<Hot|null>(null)
 const first=useRef(refresh),seq=useRef(0)
 useEffect(()=>{
  const n=++seq.current,alive=()=>n===seq.current
  setPacket(memory.get(projectId)||null);setError('');setNote('');setChoice(readChoice(projectId))
  const url=`${base}/control?id=${encodeURIComponent(projectId)}${refresh!==first.current?'&refresh=1':''}`
  getRevalidated(u=>api.get(u),url,{alive,onStale:r=>{if(alive())setPacket(r)},onSyncing:s=>{if(alive())setNote(`GitHubからStatus変更の履歴を同期中です（${s}秒経過）。完了すると自動で表示します。`)}})
   .then(r=>{if(alive()&&r&&!r.syncing){memory.set(projectId,r);setPacket(r)}}).catch(e=>{if(alive())setError(String(e))}).finally(()=>{if(alive())setNote('')})
  return()=>{seq.current++}
 },[projectId,refresh])
 const data=packet?.data,statuses:string[]=data?.statuses||[],all:CIssue[]=data?.issues||[]
 const def=defaults(statuses)
 const startKey=choice.start===CREATED||(choice.start&&statuses.includes(choice.start))?choice.start!:def.start
 const endKey=choice.end&&statuses.includes(choice.end)?choice.end:def.end
 const range=RANGES.find(r=>r.key===choice.range)||RANGES[1]
 const scopes=useMemo(()=>({epics:[...new Set(all.map(i=>i.epic).filter(Boolean) as string[])].sort(),milestones:[...new Set(all.map(i=>i.milestone).filter(Boolean) as string[])].sort()}),[data])
 const scope=choice.scope&&(choice.scope.startsWith('epic:')&&scopes.epics.includes(choice.scope.slice(5))||choice.scope.startsWith('ms:')&&scopes.milestones.includes(choice.scope.slice(3)))?choice.scope:''
 const issues=useMemo(()=>!scope?all:scope.startsWith('epic:')?all.filter(i=>i.epic===scope.slice(5)):all.filter(i=>i.milestone===scope.slice(3)),[data,scope])
 const now=data?.now?Date.parse(data.now):Date.now() // a fixture pins "now"; real data never carries it
 const res=useMemo(()=>compute(issues,statuses,startKey,endKey,now,range.days),[data,scope,startKey,endKey,range.key,now])
 const pick=(key:string,v:string)=>{const next={...choice,[key]:v};setChoice(next);setHot(null);try{localStorage.setItem(storeKey(projectId),JSON.stringify(next))}catch{}}
 const startLabel=startKey===CREATED?'issue作成':`「${startKey}」に最初に入った時刻`
 const defText=`${startLabel} → 「${endKey}」に最後に入った時刻`
 const leadTime=startKey===CREATED
 const info=<>完了issueのサイクルタイム（日）を完了日に対して描きます。停滞は、進行中の経過日数が平均＋1標準偏差を超えたものです。詳細は「計算方法」。</>
 const detail=<>時刻はGitHubのProject Status変更履歴（ProjectV2ItemStatusChangedEvent）から取り、開始・終了のStatusは上で選べます。線は平均、帯は±1標準偏差、点線は直近{WINDOW}件の移動平均です。進行中の経過日数が平均＋1標準偏差を超えると停滞（▲）です。完了が{MIN_SAMPLES}件未満の間は平均・帯・停滞の判定を出しません（標準偏差は標本標準偏差）。「issue作成」を開始に選ぶと待ち時間を含むリードタイムです。開始Statusを経由せず完了したissue、Status履歴が無いissueは時刻を推測せず除外し、件数を示します。終了は、終了Statusに最後に入った時刻（再オープンは最後を採用）。開始時刻は、一度入ったStatusへ戻っても最初の時刻です。進行中は、開始Statusに入り終了Statusに未到達のOPENのissueで、経過日数は今日から開始時刻までです。Status名の一致で判定するため、名称変更前の履歴は拾えません。点はホバー・フォーカスで詳細、クリック（Enter）でissueを開きます。</>

 const x0=useMemo(()=>{
  if(range.days)return now-range.days*DAY
  return res.done.length?res.done[0].end-DAY:now-30*DAY
 },[res,range.key,now])
 const hasLane=res.aging.length>0,plotR=W-R-(hasLane?LANE:0)
 const maxY=niceMax(Math.max(1,...res.done.map(d=>d.days),...res.aging.map(a=>a.days),res.stats?res.stats.mean+res.stats.sd:0)*1.05)
 const sx=(t:number)=>L+(t-x0)/(now-x0||1)*(plotR-L-8),sy=(d:number)=>T+(1-d/maxY)*(H-T-B)
 const laneX=(k:number)=>plotR+22+(k%9)*((LANE-40)/9),laneY=(d:number)=>sy(d)
 const ticks=[0,1,2,3,4].map(k=>maxY*k/4)
 const xticks=useMemo(()=>{const n=5;return Array.from({length:n+1},(_,k)=>x0+(now-x0)*k/n)},[x0,now])
 const show=(x:number,y:number,text:string)=>setHot({x,y,text})
 const point=(key:string,x:number,y:number,label:string,url:string,shape:React.ReactNode)=>
  <g key={key} className="cc-pt" role="link" tabIndex={0} aria-label={label} onMouseEnter={()=>show(x,y,label)} onMouseLeave={()=>setHot(null)} onFocus={()=>show(x,y,label)} onBlur={()=>setHot(null)} onClick={()=>open(url)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();open(url)}}}>
   <circle className="cc-hit" cx={x} cy={y} r={11}/>{shape}</g>
 const st=res.stats
 const band=st&&<rect className="cc-band" x={L} width={plotR-L-8} y={sy(st.mean+st.sd)} height={Math.max(0,sy(Math.max(0,st.mean-st.sd))-sy(st.mean+st.sd))}/>
 const stagnant=res.aging.filter(a=>a.stagnant)
 const excluded=[res.noStart?`開始Statusを経由していない完了 ${res.noStart}件`:'',res.noEnd?`終了Statusに入った記録が無い ${res.noEnd}件`:'',res.noStartOpen?`開始時刻が不明な進行中 ${res.noStartOpen}件`:''].filter(Boolean)
 return <section className="control-chart" data-testid="control-chart" data-panel="control">
  <Title label="コントロールチャート" info={info}>コントロールチャート</Title>
  {error&&<p role="alert" className="error">{error}</p>}
  {note&&<p role="status" className="notice" data-testid="control-syncing">{note}</p>}
  {packet?.stale&&packet.warning&&<p role="status" className="notice" data-testid="control-stale">{packet.warning}</p>}
  {!data&&!error&&!note&&<p role="status">読込中…</p>}
  {data&&<>
   <div className="filters control-filters">
    <label>開始<select aria-label="開始" value={startKey} onChange={e=>pick('start',e.target.value)}><option value={CREATED}>issue作成（リードタイム）</option>{statuses.filter(s=>statuses.indexOf(s)<statuses.indexOf(endKey)).map(s=><option key={s} value={s}>「{s}」に入った時刻</option>)}</select></label>
    <label>終了<select aria-label="終了" value={endKey} onChange={e=>pick('end',e.target.value)}>{statuses.filter(s=>startKey===CREATED||statuses.indexOf(s)>statuses.indexOf(startKey)).map(s=><option key={s} value={s}>「{s}」に入った時刻</option>)}</select></label>
    <label>期間<select aria-label="期間" value={range.key} onChange={e=>pick('range',e.target.value)}>{RANGES.map(r=><option key={r.key} value={r.key}>{r.key==='all'?r.label:`直近${r.label}`}</option>)}</select></label>
    {(scopes.epics.length>0||scopes.milestones.length>0)&&<label>絞り込み<select aria-label="絞り込み" value={scope} onChange={e=>pick('scope',e.target.value)}><option value="">Project全体</option>
     {scopes.epics.length>0&&<optgroup label="epic">{scopes.epics.map(e=><option key={e} value={'epic:'+e}>{e}</option>)}</optgroup>}
     {scopes.milestones.length>0&&<optgroup label="マイルストーン">{scopes.milestones.map(e=><option key={e} value={'ms:'+e}>{e}</option>)}</optgroup>}</select></label>}
   </div>
   <p className="scope" data-testid="control-definition">測定: {defText}{leadTime&&'（待ち時間を含むリードタイム）'} · 完了 {res.done.length}件{st&&<> · 平均 {fmtDays(st.mean)}日 · 標準偏差 {fmtDays(st.sd)}日 · 停滞のしきい値 {fmtDays(st.threshold)}日</>} · 進行中 {res.aging.length}件{st&&<> · 停滞 <strong data-testid="control-stagnant-count">{stagnant.length}</strong>件</>}</p>
   <details className="scope"><summary>計算方法</summary><p>{detail}</p></details>
   {res.reason&&<p className="notice" data-testid="control-reason">{res.reason}</p>}
   {excluded.length>0&&<p className="scope" data-testid="control-excluded">除外（時刻を推測しません）: {excluded.join(' / ')}</p>}
   {!statuses.length?<p>ProjectにStatusフィールドの選択肢が見つかりません。設定のStatusフィールドを確認してください。</p>:
   !res.done.length&&!res.aging.length?<p data-testid="control-empty">表示できるissueがありません。{all.some(i=>i.events.length)?'選択した期間・範囲に、開始と終了の時刻が揃った完了issueが無いか、進行中のissueがありません。':'Status変更の履歴を持つissueがありません。'}</p>:
   <div className="cc-wrap">
    <svg className="cc" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`コントロールチャート。完了${res.done.length}件、進行中${res.aging.length}件${st?`、停滞${stagnant.length}件`:''}`}>
     {ticks.map(v=><g key={v}><line className="cc-grid" x1={L} x2={plotR-8} y1={sy(v)} y2={sy(v)}/><text className="cc-axis" x={L-6} y={sy(v)+4} textAnchor="end">{Math.round(v*10)/10}</text></g>)}
     {xticks.map((t,k)=><text key={k} className="cc-axis" x={sx(t)} y={H-B+16} textAnchor={k===0?'start':k===xticks.length-1?'end':'middle'}>{jstDate(t).slice(5)}</text>)}
     <text className="cc-axis" x={L} y={T-4}>日</text>
     {band}
     {st&&<><line className="cc-mean" x1={L} x2={plotR-8} y1={sy(st.mean)} y2={sy(st.mean)}><title>平均 {fmtDays(st.mean)}日</title></line>
      <line className="cc-threshold" x1={L} x2={hasLane?W-R:plotR-8} y1={sy(st.threshold)} y2={sy(st.threshold)}><title>停滞のしきい値（平均＋1標準偏差）{fmtDays(st.threshold)}日</title></line>
      <text className="cc-axis" x={plotR-12} y={sy(st.threshold)-4} textAnchor="end">停滞しきい値 {fmtDays(st.threshold)}日</text></>}
     {res.average.length>1&&<polyline className="cc-avg" points={res.average.map(p=>`${sx(p.end)},${sy(p.days)}`).join(' ')}/>}
     {hasLane&&<><line className="cc-divider" x1={plotR} x2={plotR} y1={T} y2={H-B}/><text className="cc-axis" x={plotR+8} y={H-B+16}>進行中（今日 {jstDate(now).slice(5)}）</text></>}
     {res.done.map(d=>point('d'+d.issue.id,sx(d.end),sy(d.days),`#${d.issue.number} ${d.issue.title}、サイクルタイム${fmtDays(d.days)}日、完了 ${jstDate(d.end)}`,d.issue.url,<circle className="cc-done" cx={sx(d.end)} cy={sy(d.days)} r={4.5}/>))}
     {res.aging.map((a,k)=>{const x=laneX(k),y=laneY(a.days),label=`#${a.issue.number} ${a.issue.title}、進行中${a.issue.status?`（${a.issue.status}）`:''}、経過${fmtDays(a.days)}日、開始 ${jstDate(a.start)}${a.stagnant?'、停滞':''}`
      return point('a'+a.issue.id,x,y,label,a.issue.url,a.stagnant?<><path className="cc-stag" d={`M${x},${y-7} L${x+7},${y+6} L${x-7},${y+6} Z`}/><text className="cc-stag-label" x={x+9} y={y+4}>#{a.issue.number}</text></>:<path className="cc-aging" d={`M${x},${y-5.5} L${x+5.5},${y} L${x},${y+5.5} L${x-5.5},${y} Z`}/>)})}
    </svg>
    {hot&&<div className="cc-tip" role="tooltip" style={{left:`${hot.x/W*100}%`,top:`${hot.y/H*100}%`,transform:hot.x>W*0.6?'translate(-100%,-120%)':'translate(0,-120%)'}}>{hot.text}</div>}
   </div>}
   <p className="scope cc-legend" aria-hidden="true"><svg width="12" height="12"><circle className="cc-done" cx="6" cy="6" r="4.5"/></svg> 完了 <svg width="12" height="12"><path className="cc-aging" d="M6,0.5 L11.5,6 L6,11.5 L0.5,6 Z"/></svg> 進行中 <svg width="14" height="12"><path className="cc-stag" d="M7,0.5 L13.5,11.5 L0.5,11.5 Z"/></svg> 停滞 <svg width="26" height="8"><line className="cc-mean" x1="0" x2="26" y1="4" y2="4"/></svg> 平均 <svg width="26" height="8"><line className="cc-avg" x1="0" x2="26" y1="4" y2="4"/></svg> 移動平均（{WINDOW}件） <svg width="26" height="10"><rect className="cc-band" x="0" y="1" width="26" height="8"/></svg> ±1標準偏差 <svg width="26" height="8"><line className="cc-threshold" x1="0" x2="26" y1="4" y2="4"/></svg> 停滞しきい値</p>
   {res.aging.length>0&&<details className="cc-aging-list" open={stagnant.length>0}><summary>進行中のissue（経過日数の長い順 · 停滞 {st?stagnant.length+'件':'判定なし'}）</summary><div className="roadscroll"><table><thead><tr><th>issue</th><th>Status</th><th>開始</th><th>経過日数</th><th>判定</th></tr></thead><tbody>
    {res.aging.slice(0,50).map(a=><tr key={a.issue.id} data-stagnant={a.stagnant||undefined}><td><a href={a.issue.url} target="_blank" rel="noreferrer">#{a.issue.number}</a> {a.issue.title}</td><td>{a.issue.status||'—'}</td><td>{jstDate(a.start)}</td><td>{fmtDays(a.days)}日</td><td>{a.stagnant?<strong>▲ 停滞</strong>:st?'—':'判定なし'}</td></tr>)}</tbody></table>{res.aging.length>50&&<p className="scope">上位50件のみ表示（全{res.aging.length}件）。</p>}</div></details>}
  </>}
 </section>
}
