import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { fixture } from "./harness.js";
const cli = process.argv[2];
if (!cli)
  throw Error("Pass the installed MCP Inspector cli/build/index.js path.");
const app = await fixture();
try {
  const token = await app.token({ city: "Bengaluru", diet: "veg" });
  async function inspect(...args) {
    const { stdout } = await promisify(execFile)(process.execPath, [
      cli,
      app.base + "/mcp",
      "--transport",
      "http",
      "--header",
      "Authorization: Bearer " + token,
      ...args,
    ]);
    return JSON.parse(stdout);
  }
  const listing = await inspect("--method", "tools/list");
  const required = [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ];
  assert.deepEqual(listing.tools.map((t) => t.name).sort(), required.sort());
  assert.ok(listing.tools.every((t) => t.inputSchema && t.outputSchema));
  const result = await inspect(
    "--method",
    "tools/call",
    "--tool-name",
    "get_menu",
    "--tool-arg",
    "restaurant_id=R001",
  );
  assert.equal(result.structuredContent.restaurant.id, "R001");
  console.log(
    "PASS MCP Inspector CLI: authenticated tools/list (eight schema pairs) and get_menu(R001).",
  );
} finally {
  app.close();
}
