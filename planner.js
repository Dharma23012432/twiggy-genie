import { z } from "zod";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import {retryTime} from "./eval-progress.js";
try {
  process.loadEnvFile(fileURLToPath(new URL(".env", import.meta.url)));
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
export const model = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
export function requireKey() {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    try {
      const value = parseEnv(
        readFileSync(new URL(".env", import.meta.url), "utf8"),
      ).GEMINI_API_KEY;
      if (value?.trim()) process.env.GEMINI_API_KEY = value;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  if (!process.env.GEMINI_API_KEY?.trim())
    throw Error("Set GEMINI_API_KEY in the project .env to enable Genie.");
}

// The model is a read-only interpreter. Its only offered function describes a search.
const intent = z
  .object({
    dish: z.string().max(80).optional(),
    edit:z.enum(["set_quantity","add_quantity","swap"]).optional(),
    target_id:z.string().optional(),
    cuisine: z
      .enum([
        "South Indian",
        "Chinese",
        "Biryani",
        "Street Food",
        "Healthy",
        "Desserts",
        "North Indian",
        "Seafood",
      ])
      .optional(),
    max_total: z.number().int().positive().optional(),
    max_eta: z.number().int().positive().optional(),
    quantity: z.number().int().min(1).max(100).optional(),
    diet: z.enum(["veg", "jain", "nonveg", "eggetarian"]).optional(),
    allergens: z
      .array(
        z.enum([
          "peanut",
          "tree_nut",
          "dairy",
          "gluten",
          "egg",
          "soy",
          "shellfish",
        ]),
      )
      .optional(),
    min_spice: z.number().int().min(1).max(5).optional(),
    max_spice: z.number().int().min(1).max(5).optional(),
  })
  .strict();
export async function interpret(text, onUsage, items=[]) {
  requireKey();
  const isFixture =
    process.env.NODE_ENV === "test" &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEST_MODEL_URL || "");
  const url = isFixture
    ? process.env.TEST_MODEL_URL
    : "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  const options = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Bearer " + (isFixture ? "fixture" : process.env.GEMINI_API_KEY),
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_completion_tokens: 700,
      ...(model.startsWith("openai/gpt-oss-")?{reasoning_effort:"low"}:{}),
      messages: [
        {
          role: "system",
          content:
            "You plan food searches. The app already knows the user's city, diet, allergies and default budget and enforces them on every search. A named dish or cuisine is sufficient to search immediately. Also search when the user gives meaningful food constraints. Omit unspecified fields. Preserve explicit exclusions. Use English catalogue names, and only set dish for a dish name, not adjectives or courses. A rupee cap applies to the entire meal. Ask one question only when no actionable preference is given or the request cannot be represented safely. Never claim an order or change was made.",
        },
        {role:"system",content:"Interpret English and Hinglish cart edits with search_restaurants: set edit and target_id from the cart; quantity is absolute for set_quantity or incremental for add_quantity. For swap, dish is the replacement if specified. An affirmative with changes is an edit. For vague praise like something good ask one question. Cart: "+JSON.stringify(items.map(({id,name,quantity,spice_level})=>({id,name,quantity,spice_level})))},
        { role: "user", content: text },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "search_restaurants",
            description:
              "Extract food search constraints or ask for clarification.",
            parameters: z.toJSONSchema(intent),
          },
        },
        {
          type: "function",
          function: {
            name: "ask_clarification",
            description: "Ask one question when more information is needed.",
            parameters: {
              type: "object",
              properties: { question: { type: "string" } },
              required: ["question"],
              additionalProperties: false,
            },
          },
        },
      ],
      tool_choice: "required",
      parallel_tool_calls: false,
    }),
  };
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS) || 30000;
  let result;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      result = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const transient =
        e.name === "TimeoutError" ||
        e.name === "AbortError" ||
        e.name === "TypeError";
      if (!transient || attempt === 2) throw e;
      await delay(1000 * 2 ** attempt);
      continue;
    }
    if (result.status === 429) {
      const retry_at = retryTime(result.headers.get("retry-after"), attempt);
      await result.body?.cancel();
      if (
        process.env.EVAL_SCHEDULE_RETRIES === "1" ||
        attempt === 2 ||
        retry_at - Date.now() > 60000
      )
        throw Object.assign(
          Error(
            "Genie is waiting for more model capacity. Your cart is saved. Please try again after " +
              new Date(retry_at).toISOString(),
          ),
          { code: "RATE_LIMITED", retry_at },
        );
      await delay(Math.max(0, retry_at - Date.now()));
      continue;
    }
    if ([500, 502, 503, 504].includes(result.status) && attempt < 2) {
      await result.body?.cancel();
      await delay(1000 * 2 ** attempt);
      continue;
    }
    break;
  }
  if (!result.ok)
    throw Error(
      "Gemini returned HTTP " +
        result.status +
        ". Check provider credentials or quota.",
    );
  const data = await result.json(),
    call = data.choices?.[0]?.message?.tool_calls?.[0]?.function;
  onUsage?.({
    model: data.model || model,
    input_tokens: data.usage?.prompt_tokens ?? null,
    output_tokens: data.usage?.completion_tokens ?? null,
    function_name: call?.name ?? null,
  });
  if (!call || data.choices[0].message.tool_calls.length !== 1)
    throw Error("Please rephrase your food request.");
  if (call.name === "ask_clarification")
    return z
      .object({ question: z.string().trim().min(1).max(180) })
      .strict()
      .parse(JSON.parse(call.arguments));
  if (call.name !== "search_restaurants")
    throw Error("Unexpected language model tool.");
  return intent.parse(JSON.parse(call.arguments));
}
