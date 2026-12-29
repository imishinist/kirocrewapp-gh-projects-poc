import {defineConfig} from 'vite'
export default defineConfig({resolve:{alias:{'@kirocrew/app-sdk':new URL('./e2e/sdk.tsx',import.meta.url).pathname}},build:{outDir:'preview-dist'},server:{host:'127.0.0.1',proxy:{'/api':`http://127.0.0.1:${process.env.GPI_API_PORT||8791}`}}})
