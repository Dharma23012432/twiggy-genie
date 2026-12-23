import {chromium} from 'playwright-core';
import {fixture} from './harness.js';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const app=await fixture({live:true}),browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1200,height:880}});
 mkdirSync('screens',{recursive:true});
 const shot=name=>page.screenshot({path:'screens/'+name+'.png',fullPage:true});
 await page.goto(app.base);await page.locator('#modal[open]').waitFor();
 for(const mode of ['signup','login','guest']){await page.locator('#mode').selectOption(mode);await shot(mode);}
 await page.locator('#budget').fill('1000');await page.getByRole('button',{name:'Continue'}).click();
 await page.locator('#modal').waitFor({state:'hidden'});await shot('desk');
 const turns=[];
 for(const [text,kind,name] of [['Find me a dosa','preview','one'],['make it two','preview','two'],['yes place this order','placed','placed']]){
   const resp=page.waitForResponse(r=>r.url().endsWith('/api/chat'),{timeout:180000});
   await page.locator('#prompt').fill(text);await page.locator('#prompt').press('Enter');
   const frames=(await (await resp).text()).trim().split('\n\n').map(f=>{const [e,d]=f.split('\n');return [e.slice(7),JSON.parse(d.slice(6))]});
   const result=frames.at(-1)[1];
   console.log(kind,result.kind,result.message);assert.equal(result.kind,kind);
   turns.push({text,...result,calls:frames.filter(e=>e[0]==='tool').map(e=>e[1].name),model_responses:frames.filter(e=>e[0]==='model_usage').map(e=>e[1])});
   await page.waitForFunction(()=>document.querySelector('#compose').getAttribute('aria-busy')==='false');
   if(kind==='placed')await page.locator('#tracking').getByText(/placed/i).waitFor();
   await shot(name);
 }
 assert.match(turns[0].model_responses[0].model,/gemini/);
 const order=await page.evaluate(async id=>(await fetch('/api/tools/track_order',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+sessionStorage.token},body:JSON.stringify({order_id:id})})).json(),turns[2].order_id);
 assert.equal(order.cart.items[0].quantity,2);assert.match(order.cart.items[0].name,/dosa/i);
 await page.setViewportSize({width:390,height:844});await shot('mobile');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 writeFileSync('live-order.json',JSON.stringify({turns,order},null,2));
}finally{await browser.close();app.close();}
