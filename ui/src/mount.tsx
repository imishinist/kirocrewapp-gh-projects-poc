import React from 'react'
import {useAppApi} from '@kirocrew/app-sdk'
import App from './App'
import css from './style.css?inline'
import projectCss from './projects.css?inline'
function Page(){const api=useAppApi();return <><style>{css+projectCss}</style><App api={api} base="/apps/gh-projects-insights/api"/></>}
// AppHost 0.17.0 renders the default component inside its scoped API provider.
export default Page
