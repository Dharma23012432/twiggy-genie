import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
export async function fixture({ live = false,evalRetries=false } = {}) {
  let stub;
  if (!live) {
    stub = createServer((req, res) => {
      req.resume();
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                tool_calls: [
                  { function: { name: "search_restaurants", arguments: "{}" } },
                ],
              },
            },
          ],
        }),
      );
    });
    stub.listen(0, "127.0.0.1");
    await once(stub, "listening");
  }
  const child = fork(new URL("./server.js", import.meta.url), [], {
    env: {
      ...process.env,
      ...(live
        ? { NODE_ENV: "production", TEST_MODEL_URL: "" }
        : {
            NODE_ENV: "test",
            TEST_MODEL_URL: "http://127.0.0.1:" + stub.address().port,
            GEMINI_API_KEY: "fixture",
          }),
      DB_PATH: ":memory:",
      EVAL_SCHEDULE_RETRIES:evalRetries?"1":"0",
      PORT: "0",
      HOST: "127.0.0.1",
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const [ready] = await Promise.race([
    once(child, "message"),
    once(child, "exit").then(([code]) => {
      throw Error("Server exited " + code);
    }),
  ]);
  const base = "http://127.0.0.1:" + ready.port;
  async function api(path, data, token) {
    const r = await fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + (token || ""),
      },
      body: JSON.stringify(data),
    });
    if (path === "/api/chat" && r.ok) {
      const events = (await r.text())
        .trim()
        .split("\n\n")
        .map((frame) => {
          const [type, payload] = frame.split("\n");
          return [type.slice(7), JSON.parse(payload.slice(6))];
        });
      return {
        chunks: events.filter((e) => e[0] === "delta").map((e) => e[1].text),
        usage: events.filter((e) => e[0] === "model_usage").map((e) => e[1]),
        calls: events.filter((e) => e[0] === "tool").map((e) => e[1].name),
        ...events.at(-1)[1],
      };
    }
    const result = await r.json();
    if (!r.ok) throw Error(result.error);
    return result;
  }
  return {
    base,
    api,
    token: async (p) => (await api("/api/eval/token", p)).token,
    close: () => {
      child.kill();
      stub?.close();
    },
  };
}
