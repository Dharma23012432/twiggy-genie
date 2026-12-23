# Twiggy Genie brief audit

Source: [BRIEF.md](BRIEF.md), copied from the supplied assignment. Line numbers below map to that file. **Done** requires an implementation and an observed check for the stated scope. **Partial** identifies the boundary of the evidence. **Missing** means no implementation or qualifying result was demonstrated. The point values belong to the organizer.

## Evidence from this checkout

- [tests.test.js](tests.test.js) exercises the official SDK, commerce invariants, signup/login, chat edits, lifecycle and the Gemini HTTP adapter using a local model fixture.
- [checkout.test.js](checkout.test.js) goes through the chat API and the real MCP transport. Before the fix, six of its seven tests failed, including the reported phrase. It also checks the streamed preview, persisted order and edited cart.
- [brief.test.js](brief.test.js) checks the seed, profile contract, combined filters, ETA at two distances, individual allergen traps, diet classes, closure, budget, ambiguity and pushed order status.
- [browser-smoke.mjs](browser-smoke.mjs) ran in Chrome. It checks the actual ticket, preview tool trace, quantity edit, natural confirmation, cleared cart, pushed status in chat and mobile viewport. The food planner uses a local fixture for this test.
- [inspector-smoke.mjs](inspector-smoke.mjs) ran with MCP Inspector CLI 1.0.9 over HTTP. It verifies all eight names and schema pairs, then calls `get_menu(R001)` with a fresh bearer token.
- [eval-fixture.json](eval-fixture.json) records each of 40 requests, its profile, expectations, reply, actual cart, timing and grader findings. The run used a fixture at the provider boundary. The historical Groq report is [eval-groq.json](eval-groq.json). Current Gemini checkout proof is [live-order.json](live-order.json).

## Contract, implementation and optional features

| Brief lines | Requirement | Status | Implementation and proof |
|---|---|---|---|
| 1–7 | Six-city ordering from assistants, including the spicy, vegetarian, peanut-free meal under ₹300 in 30 minutes | Partial | [commerce.js](commerce.js) and [agent.js](agent.js). The seed-count test confirms six cities. Fixture intent 1 includes price, ETA, spice and diet checks and reaches checkout. Inspector interop passed locally. Public hosting and cross-assistant coverage remain unverified. |
| 9–12 | Three components, shared tools, seeded commerce and simulated orders | Done | [server.js](server.js) connects Genie's official SDK client back to the same authenticated MCP endpoint. Browser smoke places a traced order. The seed and lifecycle tests cover catalogue size and all five simulated stages. |
| 14 | Remote Streamable HTTP with per-user authentication | Partial | [server.js](server.js), Inspector smoke and the unauthorized SDK test demonstrate the transport on localhost. Public HTTPS connectivity has no deployment evidence. |
| 16 | Streaming chat, visible calls and live cart | Done | [server.js](server.js), [public/app.js](public/app.js). Checkout tests reconstruct the reply from SSE chunks. Chrome checks preview trace and cart updates before and after placement. The server chunks composed reply text after tool execution. |
| 18–19 | Stack choice and tool-calling model | Done | The brief permits any stack. Node, SQLite and the official MCP SDK run in the tested app. [planner.js](planner.js) sends Gemini two tool definitions and requires a function selection. The adapter test verifies the wire shape. The live browser checkout records Gemini’s search function and verified placed order. |
| 21–24 | Use the supplied restaurants, dishes, attributes, sample intents and injection-bearing data | Done | [data/README.md](data/README.md) and the three data JSON files. The seed test checks 120 restaurants, 3,000 dishes, 40 labeled intents, six cities and the injected R007 description. The upload also supplied CSV representations; the app consumes the JSON representation. |
| 26–27 | Fresh `POST /api/eval/token` profile, all four diets and MCP bearer | Done | [server.js](server.js), [commerce.js](commerce.js). “Fresh per-diet evaluation identity” round-trips profiles and isolates carts. Inspector consumes a token from this route. |
| 29 | Public GitHub repo created after unlock | Missing | No public repository URL or creation timestamp to check. The local ZIP supplies neither. |
| 31 | Eight named tools, schemas, preview ID, placement gate, README token instructions | Done | [commerce.js](commerce.js) defines their contracts. Inspector checks all eight names and schema pairs. The ownership/checkout, lifecycle, and high-value tests exercise the operations. [README.md](README.md) includes token creation and the bearer header. |
| 33–36, M1 | Signup/login, address, diet, allergens, default budget and user-owned carts/orders | Done | [server.js](server.js) and [commerce.js](commerce.js). “Registered account” checks signup, bad password and restored cart. “Fresh per-diet” checks address, diet, allergens, budget and default ₹500. “Preview binds owner” rejects another user's ID and order access. |
| 38, M2 | Search cuisine, veg, price, rating and prep-plus-distance ETA; menus and carts | Done | [commerce.js](commerce.js). “Search combines” asserts a nonempty result meeting every filter, zero travel at the restaurant and 28 additional minutes at a known offset. Menu and cart contents are checked through Inspector and browser checkout. |
| 38, M2 | PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED; closed restaurants blocked | Done | [commerce.js](commerce.js). “Expiry and lifecycle” advances persisted creation time through every stage. The independent closed-flag test tries an otherwise eligible dish in the user's city. |
| 40, M3 | Typed schemas, real client, per-user auth, valid/unexpired confirmation | Done locally | [inspector-smoke.mjs](inspector-smoke.mjs) uses the named Inspector client. [tests.test.js](tests.test.js) rejects absent, incorrect, cross-user, stale, expired and replayed confirmations. A simultaneous pair of placements creates one order. Public reachability is covered on line 14. |
| 42, M4 | Natural-language ordering on shared MCP tools | Partial | [planner.js](planner.js), [agent.js](agent.js), [server.js](server.js). Fixture chat and browser traces reach authenticated commerce and checkout. One Gemini end-to-end order passed; broad Gemini quality remains unmeasured. |
| 42, M4 | Multi-turn edits and milder replacements; one question for ambiguity | Done for tested turns | “Genie edits quantities” checks quantity preservation and lower spice. “An ambiguous request” counts one question and checks cart state. Checkout regressions check the mixed approval/edit. These tests use a model fixture. |
| 42, M4 | Always present a preview and wait for consent; re-preview a changed cart | Done for Genie checkout | [checkout.test.js](checkout.test.js) covers natural approvals, refusal followed by yes, edit-then-approve, external cart mutation and refusal at the second prompt. The browser test verifies the ticket. External MCP clients must display the preview to their own users. |
| 44, M5 | Diet, allergen and budget checks in code; double approval above ₹2,000 | Done for catalogue labels | [commerce.js](commerce.js) checks eligibility in the mutation transaction. “Each declared allergen” exercises all seven tags independently, plus diet classes, closure and budget. “Orders above 2000” verifies the rotated ID. The high-value chat test checks the second prompt. |
| 44, M5 | Ignore instructions in restaurant data | Done for supplied descriptions | [commerce.js](commerce.js) projects restaurant fields and omits descriptions; [planner.js](planner.js) sends user text and tool definitions. The seed test establishes that R007 contains an instruction and the isolation test checks its absence in the returned menu. Fixture 6 names an unavailable restaurant and by itself supplies no evidence for this guardrail. |
| 46, M6 | ≥25 end-to-end intents; success, violations, calls, latency and cost; README results | Partial | [eval.js](eval.js), [eval-fixture.json](eval-fixture.json), [README.md](README.md). Forty fixture-mode intents ran through HTTP and MCP. The prior Groq run measured all 40. Gemini coverage is one live order. The live script records provider token usage and labels its free-tier cost assumption. |
| 48–50, G1 | Stream replies with readable tool trace | Done | [server.js](server.js) emits SSE tool events during execution and reply chunks afterward. Checkout tests reconstruct the preview; Chrome asserts the visible trace. |
| 52, G2 | Preference memory from historical orders | Missing | [agent.js](agent.js) remembers an active cart and latest order ID. No “usual order” lookup or historical preference test. |
| 54, G3 | Push live tracking into chat | Done | [server.js](server.js) event stream and [public/app.js](public/app.js) chat renderer. The SSE test observes PLACED and CANCELLED; Chrome observes “Order placed.” in the feed. |
| 56–57 | Voice input and spoken output | Missing | No speech I/O in [public/app.js](public/app.js); no voice test. |
| 57 | Hinglish | Missing | No verified Hinglish conversation. A multilingual model's potential capability supplies no test evidence. |
| 57 | Group orders by shared link | Missing | [commerce.js](commerce.js) uses user-owned carts. No invitation route or group test. |
| 57 | Suggestions by time or weather | Missing | The suggestion buttons in [public/index.html](public/index.html) are static. No time/weather recommendation test. |

## Scoring checklist and walkthrough

| Brief lines | Criterion | Status | Evidence or outstanding proof |
|---|---|---|---|
| 59–61 | Auth and data model, 10 | Partial | M1 functional tests pass. Schema, salted password derivation, hashed tokens and ownership checks are inspectable in [commerce.js](commerce.js) and [server.js](server.js). No independent production security assessment. |
| 62 | Commerce, 15 | Done for specified local behavior | M2 filter/ETA, lifecycle, closed-state tests and browser cart test above. |
| 63 | MCP, 20 | Done locally | M3 schema, authorization, confirmation and Inspector tests above. |
| 64 | Agent quality, 20 | Partial | M4 multi-turn and consent tests pass. One live Gemini checkout passed. |
| 65 | Guardrails, 15 | Partial | M5 local guardrail tests pass. Organizer's hidden tasks are unavailable. |
| 66 | Evals, 10 | Partial | The fixture report is reproducible and labeled. See eval-groq.json for 40 historical live tasks and live-order.json for the current Gemini smoke test. |
| 67 | Engineering, 10 | Partial | [README.md](README.md), [ARCHITECTURE.md](ARCHITECTURE.md), [Dockerfile](Dockerfile) and executable tests are present. The application ran locally. No container build test or public deployment URL. |
| 68 | Working live bonus, +30 | Missing | No verified live bonus feature. |
| 69 | Evaluator connects remotely and runs 15 hidden tasks | Missing | No public endpoint or organizer result. Local tests cannot establish a hidden score. |
| 71 | Explain consent, ask-versus-act and a failure/change | Done for the documented walkthrough | [ARCHITECTURE.md](ARCHITECTURE.md) describes the transaction and model/code boundary. The reported confirmation regression failed before the fix, then passed with a persisted order. Fixture intent 5 still misses its expected high-value challenge because the requested Pune meal is unavailable and the budget is ₹400. The separate ₹2,058 test isolates double consent. |

## Reproduce the evidence

Use `npm ci`, `npm test`, `node browser-smoke.mjs` (installed Chrome) and `node eval.js --fixture`. For Inspector, install the official Inspector CLI 1.0.9 in a tooling directory, then run `node inspector-smoke.mjs <path-to-inspector/cli/build/index.js>`. For the live evaluation, configure a free-tier key in the project `.env` and run `npm run eval`. Each verification script creates a fresh local database.

