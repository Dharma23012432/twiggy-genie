import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.js";
import { matchesCustomAllergy, safe } from "./commerce.js";

let app;
before(async () => {
  app = await fixture();
});
after(() => app.close());

const call = (t, name, args = {}) => app.api("/api/tools/" + name, args, t);

test("other_allergies defaults to [] for POST /api/eval/token compatibility", async () => {
  const token = await app.token({
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
  });
  const r = await fetch(app.base + "/api/profile", {
    headers: { Authorization: "Bearer " + token },
  });
  const p = await r.json();
  assert.deepEqual(p.other_allergies, []);
  assert.deepEqual(p.allergens, ["peanut"]);
});

test("matchesCustomAllergy checks dish names, ingredient data, and allergens", () => {
  const dish = {
    id: "X1",
    name: "Crispy Herb Tofu Bowl",
    ingredients: ["tofu", "roasted sesame oil", "ginger"],
    allergens: ["soy"],
    veg_type: "veg",
    jain_friendly: false,
  };
  assert.equal(matchesCustomAllergy(dish, "sesame"), true);
  assert.equal(matchesCustomAllergy(dish, "herb"), true);
  assert.equal(matchesCustomAllergy(dish, "soy"), true);
  assert.equal(matchesCustomAllergy(dish, "mushroom"), false);
  assert.equal(
    safe(dish, { diet: "veg", allergens: [], other_allergies: ["sesame"] }),
    false,
  );
  assert.equal(
    safe(dish, { diet: "veg", allergens: [], other_allergies: ["mushroom"] }),
    true,
  );
  assert.equal(
    safe(dish, { diet: "veg", allergens: ["soy"], other_allergies: [] }),
    false,
  );
});

test("server enforces other_allergies and dataset allergens together in search, menu, and cart", async () => {
  const token = await app.token({
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    other_allergies: ["Dosa", "dosa"],
    budget: 2000,
  });
  const profile = await (
    await fetch(app.base + "/api/profile", {
      headers: { Authorization: "Bearer " + token },
    })
  ).json();
  assert.deepEqual(profile.other_allergies, ["dosa"]);

  await assert.rejects(
    call(token, "add_to_cart", { dish_id: "D0001" }),
    /diet or allergens/,
  );

  const menu = await call(token, "get_menu", { restaurant_id: "R001" });
  assert.ok(menu.dishes.every((d) => !/dosa/i.test(d.name)));
  assert.ok(menu.dishes.every((d) => !d.allergens.includes("peanut")));

  const found = await call(token, "search_restaurants", { query: "dosa" });
  assert.equal(found.restaurants.length, 0);
});

test("custom allergy requires warning in preview and explicit acknowledgement before ordering", async () => {
  const token = await app.token({
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    other_allergies: ["sesame"],
    budget: 2000,
  });
  const menu = await call(token, "get_menu", { restaurant_id: "R001" });
  const dish = menu.dishes[0];
  assert.ok(dish);
  await call(token, "add_to_cart", { dish_id: dish.id });

  const preview = await call(token, "preview_order");
  assert.equal(preview.requires_allergy_acknowledgement, true);
  assert.deepEqual(preview.unverified_allergies, ["sesame"]);
  assert.match(preview.allergy_warning, /cannot be fully verified/i);

  await assert.rejects(
    call(token, "place_order", { confirmation_id: preview.confirmation_id }),
    /acknowledge/i,
  );
  await assert.rejects(
    call(token, "place_order", {
      confirmation_id: preview.confirmation_id,
      acknowledge_unverified_allergies: false,
    }),
    /acknowledge/i,
  );

  const placed = await call(token, "place_order", {
    confirmation_id: preview.confirmation_id,
    acknowledge_unverified_allergies: true,
  });
  assert.equal(placed.order.status, "PLACED");
});

test("chat preview warns on custom allergy, plain yes does not order, acknowledgement does", async () => {
  const token = await app.token({
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    other_allergies: ["mushroom"],
    budget: 2000,
  });
  await call(token, "add_to_cart", { dish_id: "D0001" });

  const rev = await app.api("/api/chat", { text: "checkout" }, token);
  assert.equal(rev.kind, "preview");
  assert.equal(rev.requires_allergy_acknowledgement, true);
  assert.match(rev.message, /cannot be fully verified/i);

  const plainYes = await app.api("/api/chat", { text: "yes" }, token);
  assert.equal(plainYes.kind, "preview");
  assert.ok(!plainYes.calls.includes("place_order"));
  assert.equal((await call(token, "view_cart")).items.length, 1);

  const ack = await app.api(
    "/api/chat",
    { text: "yes, I acknowledge", acknowledge_unverified_allergies: true },
    token,
  );
  assert.equal(ack.kind, "placed");
  assert.deepEqual(ack.calls, ["place_order"]);
  assert.equal((await call(token, "view_cart")).items.length, 0);
});
