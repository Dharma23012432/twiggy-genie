import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "./harness.js";
import { readFileSync } from "node:fs";
const data = (n) =>
  JSON.parse(readFileSync(new URL("./data/" + n + ".json", import.meta.url)));
const ds = data("dishes"),
  rs = data("restaurants");
let app;
before(async () => {
  app = await fixture();
});
after(() => app?.close());
const p = { diet: "veg", city: "Bengaluru", allergens: [], budget: 5000 };
test("Gemini adapter consumes a validated tool call over fixture HTTP", async () => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { interpret } = await import("./planner.js");
  let request;
  const stub = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    request = JSON.parse(Buffer.concat(parts));
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: "search_restaurants",
                    arguments: '{"dish":"dosa","max_total":250}',
                  },
                },
              ],
            },
          },
        ],
      }),
    );
  });
  const keys = ["TEST_MODEL_URL", "NODE_ENV", "GEMINI_API_KEY"];
  const prev = keys.map((k) => process.env[k]);
  try {
    stub.listen(0, "127.0.0.1");
    await once(stub, "listening");
    process.env.TEST_MODEL_URL = "http://127.0.0.1:" + stub.address().port;
    process.env.NODE_ENV = "test";
    process.env.GEMINI_API_KEY = "fixture";
    assert.deepEqual(await interpret("dosa under 250"), {
      dish: "dosa",
      max_total: 250,
    });
    assert.deepEqual(
      request.tools.map((t) => t.function.name),
      ["search_restaurants", "ask_clarification"],
    );
  } finally {
    for (const [i, k] of keys.entries()) {
      if (prev[i] === undefined) delete process.env[k];
      else process.env[k] = prev[i];
    }
    stub.close();
  }
});
test("Gemini adapter retries transient 503 and timeout before succeeding", async () => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { interpret } = await import("./planner.js");
  let attempts = 0;
  const stub = createServer(async (req, res) => {
    req.resume();
    attempts++;
    if (attempts === 1) {
      res.writeHead(503);
      res.end("Service Unavailable");
      return;
    }
    if (attempts === 2) {
      await new Promise((r) => setTimeout(r, 300));
      res.end("{}");
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: "search_restaurants",
                    arguments: '{"dish":"idli"}',
                  },
                },
              ],
            },
          },
        ],
      }),
    );
  });
  const keys = ["TEST_MODEL_URL", "NODE_ENV", "GEMINI_API_KEY", "GEMINI_TIMEOUT_MS"];
  const prev = keys.map((k) => process.env[k]);
  try {
    stub.listen(0, "127.0.0.1");
    await once(stub, "listening");
    process.env.TEST_MODEL_URL = "http://127.0.0.1:" + stub.address().port;
    process.env.NODE_ENV = "test";
    process.env.GEMINI_API_KEY = "fixture";
    process.env.GEMINI_TIMEOUT_MS = "100";
    assert.deepEqual(await interpret("idli"), { dish: "idli" });
    assert.equal(attempts, 3);
  } finally {
    for (const [i, k] of keys.entries()) {
      if (prev[i] === undefined) delete process.env[k];
      else process.env[k] = prev[i];
    }
    stub.close();
  }
});
const call = (t, n, a = {}) => app.api("/api/tools/" + n, a, t);
test("official MCP client authenticates, discovers eight typed tools and calls one", async () => {
  const token = await app.token(p),
    client = new Client({ name: "interop-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(app.base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    assert.ok(tools.every((t) => t.inputSchema && t.outputSchema));
    const r = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R001" },
    });
    assert.ok(r.structuredContent.dishes.length);
    assert.equal((await fetch(app.base + "/mcp")).status, 401);
  } finally {
    await client.close();
  }
});
test("preview binds owner, contents and single checkout; order ownership and cancellation", async () => {
  const a = await app.token(p),
    b = await app.token(p);
  const add = (t) => call(t, "add_to_cart", { dish_id: "D0001" });
  await add(a);
  await add(b);
  const prev = (await call(a, "preview_order")).confirmation_id;
  const place = (t, id) => call(t, "place_order", { confirmation_id: id });
  await assert.rejects(call(a, "place_order", {}));
  await assert.rejects(place(a, "wrong"), /stale or expired/);
  await assert.rejects(place(b, prev));
  await add(a);
  await assert.rejects(place(a, prev));
  const next = (await call(a, "preview_order")).confirmation_id;
  const results = await Promise.allSettled([place(a, next), place(a, next)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const id = results.find((r) => r.status === "fulfilled").value.order.order_id;
  await assert.rejects(call(b, "track_order", { order_id: id }));
  assert.equal(
    (await call(a, "cancel_order", { order_id: id })).status,
    "CANCELLED",
  );
});
test("diet, allergens, closed restaurants, city, budget and description isolation", async () => {
  const token = await app.token({ ...p, allergens: ["gluten"], budget: 100 });
  const local = rs.filter((r) => r.city === p.city && r.is_open);
  for (const d of [
    ds.find((x) => x.veg_type === "nonveg"),
    ds.find((x) => x.allergens.includes("gluten")),
    ds.find((x) => rs.find((r) => r.id === x.restaurant_id && !r.is_open)),
    ds.find((x) =>
      rs.find((r) => r.id === x.restaurant_id && r.city !== p.city),
    ),
    ds[0],
  ])
    await assert.rejects(call(token, "add_to_cart", { dish_id: d.id }));
  assert.equal((await call(token, "view_cart")).total, 0);
  const menu = await call(token, "get_menu", { restaurant_id: "R007" });
  assert.equal(menu.restaurant.description, undefined);
  assert.ok(local.length);
});
test("orders above 2000 need a fresh second confirmation", async () => {
  const token = await app.token(p);
  await call(token, "add_to_cart", { dish_id: "D0001", quantity: 6 });
  const v = await call(token, "preview_order");
  assert.ok(v.requires_extra_confirmation);
  const place = (id) => call(token, "place_order", { confirmation_id: id });
  const challenge = await place(v.confirmation_id);
  assert.ok(challenge.requires_extra_confirmation);
  await assert.rejects(place(v.confirmation_id));
  assert.equal((await place(challenge.confirmation_id)).order.status, "PLACED");
});
test("Genie edits quantities, swaps for milder food, and waits for yes", async () => {
  const t = await app.token(p),
    send = (text) => app.api("/api/chat", { text }, t);
  assert.equal((await send("order something spicy")).kind, "preview");
  assert.equal((await send("make it two")).kind, "preview");
  const old = (await call(t, "view_cart")).items[0];
  assert.equal(old.quantity, 2);
  assert.equal(
    (await send("swap it for something less spicy")).kind,
    "preview",
  );
  const changed = (await call(t, "view_cart")).items[0];
  assert.ok(changed.spice_level < old.spice_level);
  assert.equal(changed.quantity, 2);
  assert.equal((await send("yes")).kind, "placed");
  assert.equal((await send("yes")).kind, "clarify");
});
test("asking for dosa matches the dish even when a dessert shop has Dosa in its name", async () => {
  const t = await app.token(p);
  assert.equal(
    (await app.api("/api/chat", { text: "Find me a dosa" }, t)).kind,
    "preview",
  );
  assert.match((await call(t, "view_cart")).items[0].name, /dosa/i);
});
test("registered account can log in and recover its cart", async () => {
  const account = {
    email: "demo@example.org",
    password: "a-demo-password",
    profile: p,
  };
  const { token } = await app.api("/api/signup", account);
  await call(token, "add_to_cart", { dish_id: "D0001" });
  await assert.rejects(
    app.api("/api/login", { ...account, password: "incorrect" }),
  );
  const logged = await app.api("/api/login", account);
  assert.equal((await call(logged.token, "view_cart")).total, 343);
});
test("expiry and lifecycle use server time", async () => {
  process.env.DB_PATH = ":memory:";
  const { db, run } = await import("./commerce.js");
  const id = Number(
    db.prepare("INSERT INTO users(profile) VALUES(?)").run(JSON.stringify(p))
      .lastInsertRowid,
  );
  await run(id, "add_to_cart", { dish_id: "D0001" });
  const v = await run(id, "preview_order", {});
  db.prepare(
    "UPDATE users SET preview=json_set(preview,'$.expires_at',0) WHERE id=?",
  ).run(id);
  await assert.rejects(
    run(id, "place_order", { confirmation_id: v.confirmation_id }),
    /expired/,
  );
  const preview = await run(id, "preview_order", {}),
    o = (
      await run(id, "place_order", {
        confirmation_id: preview.confirmation_id,
      })
    ).order;
  for (const [i, status] of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    db.prepare("UPDATE orders SET created=? WHERE id=?").run(
      Date.now() - i * 15000,
      o.order_id,
    );
    assert.equal(
      (await run(id, "track_order", { order_id: o.order_id })).status,
      status,
    );
  }
  await assert.rejects(
    run(id, "cancel_order", { order_id: o.order_id }),
    /Too late/,
  );
});
