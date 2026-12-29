import React,{useEffect,useRef,useState} from 'react'
// Search-as-you-type picker. Selected values are shown as removable chips; the parent owns them.
// Typing is debounced, never searched during IME composition, and answers are cached for a few minutes.
export type Option={key:string;label:string;detail?:string}
export type Chip={key:string;label:string;bad?:boolean}
type Props={label:string;placeholder?:string;cacheKey:string;search:(q:string)=>Promise<Option[]>;onPick:(o:Option)=>void;chips?:Chip[];onRemove?:(key:string)=>void;single?:boolean;disabled?:boolean;disabledHint?:string;freeText?:(q:string)=>Option|null;freeHint?:string;delay?:number}
export const DEBOUNCE_MS=300,CACHE_MS=3*60*1000
let comboCount=0
const cache=new Map<string,{t:number;v:Option[]}>()
export const clearComboboxCache=()=>cache.clear()
const reason=(e:any)=>String(e?.message??e).replace(/^Error:\s*/,'').slice(0,200)
export default function Combobox({label,placeholder,cacheKey,search,onPick,chips=[],onRemove,single=false,disabled=false,disabledHint,freeText,freeHint,delay=DEBOUNCE_MS}:Props){
 const id=useRef('combo'+(++comboCount)).current,list=id+'-list'
 const [q,setQ]=useState(''),[open,setOpen]=useState(false),[composing,setComposing]=useState(false),[options,setOptions]=useState<Option[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[active,setActive]=useState(-1)
 const seq=useRef(0),searchRef=useRef(search);searchRef.current=search
 useEffect(()=>{
  if(!open||composing||disabled)return
  const key=cacheKey+'\0'+q.trim(),hit=cache.get(key)
  if(hit&&Date.now()-hit.t<CACHE_MS){setOptions(hit.v);setError('');setLoading(false);setActive(-1);return}
  setLoading(true)
  const n=++seq.current
  const timer=setTimeout(()=>{searchRef.current(q.trim()).then(v=>{if(n!==seq.current)return;cache.set(key,{t:Date.now(),v});setOptions(v);setError('');setActive(-1)}).catch(e=>{if(n!==seq.current)return;setOptions([]);setError(reason(e))}).finally(()=>{if(n===seq.current)setLoading(false)})},delay)
  return()=>{clearTimeout(timer);seq.current++}
 },[q,open,composing,disabled,cacheKey,delay])
 const picked=new Set(chips.map(c=>c.key))
 const free=freeText?.(q.trim())||null
 const pick=(o:Option)=>{if(!single&&picked.has(o.key))return;onPick(o);setQ('');if(single){setOpen(false)}}
 const onKey=(e:React.KeyboardEvent)=>{
  if(e.nativeEvent.isComposing||composing)return
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!open){setOpen(true);return}if(options.length)setActive(a=>e.key==='ArrowDown'?(a+1)%options.length:(a<=0?options.length-1:a-1))}
  else if(e.key==='Enter'){if(open&&active>=0&&options[active]){e.preventDefault();pick(options[active])}else if(free){e.preventDefault();pick(free)}else if(q.trim()||open)e.preventDefault()}
  else if(e.key==='Escape'){if(open){e.preventDefault();e.stopPropagation();setOpen(false);setActive(-1)}}
  else if(e.key==='Backspace'&&!q&&chips.length&&onRemove){onRemove(chips[chips.length-1].key)}
 }
 const status=disabled||!open?'':loading?'検索中…':error?'':open?`候補 ${options.length}件`:''
 return <div className="combo">
  <label>{label}<input role="combobox" aria-expanded={open&&!disabled} aria-controls={list} aria-autocomplete="list" aria-haspopup="listbox" aria-activedescendant={open&&active>=0?`${id}-o${active}`:undefined} autoComplete="off" spellCheck={false} disabled={disabled} placeholder={disabled&&disabledHint?disabledHint:placeholder} value={q} maxLength={100}
   onChange={e=>{setQ(e.target.value);setOpen(true)}} onFocus={()=>setOpen(true)} onBlur={()=>setOpen(false)} onKeyDown={onKey}
   onCompositionStart={()=>setComposing(true)} onCompositionEnd={e=>{setComposing(false);setQ(e.currentTarget.value)}}/></label>
  {chips.length>0&&<ul className="combo-chips" aria-label={`${label}の選択済み`}>{chips.map(c=><li key={c.key} className={c.bad?'bad':undefined}><span>{c.label}{c.bad&&'（形式不正）'}</span>{onRemove&&<button type="button" aria-label={`${c.label}を削除`} onClick={()=>onRemove(c.key)}>×</button>}</li>)}</ul>}
  <ul id={list} role="listbox" aria-label={`${label}の候補`} hidden={!open||disabled||(!options.length&&!free)} className="combo-list">
   {options.map((o,n)=><li key={o.key} id={`${id}-o${n}`} role="option" aria-selected={picked.has(o.key)} className={n===active?'active':undefined} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(o)} onMouseEnter={()=>setActive(n)}><span>{o.label}{picked.has(o.key)&&' ✓'}</span>{o.detail&&<small>{o.detail}</small>}</li>)}
  </ul>
  <div className="combo-status" aria-live="polite">{status}{!loading&&!error&&open&&!disabled&&options.length===0&&!free&&q.trim()?'候補がありません。':''}</div>
  {error&&<div className="combo-error" aria-live="polite">候補を取得できません: {error}{freeText&&` ${freeHint||'手入力して Enter で追加できます。'}`}</div>}
  {free&&q.trim()&&!picked.has(free.key)&&<div className="combo-free"><button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>pick(free)}>「{free.label}」をそのまま追加</button></div>}
 </div>
}
