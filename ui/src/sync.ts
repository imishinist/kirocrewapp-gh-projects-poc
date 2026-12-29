// The backend answers {syncing:true} (HTTP 202) while GitHub is read in the background.
export const POLL_MS=3000, MAX_POLLS=200 // about 10 minutes, then give up with a reason
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
export async function getSynced(get:(path:string)=>Promise<any>,path:string,opts:{alive?:()=>boolean;onSyncing?:(elapsedSec:number)=>void;pollMs?:number;maxPolls?:number}={}):Promise<any>{
  const {alive=()=>true,onSyncing,pollMs=POLL_MS,maxPolls=MAX_POLLS}=opts
  const started=Date.now()
  let response=await get(path)
  for(let n=0;response?.syncing;n++){
    if(n>=maxPolls)throw Error('GitHubの同期が完了しませんでした。時間をおいて再読込してください。')
    if(!alive())return response
    onSyncing?.(Math.round((Date.now()-started)/1000))
    await sleep(pollMs)
    if(!alive())return response
    // A refresh already started the sync; polling without it reads the finished cache.
    const url=new URL(path,'http://x');url.searchParams.delete('refresh')
    response=await get(url.pathname+url.search)
  }
  return response
}
