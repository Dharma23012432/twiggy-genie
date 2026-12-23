import {readFileSync,writeFileSync,renameSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";

export function retryTime(header,attempt=0,now=Date.now()){
  const value=header?.trim();
  const fallback=now+Math.min(60000,10000*2**attempt);
  const parsed=value && (/^\d+(?:\.\d+)?$/.test(value)?now+Number(value)*1000:Date.parse(value));
  return Math.max(now+1000,Number.isFinite(parsed)?parsed:fallback);
}
export function save(file,data){
  const temp=new URL(file.href+".tmp");
  writeFileSync(temp,JSON.stringify(data,null,2),{flush:true});
  renameSync(temp,file);
}
export function resume(file,signature){
  try{
    const state=JSON.parse(readFileSync(file,"utf8"));
    if(state.signature!==signature)throw Error("Checkpoint belongs to a different model, dataset or implementation. Archive it before starting a new run.");
    return state;
  }catch(e){if(e.code!=="ENOENT")throw e;}
  return {signature,rows:[],rate_limits:[],retry_at:0};
}
export async function completeSamples({samples,state,persist,score,wait=delay}){
  for(const sample of samples){
    if(state.rows.some(r=>r.id===sample.id))continue;
    for(;;){
      while(state.retry_at>Date.now())await wait(Math.min(state.retry_at-Date.now(),60000));
      try{
        const row=await score(sample);
        state.rows.push(row);state.retry_at=0;persist(state);break;
      }catch(e){
        if(e.code!=="RATE_LIMITED")throw e;
        state.retry_at=e.retry_at;
        state.rate_limits.push({id:sample.id,observed_at:Date.now(),retry_at:e.retry_at});
        persist(state);
        console.log("Intent "+sample.id+" unscored after HTTP 429; retry at "+new Date(e.retry_at).toISOString());
      }
    }
  }
}
