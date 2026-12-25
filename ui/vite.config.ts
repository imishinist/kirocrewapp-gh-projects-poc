import {defineConfig} from 'vite'
export default defineConfig({build:{lib:{entry:'src/mount.tsx',formats:['es'],fileName:()=> 'index.mjs'},rollupOptions:{external:['react','react-dom','react-dom/client','react/jsx-runtime','@kirocrew/app-sdk']}}})
