import {fixture} from './harness.js';
import {writeFileSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
const app=await fixture({live:true,evalRetries:true});
const start=Number(process.argv[2]||1);
const results=start>1?JSON.parse(readFileSync("live-cases.json","utf8")).filter(r=>r.case<start):[];
try{
 for(const [i,messages] of [
   ["order something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian"],
   ["add a paneer dish","swap the paneer for something less spicy"],
   ["get me something good"],["preview","no, don't order"],["preview","yes but make it three"],["ek aur add karo"]
 ].entries()){
  if(i+1<start)continue;
  const t=await app.token({city:"Bengaluru",diet:"veg",allergens:[],budget:1800});
  const cart=()=>app.api('/api/tools/view_cart',{},t);
  if(i>=3)await app.api('/api/tools/add_to_cart',{dish_id:"D0001"},t);
  let before=await cart();
  for(const text of messages){
   let r;
   let transient=0;
   do{r=await app.api('/api/chat',{text},t);if(r.code==="RATE_LIMITED")await wait(Math.max(1000,r.retry_at-Date.now()));
     else if(r.kind==="error"&&/timeout|503/i.test(r.message)&&transient++<3){await wait(10000*transient);continue;}else break;
   }while(true);
   const after=await cart();
   results.push({case:i+1,text,model:r.usage,calls:r.calls,reply:r.message,kind:r.kind,cart:after});
   writeFileSync("live-cases.json",JSON.stringify(results,null,2));console.log(i+1,r.kind,r.message);
   assert.ok(!r.calls.includes("place_order"));
   if(i===0){const d=after.items[0];assert.ok(d.price<300&&d.spice_level>=4&&d.eta_minutes<=30&&d.veg_type==="veg"&&!d.allergens.includes("peanut"));}
   if(i===1&&before.items.length)assert.ok(after.items[0].spice_level<before.items[0].spice_level);
   if(i===2){assert.equal(r.kind,"clarify");assert.equal(r.message.match(/\?/g)?.length,1);}
   if(text.startsWith("no,")){assert.equal(r.kind,"paused");assert.deepEqual(before,after);}
   if(text.startsWith("yes but")||i===5){assert.equal(r.kind,"preview");assert.equal(after.items[0].quantity,i===5?2:3);}
   before=after;
  }
 }
}finally{app.close();}
