# NeuroRoute 2.0

NeuroRoute is a Next.js demonstration of a context-aware AI routing system, shown inside a small technology storefront. It decides how much reasoning a customer request needs, selects an appropriate model or deterministic path, assembles only relevant customer/product context, and records the route, quality checks, latency, and estimated cost.

## Run locally

### Requirements

- Node.js 20 or newer (the benchmark script uses Node's built-in TypeScript stripping).
- npm.
- Optional for live AI and persistent data: an OpenRouter API key and a Supabase project with the schema used by this application.

```bash
git clone https://github.com/lchinmayl/NeuroRoute_2.0_SNH.git
cd routing_model
npm install
Copy-Item .env.example .env.local   # PowerShell
# cp .env.example .env.local        # macOS/Linux
npm run dev
```

Open <http://localhost:3000>. The admin console is at `/admin`, and the dedicated cost comparison is at `/admin/savings`.

For a production build:

```bash
npm run build
npm run start
```

## Configuration and runtime modes

`.env.example` lists the supported variables. Put private values in `.env.local`; that file is ignored by Git.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL used by browser and server clients. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase public/anonymous key; access must still be protected by database policies. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only administrative database access. Never expose this value in client code or commit it. |
| `OPENROUTER_API_KEY` | Server-side model calls through OpenRouter. |
| `ADMIN_ACCESS_TOKEN` | Optional token used to protect admin API operations. |

The repository includes a public Supabase URL and anon key in `.env.example` as starter configuration. A working live deployment also needs valid service credentials, a configured database schema, and an OpenRouter key. Without the OpenRouter key, the chat pipeline uses its simulated/demo fallback. The health endpoint `/api/health` reports whether OpenRouter and Supabase admin credentials are detected and whether the request pipeline is in live or simulated mode; it does not prove that every database table or provider call is healthy.

## Screens

- `/` — Storefront with product catalog, search, cart, compare selection, and the AI shopping assistant. Ask a question, compare products, include cart context, or upload a product photo to exercise routing and product matching.
- `/admin` — Operator console with **Overview**, **Customers & History**, **Savings & Tests**, **Suggestions**, and **Settings**. It also contains expandable replay and benchmark tools and a same-question/different-customer demo.
- `/admin/savings` — Cost comparison against generic single-model reference setups, plus recorded request and semantic-cache details when available.

## How routing and savings work

The request pipeline builds a context packet, makes a routing decision, compiles an execution graph, runs graph stages, evaluates the response, and records a run. Simple verified lookups can use deterministic rules or semantic cache; more complex requests can use a low-cost router and right-sized generation model; conflicts and high-risk requests can use stronger escalation models or a human handoff. Product image matching uses a compact visual description and catalog matching, and can cache repeat image results.

The implementation's savings estimate combines cache hits, provider price selection, context trimming, and model-tier selection. The comparison baseline is a premium model with minimum estimated input/output sizes; it is a modeled counterfactual, not proof that an equivalent premium request was actually sent. A cache hit is counted as zero LLM generation cost, while infrastructure, embeddings, retrieval, and other non-generation costs may still exist. Use the benchmark and per-run cost fields to inspect quality and cost together. Figures in seeded/demo data are illustrative until replaced with representative production traffic and verified provider invoices.

## Useful commands

```bash
npm run dev       # Local development server
npm run build     # Production build and TypeScript validation
npm run start     # Serve the production build
npm test          # Vitest suite
npm run benchmark # Run the included competition benchmark
```

## Project layout

- `src/app/page.tsx` — storefront and shopping assistant.
- `src/app/admin/page.tsx` — operator dashboard.
- `src/app/admin/savings/page.tsx` — savings comparison screen.
- `src/app/api/` — chat, catalog, feedback, health, and admin endpoints.
- `src/lib/engines/` — context, cache, routing, graph execution, vision, and quality engines.
- `src/lib/openrouter/` — model API client and cost calculations.
- `src/lib/local-store.ts` — seeded in-memory demo state and local fallback persistence.
- `tests/neuroroute.test.ts` — routing, quality, savings, and benchmark tests.

## Notes

- The demo fallback and seeded records are useful for trying the interface without live credentials. In-memory state is not durable across server restarts.
- Do not put real customer data, API keys, or service-role credentials in public repositories, screenshots, or browser-exposed variables.
- The `lint` script currently invokes `next lint`; check compatibility with your installed Next.js version if you rely on that command.
