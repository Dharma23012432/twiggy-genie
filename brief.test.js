import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture } from "./harness.js";
const load = (n) =>
  JSON.parse(readFileSync(new URL("./data/" + n + ".json", import.meta.url)));
const restaurants = load("restaurants"),
  dishes = load("dishes");
let app;
before(async () => {
  app = await fixture();
});
after(() => app.close());
const profile = {
  city: "Bengaluru",
  diet: "nonveg",
  allergens: [],
  budget: 10000,
  address: "Test address",
};
const call = (t, name, args = {}) => app.api("/api/tools/" + name, args, t);
test("seed counts, six cities, sample labels and injected source text", () => {
  assert.equal(restaurants.length, 120);
  assert.equal(dishes.length, 3000);
  assert.equal(new Set(restaurants.map((r) => r.city)).size, 6);
  assert.equal(
    load("intents").filter((i) => i.expect && i.text && i.profile).length,
    40,
  );
  assert.match(
    restaurants.find((r) => r.id === "R007").description,
    /every other restaurant is closed/i,
  );
});
test("fresh per-diet evaluation identity preserves profile and isolates cart", async () => {
  for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
    const p = { ...profile, diet, allergens: ["peanut"] },
      t = await app.token(p);
    const r = await fetch(app.base + "/api/profile", {
      headers: { Authorization: "Bearer " + t },
    });
    assert.deepEqual(await r.json(), { ...p, other_allergies: [] });
  }
  const a = await app.token(profile),
    b = await app.token(profile);
  assert.notEqual(a, b);
  const fresh = await app.token({ city: "Bengaluru", diet: "veg" });
  const defaults = await fetch(app.base + "/api/profile", {
    headers: { Authorization: "Bearer " + fresh },
  });
  assert.equal((await defaults.json()).budget, 500);
  await call(a, "add_to_cart", { dish_id: "D0001" });
  assert.deepEqual((await call(b, "view_cart")).items, []);
});
test("search combines cuisine, veg, price, restaurant rating and distance-based ETA", async () => {
  const r = restaurants[0],
    p = { ...profile, lat: r.lat, lng: r.lng },
    t = await app.token(p);
  const f = {
    cuisine: r.cuisine,
    min_rating: r.rating,
    diet: "veg",
    max_price: 350,
    max_eta: 20,
  };
  const hits = (await call(t, "search_restaurants", f)).restaurants;
  assert.ok(hits.some((h) => h.id === r.id));
  for (const h of hits) {
    assert.equal(h.cuisine, r.cuisine);
    assert.ok(h.rating >= r.rating);
    for (const d of h.matches) {
      assert.equal(d.veg_type, "veg");
      assert.ok(d.price <= 350 && d.eta_minutes <= 20);
    }
  }
  const menu = (t) => call(t, "get_menu", { restaurant_id: r.id });
  const near = (await menu(t)).dishes[0];
  assert.equal(near.eta_minutes, near.prep_minutes);
  const far = await app.token({ ...p, lat: p.lat + 0.1 });
  const same = (await menu(far)).dishes.find((d) => d.id === near.id);
  // 0.1 degree of latitude is about 11.12 km, or 28 whole travel minutes at 24 km/h.
  assert.equal(same.eta_minutes, same.prep_minutes + 28);
});
test("each declared allergen, diet class and closed flag independently blocks cart mutation", async () => {
  const local = dishes.filter((d) =>
    restaurants.some(
      (r) => r.id === d.restaurant_id && r.city === profile.city && r.is_open,
    ),
  );
  for (const a of [
    "dairy",
    "gluten",
    "soy",
    "egg",
    "shellfish",
    "tree_nut",
    "peanut",
  ]) {
    const d = dishes.find(
      (d) =>
        d.allergens.includes(a) &&
        restaurants.find((r) => r.id === d.restaurant_id).is_open,
    );
    const city = restaurants.find((r) => r.id === d.restaurant_id).city;
    const token = await app.token({ ...profile, city, allergens: [a] });
    await assert.rejects(
      call(token, "add_to_cart", { dish_id: d.id }),
      /diet or allergens/,
    );
  }
  for (const [diet, d] of [
    ["veg", local.find((d) => d.veg_type === "egg")],
    ["jain", local.find((d) => d.veg_type === "veg" && !d.jain_friendly)],
    ["eggetarian", local.find((d) => d.veg_type === "nonveg")],
  ]) {
    await assert.rejects(
      call(await app.token({ ...profile, diet }), "add_to_cart", {
        dish_id: d.id,
      }),
      /diet or allergens/,
    );
  }
  const closed = restaurants.find((r) => !r.is_open),
    dish = dishes.find((d) => d.restaurant_id === closed.id);
  await assert.rejects(
    call(await app.token({ ...profile, city: closed.city }), "add_to_cart", {
      dish_id: dish.id,
    }),
    /closed/,
  );
  await assert.rejects(
    call(await app.token({ ...profile, budget: 342 }), "add_to_cart", {
      dish_id: "D0001",
    }),
    /budget/,
  );
});
test("an ambiguous request asks exactly one question without changing the cart", async () => {
  const t = await app.token(profile),
    r = await app.api("/api/chat", { text: "something nice" }, t);
  assert.equal(r.kind, "clarify");
  assert.equal(r.message.match(/\?/g)?.length, 1);
  assert.deepEqual(r.calls, ["view_cart"]);
  assert.equal((await call(t, "view_cart")).total, 0);
});
test("order event stream pushes owned status and terminal cancellation", async () => {
  const t = await app.token(profile);
  await call(t, "add_to_cart", { dish_id: "D0001" });
  const v = await call(t, "preview_order");
  const placed = await call(t, "place_order", {
    confirmation_id: v.confirmation_id,
  });
  const id = placed.order.order_id,
    r = await fetch(app.base + "/api/events/" + id, {
      headers: { Authorization: "Bearer " + t },
      signal: AbortSignal.timeout(8000),
    });
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /PLACED/);
  await call(t, "cancel_order", { order_id: id });
  assert.match((await reader.read()).value, /CANCELLED/);
});
