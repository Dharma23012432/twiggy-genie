import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.js";
let app;
before(async () => {
  app = await fixture();
});
after(() => app.close());
async function checkout(q = 1) {
  const token = await app.token({
    city: "Bengaluru",
    diet: "veg",
    budget: 5000,
  });
  const call = (name, args = {}) => app.api("/api/tools/" + name, args, token);
  const chat = (text) => app.api("/api/chat", { text }, token);
  await call("add_to_cart", { dish_id: "D0001", quantity: q });
  const reviewed = await chat("checkout");
  assert.equal(reviewed.kind, "preview");
  assert.ok(reviewed.chunks.length > 0);
  assert.equal(reviewed.chunks.join(""), reviewed.message);
  return { call, chat };
}
for (const phrase of [
  "yes place this order.",
  "yes go ahead",
  "Yes, please place this order!",
]) {
  test("explicit confirmation: " + phrase, async () => {
    const { chat, call } = await checkout();
    const result = await chat(phrase);
    assert.equal(result.kind, "placed");
    assert.equal(result.message, "Your order is placed. You can track it here.");
    assert.doesNotMatch(result.message, /TG-/);
    assert.ok(result.order_id);
    assert.deepEqual(result.calls, ["place_order"]);
    const statusReply = await chat("track my order");
    assert.equal(statusReply.kind, "status");
    assert.equal(statusReply.message, "Order status: Placed");
    assert.doesNotMatch(statusReply.message, /TG-/);
    assert.equal(
      (await call("track_order", { order_id: result.order_id })).cart.total,
      343,
    );
    assert.equal((await call("view_cart")).total, 0);
  });
}
test("no pauses checkout and a later yes cannot submit the refused preview", async () => {
  const { chat, call } = await checkout();
  assert.equal((await chat("no")).kind, "paused");
  const next = await chat("yes");
  assert.ok(!next.calls.includes("place_order"));
  assert.equal((await call("view_cart")).total, 343);
});
test("yes but make it two edits, previews the new total, then waits", async () => {
  const { chat, call } = await checkout();
  const next = await chat("yes but make it two");
  assert.equal(next.kind, "preview");
  assert.match(next.message, /686/);
  assert.deepEqual(next.calls, ["view_cart", "add_to_cart", "preview_order"]);
  assert.equal((await call("view_cart")).items[0].quantity, 2);
  const placed = await chat("yes go ahead");
  assert.equal(
    (await call("track_order", { order_id: placed.order_id })).cart.total,
    686,
  );
});
test("external cart edit requires a new visible preview before consent", async () => {
  const { chat, call } = await checkout();
  await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
  const next = await chat("yes place this order.");
  assert.equal(next.kind, "preview");
  assert.match(next.message, /686/);
  assert.equal((await call("view_cart")).total, 686);
  assert.equal((await chat("yes")).kind, "placed");
});
test("a high-value chat order asks twice and permits refusal on the second prompt", async () => {
  const { chat, call } = await checkout(6);
  assert.equal((await chat("yes go ahead")).kind, "reconfirm");
  assert.equal((await chat("no")).kind, "paused");
  assert.equal((await call("view_cart")).total, 2058);
});
