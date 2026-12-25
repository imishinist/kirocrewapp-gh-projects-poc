import React from 'react'
import {createRoot} from 'react-dom/client'
import {useAppApi} from '@kirocrew/app-sdk'
import App from './App'
import css from './style.css?inline'
function Page(){const api=useAppApi();return <><style>{css}</style><App api={api} base="/apps/gh-projects-insights/api"/></>}
export function mount(el:HTMLElement){const root=createRoot(el);root.render(<Page/>);return ()=>root.unmount()}
export default Page
