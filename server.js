import http from "node:http";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  db,
  row,
  profileSchema,
  opaque,
  issue,
  identify,
  specs,
  run,
  order,
} from "./commerce.js";
import { converse } from "./agent.js";
const derive = promisify(scrypt);
const assets = {
  "/": "index.html",
  "/login": "login.html",
  "/signup": "signup.html",
  "/profile": "profile.html",
  "/app.js": "app.js",
  "/shared.js": "shared.js",
  "/login.js": "login.js",
  "/signup.js": "signup.js",
  "/profile.js": "profile.js",
  "/style.css": "style.css",
};
const mimes = { html: "text/html", js: "text/javascript", css: "text/css" };
const active = new Set();
const credentials = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(8).max(128),
});
function reply(res, status, value) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw Error("Request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}
function message(e) {
  return e instanceof z.ZodError
    ? e.issues.map((i) => i.path.join(".") + " " + i.message).join(", ")
    : e.message;
}
function stream(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  return (type, data) =>
    res.write("event: " + type + "\ndata: " + JSON.stringify(data) + "\n\n");
}
const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    const post = req.method === "POST";
    if (
      req.headers.origin &&
      req.headers.origin !== process.env.PUBLIC_ORIGIN &&
      new URL(req.headers.origin).host !== req.headers.host
    )
      return reply(res, 403, { error: "Origin denied" });
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("cache-control", "no-store");
    if (req.method === "GET" && Object.hasOwn(assets, path)) {
      const file = assets[path];
      res.setHeader(
        "content-type",
        mimes[file.split(".").pop()] + "; charset=utf-8",
      );
      res.setHeader(
        "content-security-policy",
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'",
      );
      return res.end(
        await readFile(new URL("./public/" + file, import.meta.url)),
      );
    }
    if (
      post &&
      ["/api/eval/token", "/api/signup", "/api/login"].includes(path)
    ) {
      const b = await body(req);
      if (path === "/api/eval/token") {
        const p = profileSchema.parse(b);
        return reply(
          res,
          201,
          issue(
            db
              .prepare("INSERT INTO users(profile) VALUES(?)")
              .run(JSON.stringify(p)).lastInsertRowid,
          ),
        );
      }
      const { email, password } = credentials.parse(b);
      if (path === "/api/signup") {
        const p = profileSchema.parse(b.profile),
          salt = opaque(),
          hash = await derive(password, salt, 64);
        const inserted = db
          .prepare(
            "INSERT OR IGNORE INTO users(email,password,profile) VALUES(?,?,?)",
          )
          .run(email, salt + "." + hash.toString("hex"), JSON.stringify(p));
        if (!inserted.changes)
          return reply(res, 409, { error: "Email already registered" });
        return reply(res, 201, issue(inserted.lastInsertRowid));
      }
      const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
      const [salt, hash] = (u?.password || "dummy." + "00".repeat(64)).split(
        ".",
      );
      const test = await derive(password, salt, 64);
      if (!u || !timingSafeEqual(test, Buffer.from(hash, "hex")))
        return reply(res, 401, { error: "Invalid email or password" });
      return reply(res, 200, issue(u.id));
    }
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1],
      uid = token && identify(token);
    if (!uid) return reply(res, 401, { error: "Valid bearer token required" });
    if (path === "/mcp") {
      if (!post)
        return reply(res, 405, { error: "Use POST for stateless MCP" });
      const payload = await body(req);
      const mcp = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
      for (const [
        name,
        [description, inputSchema, outputSchema],
      ] of Object.entries(specs)) {
        mcp.registerTool(
          name,
          { description, inputSchema, outputSchema },
          async (args) => {
            try {
              const data = run(uid, name, args);
              return {
                structuredContent: data,
                content: [{ type: "text", text: JSON.stringify(data) }],
              };
            } catch (e) {
              return {
                isError: true,
                content: [{ type: "text", text: message(e) }],
              };
            }
          },
        );
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => mcp.close().catch(() => {}));
      await mcp.connect(transport);
      return await transport.handleRequest(req, res, payload);
    }
    if (path === "/api/profile") {
      if (req.method === "GET")
        return reply(res, 200, JSON.parse(row(uid).profile));
      if (req.method === "PUT") {
        if (active.has(uid))
          return reply(res, 409, { error: "A chat turn is running" });
        const p = profileSchema.parse(await body(req));
        db.prepare(
          "UPDATE users SET profile=?,cart='[]',preview=NULL,chat='{}' WHERE id=?",
        ).run(JSON.stringify(p), uid);
        return reply(res, 200, p);
      }
    }
    if (path.startsWith("/api/tools/") && post)
      return reply(res, 200, run(uid, path.slice(11), await body(req)));
    if (path === "/api/chat" && post) {
      const { text, acknowledge_unverified_allergies } = z
        .object({
          text: z.string().trim().min(1).max(1500),
          acknowledge_unverified_allergies: z.boolean().optional(),
        })
        .parse(await body(req));
      if (active.has(uid))
        return reply(res, 409, { error: "Finish the current turn first" });
      active.add(uid);
      const emit = stream(res);
      const client = new Client({ name: "genie-web", version: "1.0.0" });
      try {
        const transport = new StreamableHTTPClientTransport(
          new URL("http://127.0.0.1:" + server.address().port + "/mcp"),
          { requestInit: { headers: { Authorization: "Bearer " + token } } },
        );
        await client.connect(transport);
        const u = row(uid),
          state = JSON.parse(u.chat);
        const result = await converse({
          text,
          state,
          profile: JSON.parse(u.profile),
          acknowledgeUnverifiedAllergies:
            acknowledge_unverified_allergies === true,
          onUsage: (usage) => emit("model_usage", usage),
          tool: async (name, args) => {
            emit("tool", { name });
            const r = await client.callTool({ name, arguments: args });
            if (r.isError) throw Error(r.content[0].text);
            return r.structuredContent;
          },
        });
        if (result.kind === "paused" && JSON.parse(u.chat).confirm) {
          db.prepare(
            "UPDATE users SET preview=NULL WHERE id=? AND json_extract(preview,'$.confirmation_id')=?",
          ).run(uid, JSON.parse(u.chat).confirm);
        }
        db.prepare("UPDATE users SET chat=? WHERE id=?").run(
          JSON.stringify(state),
          uid,
        );
        for (const chunk of result.message.match(/.{1,38}(?:\s|$)|\S+\s*/g) ||
          [])
          emit("delta", { text: chunk });
        emit("done", result);
      } catch (e) {
        db.prepare(
          "UPDATE users SET chat=json_remove(chat,'$.confirm'),preview=NULL WHERE id=?",
        ).run(uid);
        emit("done", { kind: "error", message: message(e),...(e.code==="RATE_LIMITED"?{code:e.code,retry_at:e.retry_at}:{}) });
      } finally {
        active.delete(uid);
        res.end();
        await client.close();
      }
      return;
    }
    if (path.startsWith("/api/events/") && req.method === "GET") {
      const id = path.slice(12);
      order(uid, id);
      const emit = stream(res);
      let previous;
      const tick = () => {
        const o = order(uid, id);
        if (previous !== o.status)
          emit("status", { status: o.status, order_id: id });
        previous = o.status;
        if (["DELIVERED", "CANCELLED"].includes(previous)) res.end();
      };
      const timer = setInterval(tick, 1000);
      res.on("close", () => clearInterval(timer));
      tick();
      return;
    }
    return reply(res, 404, { error: "Route not found" });
  } catch (e) {
    if (!res.headersSent) reply(res, 400, { error: message(e) });
    else res.end();
  }
});
server.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST || "0.0.0.0",
  () => {
    console.log(
      "Twiggy Genie listening on http://localhost:" + server.address().port,
    );
    process.send?.({ port: server.address().port });
  },
);
