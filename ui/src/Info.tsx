import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
// Small "i" button that shows an explanation (how it is calculated, caveats, usage) in a popover.
// Open: hover (mouse only), click/tap, Enter/Space. Close: Esc, click outside, click again.
// While hovered the popover stays open, so the pointer can move onto it. Status, warnings and
// results must NOT go here: they stay visible as normal text.
let infoCount=0
const GAP=6,MARGIN=8,MAX_W=320
export function Title({as:H='h2',children,info,label}:{as?:'h2'|'h3';children:React.ReactNode;info?:React.ReactNode;label:string}){
 return <div className="title-row"><H>{children}</H>{info&&<Info label={label}>{info}</Info>}</div>
}
export default function Info({label,children}:{label:string;children:React.ReactNode}){
 const id=useRef('info'+(++infoCount)).current
 const [pinned,setPinned]=useState(false),[hover,setHover]=useState(false)
 const open=pinned||hover
 const wrap=useRef<HTMLSpanElement>(null),btn=useRef<HTMLButtonElement>(null),pop=useRef<HTMLSpanElement>(null),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
 const close=()=>{clearTimeout(timer.current);setPinned(false);setHover(false)}
 const place=()=>{
  const b=btn.current,p=pop.current;if(!b||!p)return
  const r=b.getBoundingClientRect(),vw=document.documentElement.clientWidth,vh=window.innerHeight
  const w=Math.min(MAX_W,vw-MARGIN*2);p.style.width=w+'px'
  const h=p.offsetHeight
  const left=Math.max(MARGIN,Math.min(r.left+r.width/2-w/2,vw-w-MARGIN))
  const below=r.bottom+GAP,top=below+h>vh-MARGIN&&r.top-GAP-h>=MARGIN?r.top-GAP-h:below
  const want=Math.max(MARGIN,top)
  p.style.left=left+'px';p.style.top=want+'px'
  // An ancestor with transform/filter/contain becomes the containing block of position:fixed, so the
  // viewport coordinates above land offset (the popover slid off the left edge). Measure where it
  // really is and shift by the difference.
  const at=p.getBoundingClientRect()
  if(Math.abs(at.left-left)>.5||Math.abs(at.top-want)>.5){p.style.left=left-(at.left-left)+'px';p.style.top=want-(at.top-want)+'px'}
 }
 useLayoutEffect(()=>{if(open)place()})
 useEffect(()=>{
  if(!open)return
  const down=(e:PointerEvent)=>{if(!wrap.current?.contains(e.target as Node))close()}
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(wrap.current?.contains(document.activeElement))btn.current?.focus();close()}}
  document.addEventListener('pointerdown',down);document.addEventListener('keydown',key)
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
  return()=>{document.removeEventListener('pointerdown',down);document.removeEventListener('keydown',key);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)}
 },[open])
 useEffect(()=>()=>clearTimeout(timer.current),[])
 const mouse=(e:React.PointerEvent)=>e.pointerType!=='touch'
 return <span className="info" ref={wrap} onPointerEnter={e=>{if(mouse(e)){clearTimeout(timer.current);setHover(true)}}} onPointerLeave={e=>{if(mouse(e)){clearTimeout(timer.current);timer.current=setTimeout(()=>setHover(false),200)}}}>
  <button type="button" ref={btn} className="info-btn" aria-label={`${label}の説明`} aria-expanded={open} aria-describedby={open?id:undefined} onClick={e=>{e.preventDefault();e.stopPropagation();if(pinned)close();else setPinned(true)}}><span aria-hidden="true">i</span></button>
  {open&&<span ref={pop} id={id} role="tooltip" className="info-pop">{children}</span>}
 </span>
}
