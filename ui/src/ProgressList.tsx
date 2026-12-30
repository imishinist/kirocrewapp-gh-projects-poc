import React,{useState} from 'react'
import {Title} from './Info'
import {sortRows,nextSort,STATUS,deadlineText,Sort,SortKey} from './progress'
type Kind='epic'|'release'|'group'
const KINDS:{kind:Kind;label:string}[]=[{kind:'epic',label:'epic'},{kind:'release',label:'リリース（マイルストーン）'},{kind:'group',label:'epic group'}]
const SETUP:Record<string,string>={
 epicField:'設定でepicフィールドを選ぶと、全epicの進捗をここに一覧します。',
 groups:'設定でepic groupを作成すると、全groupの進捗をここに一覧します。',
 milestoneRepo:'設定でマイルストーンのrepoを選ぶと、全マイルストーンの進捗をここに一覧します。'}
const EMPTY:Record<Kind,string>={epic:'epicがありません。',release:'このrepoにマイルストーンがありません。',group:'epic groupがありません。'}
const COLUMNS:{key:SortKey;label:string}[]=[{key:'name',label:'名前'},{key:'status',label:'状態'},{key:'percent',label:'進捗'},{key:'remaining',label:'残り'},{key:'forecast',label:'完了予測'}]
export default function ProgressList({progress,unit,selected,disabled,loading,onSelect,onSettings}:{progress:any;unit:string;selected:Record<Kind,string>;disabled:boolean;loading:boolean;onSelect:(kind:Kind,key:string)=>void;onSettings:()=>void}){
 const [kind,setKind]=useState<Kind>('epic'),[sort,setSort]=useState<Sort>(null)
 const info=<>epic・リリース・epic groupごとに、全要素の進捗を並べます。数字は下の詳細カードと同じ計算で、全体は現在のスコープのissueの作成日から再構成します（過去の割当変更・除外は不明）。この一覧はIterationで区切らず全期間の合計で、詳細のバーンダウンだけが現在のIterationまでです。完了予測は直近28日の完了ペースでの単純外挿（営業日換算）で、今後全体が増えない前提です。完了履歴のないissueがあると予測しません。並びは、epicが設定の並び順、epic groupが設定の順、リリースが期限順（期限なしは末尾）で、列の見出しを押すと並べ替え、もう一度で逆順、もう一度で元の順です。行を押すと、下の詳細カードでその要素を選びます。</>
 const data=progress?.[kind],rows=data?sortRows(data.rows,sort):[]
 const keys=KINDS.map(k=>k.kind)
 const move=(e:React.KeyboardEvent,n:number)=>{const d=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;if(!d)return;e.preventDefault();const next=keys[(n+d+keys.length)%keys.length];setKind(next);setSort(null);requestAnimationFrame(()=>document.getElementById('progress-tab-'+next)?.focus())}
 return <><Title label="進捗一覧" info={info}>進捗一覧（全要素）</Title>{loading&&<span className="panel-status" role="status">更新中… 前の値を表示</span>}
 <div role="tablist" aria-label="一覧の種類" className="progress-tabs">{KINDS.map((k,n)=><button key={k.kind} id={'progress-tab-'+k.kind} role="tab" type="button" aria-selected={kind===k.kind} aria-controls="progress-panel" tabIndex={kind===k.kind?0:-1} onKeyDown={e=>move(e,n)} onClick={()=>{setKind(k.kind);setSort(null)}}>{k.label}{progress?.[k.kind]&&!progress[k.kind].setup?`（${progress[k.kind].rows.length}）`:''}</button>)}</div>
 <div id="progress-panel" role="tabpanel" aria-labelledby={'progress-tab-'+kind}>
 {!progress?<p>読取中…</p>:data.setup?<p>{SETUP[data.setup]} <button type="button" onClick={onSettings}>設定を開く</button></p>:!rows.length?<p>{EMPTY[kind]}</p>:<div className="progress-scroll" tabIndex={0} role="region" aria-label={`${KINDS.find(k=>k.kind===kind)!.label}の進捗`}><table className="progress-table"><caption className="sr-only">{KINDS.find(k=>k.kind===kind)!.label}の進捗一覧。名前を押すと詳細カードで選びます。単位: {unit}</caption><thead><tr>{COLUMNS.map(c=><th key={c.key} scope="col" aria-sort={sort?.key===c.key?(sort.dir==='asc'?'ascending':'descending'):undefined}><button type="button" className="sort" onClick={()=>setSort(nextSort(sort,c.key))}>{c.key==='percent'?`完了 / 全体（${unit}）`:c.label}{sort?.key===c.key?(sort.dir==='asc'?' ▲':' ▼'):''}</button></th>)}</tr></thead>
 <tbody>{rows.map((r:any)=>{const here=selected[kind]===r.key,dl=deadlineText(r);return <tr key={r.key} data-key={r.key} data-status={r.status} aria-current={here?'true':undefined} className={here?'selected':undefined} onClick={()=>!disabled&&onSelect(kind,r.key)}>
  <th scope="row"><button type="button" className="row-pick" disabled={disabled} aria-label={`${r.name}を詳細カードで開く`} onClick={e=>{e.stopPropagation();onSelect(kind,r.key)}}>{r.name}</button>{r.state==='CLOSED'&&<small> クローズ済み</small>}{here&&<small className="here"> ● 詳細で表示中</small>}{kind==='group'&&<small className="members">{r.epics.join(' / ')}</small>}</th>
  <td className="status">{STATUS[r.status]}</td>
  <td className="bar-cell">{r.total&&r.percent!==null?<><progress value={r.done} max={r.total} aria-label={`${r.name}の進捗`}/><span className="pct">{r.percent}%</span><small>{r.done} / {r.total}</small></>:r.status!=='empty'?<small>{r.missingNumeric>0?'既知分 ':''}{r.done} / {r.total}</small>:'—'}{r.missingNumeric>0&&<small>数値不足 {r.missingNumeric}件</small>}</td>
  <td>{r.status==='empty'?'—':r.remaining}{r.missingNumeric>0?'（既知分）':''}</td>
  <td className="forecast">{r.status==='empty'?'—':r.status==='done'?'完了済み':r.forecast.date?<>{r.forecast.date}{r.forecast.range&&<small>範囲 {r.forecast.range[0]}〜{r.forecast.range[1]}</small>}</>:<span className="no-forecast">予測なし: {r.forecast.reason||'—'}</span>}{dl&&<small className={dl.warn?'warn':undefined}>{dl.text}</small>}</td></tr>})}</tbody></table></div>}
 </div></>
}
