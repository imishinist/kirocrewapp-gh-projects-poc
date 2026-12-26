import {defineConfig} from 'vite'
export default defineConfig({
 // Library mode preserves dependency NODE_ENV checks unless explicitly defined.
 define:{'process.env.NODE_ENV':'"production"'},
 build:{lib:{entry:'src/mount.tsx',formats:['es'],fileName:()=> 'index.mjs'},rollupOptions:{external:['react','react-dom','react-dom/client','react/jsx-runtime','@kirocrew/app-sdk']}}})
