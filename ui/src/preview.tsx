import React from 'react'
import {createRoot} from 'react-dom/client'
import App from './App'
import './style.css'
import './projects.css'
const api={async get(path:string){const r=await fetch(path);const d=await r.json();if(!r.ok)throw Error(d.error);return d},async post(){throw Error('公開デモでは目標を保存できません。Crew版をご利用ください。')}}
createRoot(document.getElementById('root')!).render(<App api={api} base="/api" preview/>)
