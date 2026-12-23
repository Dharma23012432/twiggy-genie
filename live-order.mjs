import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {fixture} from './harness.js';
import {model,requireKey} from './planner.js';
requireKey();
const app=await fixture({live:true});
try {
  const token=await app.token({city:'Bengaluru',diet:'veg',allergens:[],budget:1000});
  const turns=[];
  for(const [text,kind] of [['Find me a dosa','preview'],['make it two','preview'],['yes place this order','placed']]){
    const r=await app.api('/api/chat',{text},token);
    const observed={text,kind:r.kind,calls:r.calls,model_responses:r.usage,message:r.message,order_id:r.order_id};
    console.log(JSON.stringify(observed));turns.push(observed);
    assert.equal(r.kind,kind);
  }
  assert.equal(turns[0].model_responses[0]?.function_name,'search_restaurants');
  const order=await app.api('/api/tools/track_order',{order_id:turns[2].order_id},token);
  assert.equal(order.cart.items.length,1);const dish=order.cart.items[0];
  assert.match(dish.name,/dosa/i);assert.equal(dish.quantity,2);assert.equal(order.cart.total,2*dish.price);
  console.log(JSON.stringify({verification:'track_order',order}));
  writeFileSync(new URL('live-order.json',import.meta.url),JSON.stringify({recorded_at:new Date().toISOString(),model,turns,order},null,2));
}finally{app.close();}
