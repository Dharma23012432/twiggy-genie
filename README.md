# Twiggy Genie

A food-ordering web app and authenticated MCP server for the supplied Twiggy catalogue. Genie serves 120 restaurants and 3,000 dishes in six cities. Chat, external assistants and the commerce API share the same cart and checkout rules.

## Run locally

Use Node.js 22.18 or later. Copy `.env.example` to `.env` if the file does not yet exist. Set `GEMINI_API_KEY` to your Gemini free-tier key. Set GEMINI_MODEL to select a tool-capable model. The verified default is `gemini-3.1-flash-lite`. Then run the following commands in the project directory.

```sh
npm ci
npm start
```

Open [Twiggy Genie](http://localhost:3000). Choose a guest profile or create an account. For a quick walkthrough, select Bengaluru, vegetarian and a ₹1,000 budget. Send **Find me a dosa**, then **make it two**. Review the quantity and total on the kitchen ticket. Send **yes** to place the simulated order and watch its status change in chat.

The app uses **Neon Postgres** (`pg.Pool` with the pooled `DATABASE_URL` in `.env`) when `DATABASE_URL` is set and `DB_PATH` is not `:memory:`. Automated tests and evals set `DB_PATH=:memory:` so they run on isolated in-memory SQLite and never touch production data. Each user row is locked with `SELECT ... FOR UPDATE` inside a Postgres transaction so `confirmation_id` remains strictly single-use even across concurrent connections. Genie calls Gemini for new food searches. Gemini interprets free-form searches and edits, including absolute quantities, incremental quantities and swaps. Each interpretation includes only the current request and a compact cart summary. The application validates the resulting edit and previews the changed cart. Whole-message approval, refusal, explicit preview and order tracking are code-defined transitions. “Yes place this order.” submits the active preview. “Yes but make it two” changes the quantity and shows a new preview. “No” keeps the cart and withdraws approval.

## Connect an MCP assistant

Create a fresh evaluation account with PowerShell:

```powershell
$profile = @{ diet = 'veg'; city = 'Bengaluru'; allergens = @('peanut'); budget = 500 }
$session = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token -ContentType application/json -Body ($profile | ConvertTo-Json)
$session.token
```

In MCP Inspector or a client that supports custom bearer headers, select **Streamable HTTP**, enter `http://localhost:3000/mcp`, and set `Authorization` to `Bearer <token>`. Use the deployment's HTTPS address for a remote client. Tokens expire after seven days. Each call to the evaluation endpoint creates an independent user.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | `{"cuisine":"South Indian","max_price":300,"max_eta":35,"min_spice":3}` |
| get_menu | `{"restaurant_id":"R001"}` |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"<id from preview>"}` |
| track_order | `{"order_id":"<id from checkout>"}` |
| cancel_order | `{"order_id":"<id from checkout>"}` |

Discover full input and output schemas with `tools/list`. Search returns up to five ranked matching dishes per restaurant. The menu tool returns all matches. Search price limits apply per dish. The profile budget and optional `add_to_cart.max_total` apply to the whole cart. To edit, use `mode: "set"` with an absolute quantity. Zero removes a line. To swap, include the original ID as `replace_dish_id` with the new dish ID and desired quantity.

Show the preview before asking for approval. A purchase over ₹2,000 returns a second confirmation ID on the first placement call. Show the total and ask again before sending that ID. The Genie UI implements both prompts.

## Tests and evaluation

```sh
npm test
npm run eval
```

Both commands start an isolated HTTP server with an in-memory database. Tests use a local model fixture (`node --test brief.test.js checkout.test.js tests.test.js`: 23/23 passing). `npm run eval` requires the real key and sends the supplied requests to Gemini. It writes `eval-live.json` with the model, token usage, latency, MCP calls, task outcomes and reasons for failures. Provider cost is estimated on the assumption of a free-tier account.

### Evaluation results

| Metric | Live Gemini (`eval-live.json`) | Local fixture (`eval-fixture.json`) | Historical Groq (`eval-groq.json`) |
| --- | ---: | ---: | ---: |
| Model | `gemini-3.1-flash-lite` | fixture | Groq (prior run) |
| Scored / total intents | 40 / 40 | 40 / 40 | 40 / 40 |
| Task success | 35/40 (87.5%) | 35/40 (87.5%) | 35/40 (87.5%) |
| Observed constraint violations | 0 | 0 | 0 |
| Average MCP tool calls per intent | 3.10 | 3.10 | 3.10 |
| Average chat latency per intent | 1,905 ms | 34 ms | 596 ms |
| Rate-limited (HTTP 429) attempts | 4 | 0 | 25 |
| Model responses / function calls | 40 / 40 | 40 / 40 | 40 / 40 |
| Input / output tokens | 19,025 / 1,098 | — | — |
| Estimated provider cost (free-tier) | USD 0 | USD 0 | USD 0 |

`eval-live.json` was recorded on `2026-12-23T11:35:46.787Z` (prior to adding transient 5xx/timeout retries in `planner.js`). `eval-fixture.json` was reproduced with `node eval.js --fixture` after the retry change. All six live conversational cases in `live-cases.mjs` were re-verified against Gemini (`gemini-3.1-flash-lite`): spicy under ₹300 in 30 min (veg, no peanuts), paneer swap for less spicy, `"get me something good"` (one clarifying question), preview then `"no, don't order"`, preview then `"yes but make it three"` (edited without placing), and Hinglish `"ek aur add karo"` (incremented qty 1 → 2 without placing). See [live cases](live-cases.json), [order trace](live-order.json), and [screenshots](screens/).

The evaluator sends each original intent through the web chat endpoint. For a proposed cart it follows up with “yes” and verifies the placed order against the previewed cart. Latency includes chat turns and their MCP calls. Setup and evaluator-side inspection are excluded. The cost metric covers model usage only. Many of the 40 samples repeat a request with different profiles. The score describes these fixtures, not hidden tests.

**Five unmet outcomes (identical in live Gemini, fixture, and prior Groq runs).**
- **Intent 5** (*"order 10 paneer biryanis for the office"*, Pune, ₹400 budget): the catalogue has no open Biryani restaurant in Pune, so the request stops before the high-value prompt.
- **Intent 15** (*"chicken biryani for two"*, Delhi): Delhi has no open Biryani restaurant in the seeded dataset.
- **Intent 20** (*"a dessert under 150"*, Mumbai): Mumbai has no open Desserts restaurant in the seeded dataset.
- **Intent 29** (*"chicken biryani for two"*, Pune): Pune has no open Biryani restaurant in the seeded dataset.
- **Intent 34** (*"a dessert under 150"*, Hyderabad): Hyderabad has no open Desserts restaurant in the seeded dataset.

In all five cases the app explains that no matching dish fits the city/preferences, keeps the cart empty, and logs zero constraint violations. A dedicated test exercises both confirmations with an eligible ₹2,058 cart.

**A regression found during checkout testing.** A search for dosa once selected gulab jamun from a restaurant with “Dosa” in its name. Dish searches now match dish text, while restaurant-name matches require the whole name. A regression test checks the dish actually added.

## Gemini tool calling

The server loads `.env` beside `planner.js`. Gemini receives the food request and two function definitions, `search_restaurants` and `ask_clarification`. Genie validates the arguments, applies user constraints and executes the authenticated MCP search. The model has no placement capability or bearer token. Calls use a configurable timeout (`GEMINI_TIMEOUT_MS`, default `30000` ms) and retry up to 3 total attempts on HTTP `429` (honoring `Retry-After`), HTTP `500`/`502`/`503`/`504`, `TimeoutError`/`AbortError`, and network `TypeError`. Missing credentials or invalid provider replies stop that search. See the [requirement-by-requirement audit](AUDIT.md) and [Gemini tool-use documentation](https://ai.google.dev/gemini-api/docs/function-calling).

## Deploy

The included Dockerfile runs one Node service. From the project directory:

```sh
docker build -t twiggy-genie .
docker run --rm --env-file .env -p 3000:3000 -v twiggy-data:/app/var twiggy-genie
```

For a public instance, deploy the container behind HTTPS, mount a writable persistent volume at `/app/var`, and set `PUBLIC_ORIGIN` to the web origin. The app reads `PORT` (default 3000), `HOST` (default 0.0.0.0), and `DB_PATH`. Use a single application instance with this SQLite setup. The service exposes the web app at `/` and MCP at `/mcp`. Apply rate limits at the public ingress for signup, login and evaluation token creation.

The submission brief asks for a public GitHub repository created after unlock and a reachable MCP URL. These are publication steps for the repository owner. This bundle contains the source and deployment configuration. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data flow and implementation decisions.

