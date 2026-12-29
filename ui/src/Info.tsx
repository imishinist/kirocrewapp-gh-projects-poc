import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
// Small "i" button that shows an explanation (how it is calculated, caveats, usage) in a popover.
// Open: hover (mouse only), click/tap, Enter/Space. Close: Esc, click outside, click again.
// The popover is rendered by a portal directly under document.body, so no ancestor transform/scale/
// overflow/zoom of the host page can clip or offset it; it is positioned from the button's viewport rect.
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
  // All geometry below is in visual viewport pixels (getBoundingClientRect). A zoom/scale on <html> or <body>
  // (host UI scale) makes CSS left/top/width differ from visual pixels by a factor k, so measure k and the
  // origin where left:0/top:0 lands, then convert the wanted visual position back to CSS values.
  const r=b.getBoundingClientRect(),vh=window.innerHeight
  const vw=Math.min(window.innerWidth,document.documentElement.getBoundingClientRect().width||window.innerWidth)
  const w=Math.min(MAX_W,vw-MARGIN*2)
  p.style.width=w+'px';p.style.left='0px';p.style.top='0px'
  const o=p.getBoundingClientRect(),k=o.width/(p.offsetWidth||o.width||1)||1
  p.style.width=w/k+'px'
  const h=p.getBoundingClientRect().height
  const left=Math.max(MARGIN,Math.min(r.left+r.width/2-w/2,vw-w-MARGIN))
  const below=r.bottom+GAP,top=below+h>vh-MARGIN&&r.top-GAP-h>=MARGIN?r.top-GAP-h:below
  p.style.left=(left-o.left)/k+'px';p.style.top=(Math.max(MARGIN,top)-o.top)/k+'px'
 }
 useLayoutEffect(()=>{if(open)place()})
 useEffect(()=>{
  if(!open)return
  const down=(e:PointerEvent)=>{const t=e.target as Node;if(!wrap.current?.contains(t)&&!pop.current?.contains(t))close()}
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){if(wrap.current?.contains(document.activeElement)||pop.current?.contains(document.activeElement))btn.current?.focus();close()}}
  document.addEventListener('pointerdown',down);document.addEventListener('keydown',key)
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
  const ro=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(place);ro?.observe(document.body)
  return()=>{ro?.disconnect();document.removeEventListener('pointerdown',down);document.removeEventListener('keydown',key);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)}
 },[open])
 useEffect(()=>()=>clearTimeout(timer.current),[])
 const mouse=(e:React.PointerEvent)=>e.pointerType!=='touch'
 return <span className="info" ref={wrap} onPointerEnter={e=>{if(mouse(e)){clearTimeout(timer.current);setHover(true)}}} onPointerLeave={e=>{if(mouse(e)){clearTimeout(timer.current);timer.current=setTimeout(()=>setHover(false),200)}}}>
  <button type="button" ref={btn} className="info-btn" aria-label={`${label}の説明`} aria-expanded={open} aria-describedby={open?id:undefined} onClick={e=>{e.preventDefault();e.stopPropagation();if(pinned)close();else setPinned(true)}}><span aria-hidden="true">i</span></button>
  {open&&createPortal(<div className="gpi gpi-portal"><span ref={pop} id={id} role="tooltip" className="info-pop" onClick={e=>e.stopPropagation()}>{children}</span></div>,document.body)}
 </span>
}
