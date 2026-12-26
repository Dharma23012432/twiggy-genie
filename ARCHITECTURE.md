# Architecture

```mermaid
flowchart LR
  UI[Browser] -->|POST chat / SSE| Genie[Genie planner]
  Genie -->|Food request and read-only tools| Gemini[Gemini tool-calling model]
  Gemini -->|Search arguments or clarification| Genie
  Genie -->|Bearer token, official SDK client| MCP[Streamable HTTP /mcp]
  Assistant[External MCP client] --> MCP
  MCP --> Commerce[Commerce service]
  REST[Commerce HTTP API] --> Commerce
  Commerce --> Catalog[Seeded JSON catalogue]
  Commerce --> DB[(SQLite)]
  UI -->|Order status stream| REST
```

## Components

- **server.js** handles authentication, profiles, static web assets, SSE and transport adapters. Each MCP request gets a stateless SDK transport and a server bound to the authenticated user. Genie calls the same HTTP endpoint as a third-party client.
- **commerce.js** indexes the supplied JSON catalogue at startup, defines tool schemas, calculates delivery estimates and implements all cart and order transitions. Structured results omit free-text restaurant descriptions, including the seeded prompt injections.
- **agent.js** keeps the last proposed confirmation, order ID and cart constraints in user-specific chat state. **planner.js** requires Gemini for food searches and validates its search or clarification function call. A whole-message approval submits the active preview. An approval containing a quantity edit creates a new preview. Refusal withdraws the outstanding approval. When a different client changes a cart, the stale placement fails and Genie shows the latest preview. Failed chat turns invalidate the pending preview.
- **public/** contains a small browser client. It reads the streamed tool names and reply chunks, refreshes the ticket from commerce, and subscribes to status updates after checkout. User and catalogue text is rendered with DOM text nodes.
- **eval.js** drives the chat over HTTP. **harness.js** starts a separate temporary server. **tests.test.js** also exercises direct commerce invariants and the official MCP client.

## State and checkout

Postgres (`pg.Pool` via `DATABASE_URL`, e.g. Neon pooled connection) holds users, hashed bearer tokens with expirations, and immutable order snapshots with a cancellation flag. When `DB_PATH=:memory:` (used by tests and evals), the app falls back to in-memory SQLite so automated runs never touch production data. Each user row contains one active cart, one outstanding preview and the chat state. Passwords use per-account salts and scrypt. Email login restores the existing user. Guest and evaluation identities use the same ownership checks. The browser keeps its bearer token in session storage.

Every commerce mutation runs within a transaction (`BEGIN` + `SELECT ... FOR UPDATE` row lock on Postgres; `BEGIN IMMEDIATE` on SQLite). A cart contains one restaurant’s dishes. Changing the cart invalidates its preview. Changing the profile clears the cart and preview, because the address, budget or eligibility may have changed. Preview creates a random, owner-scoped ID with a five-minute expiry. Placement rechecks availability, diet, allergens and total, then consumes the ID as it creates the order and clears the cart. Concurrent submissions on separate connections cannot create two orders from one preview.

Above ₹2,000, the first submission rotates the ID into a second challenge. Genie presents that challenge on a separate turn. External clients are responsible for displaying both approval requests to their users. The server can validate the IDs and sequence. Only the client observes what a human agreed to.

## Catalogue and delivery assumptions

The supplied `is_open` field is the simulation’s availability snapshot. Veg and Jain users can order only vegetarian items, with the extra Jain flag required for Jain users. Eggetarians can also order egg dishes. The service filters declared allergens and several explicit ingredient cues in dish names. Decisions reflect catalogue labels. Prices are integer rupees, with no added fees or tax simulation.

ETA is the dish preparation time plus great-circle distance divided by 24 km/h, rounded up to whole travel minutes. Profiles accept latitude and longitude. With no coordinates the app uses the selected city centre. The address line is stored as supplied and is not geocoded.

The order simulator derives status from creation time, advancing one stage every 15 seconds. Stages are PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Cancellation is available through ACCEPTED. Computing the stage from persisted time preserves progress across restarts. The authenticated event stream emits changes and closes on delivery or cancellation.

## HTTP surface

| Route | Purpose |
| --- | --- |
| POST /api/eval/token | Create a fresh user with the supplied profile |
| POST /api/signup | Register with email, password and profile |
| POST /api/login | Issue a new user session |
| GET, PUT /api/profile | Read or replace the authenticated profile |
| POST /api/tools/{name} | Commerce JSON API using the MCP tool’s argument schema |
| POST /mcp | Official stateless Streamable HTTP transport |
| POST /api/chat | Stream tool calls, reply chunks and a final result |
| GET /api/events/{order_id} | Stream status changes for an owned order |

SQLite and the in-process per-user chat lock suit a single application instance with persistent storage. A multi-instance deployment would need shared transactional storage and coordinated conversation updates. This project simulates fulfillment and has no payment or delivery-provider integration.

