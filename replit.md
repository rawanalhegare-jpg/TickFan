# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Structure

```text
artifacts-monorepo/
├── artifacts/              # Deployable applications
│   └── api-server/         # Express API server
├── lib/                    # Shared libraries
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/                # Utility scripts (single workspace package)
│   └── src/                # Individual .ts scripts, run via `pnpm --filter @workspace/scripts run <script>`
├── pnpm-workspace.yaml     # pnpm workspace (artifacts/*, lib/*, lib/integrations/*, scripts)
├── tsconfig.base.json      # Shared TS options (composite, bundler resolution, es2022)
├── tsconfig.json           # Root TS project references
└── package.json            # Root package with hoisted devDeps
```

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references. This means:

- **Always typecheck from the root** — run `pnpm run typecheck` (which runs `tsc --build --emitDeclarationOnly`). This builds the full dependency graph so that cross-package imports resolve correctly. Running `tsc` inside a single package will fail if its dependencies haven't been built yet.
- **`emitDeclarationOnly`** — we only emit `.d.ts` files during typecheck; actual JS bundling is handled by esbuild/tsx/vite...etc, not `tsc`.
- **Project references** — when package A depends on package B, A's `tsconfig.json` must list B in its `references` array. `tsc --build` uses this to determine build order and skip up-to-date packages.

## Root Scripts

- `pnpm run build` — runs `typecheck` first, then recursively runs `build` in all packages that define it
- `pnpm run typecheck` — runs `tsc --build --emitDeclarationOnly` using project references

## Packages

### `artifacts/api-server` (`@workspace/api-server`)

Express 5 API server. Routes live in `src/routes/` and use `@workspace/api-zod` for request and response validation and `@workspace/db` for persistence.

- Entry: `src/index.ts` — reads `PORT`, starts Express
- App setup: `src/app.ts` — mounts CORS, JSON/urlencoded parsing, routes at `/api`
- Routes: `src/routes/index.ts` mounts sub-routers; `src/routes/health.ts` exposes `GET /health` (full path: `/api/health`)
- Depends on: `@workspace/db`, `@workspace/api-zod`
- `pnpm --filter @workspace/api-server run dev` — run the dev server
- `pnpm --filter @workspace/api-server run build` — production esbuild bundle (`dist/index.cjs`)
- Build bundles an allowlist of deps (express, cors, pg, drizzle-orm, zod, etc.) and externalizes the rest

### `lib/db` (`@workspace/db`)

Database layer using Drizzle ORM with PostgreSQL. Exports a Drizzle client instance and schema models.

- `src/index.ts` — creates a `Pool` + Drizzle instance, exports schema
- `src/schema/index.ts` — barrel re-export of all models
- `src/schema/<modelname>.ts` — table definitions with `drizzle-zod` insert schemas (no models definitions exist right now)
- `drizzle.config.ts` — Drizzle Kit config (requires `DATABASE_URL`, automatically provided by Replit)
- Exports: `.` (pool, db, schema), `./schema` (schema only)

Production migrations are handled by Replit when publishing. In development, we just use `pnpm --filter @workspace/db run push`, and we fallback to `pnpm --filter @workspace/db run push-force`.

### `lib/api-spec` (`@workspace/api-spec`)

Owns the OpenAPI 3.1 spec (`openapi.yaml`) and the Orval config (`orval.config.ts`). Running codegen produces output into two sibling packages:

1. `lib/api-client-react/src/generated/` — React Query hooks + fetch client
2. `lib/api-zod/src/generated/` — Zod schemas

Run codegen: `pnpm --filter @workspace/api-spec run codegen`

### `lib/api-zod` (`@workspace/api-zod`)

Generated Zod schemas from the OpenAPI spec (e.g. `HealthCheckResponse`). Used by `api-server` for response validation.

### `lib/api-client-react` (`@workspace/api-client-react`)

Generated React Query hooks and fetch client from the OpenAPI spec (e.g. `useHealthCheck`, `healthCheck`).

### `artifacts/tickfan` (`@workspace/tickfan`)

React + Vite frontend — the main TickFan sports ticketing application. **Investor/demo ready — final polish complete.**

- 17 pages: Home, Matches, EventDetails, Checkout, Marketplace, FanDashboard, MyTickets, VerifyTicket, OrganizerDashboard, OrganizerAnalytics, AdminDashboard, CreateEvent, About, FAQ, Contact
- **Real data**: `src/hooks/use-football.ts` — React Query hooks calling `/api/football/*` backend proxy
- **Fallback**: `src/data/mock.ts` — mock data for non-football pages and when API is unavailable
- `src/hooks/use-api.ts` — unified data hooks (prefers live football data, falls back to mock)
- `src/components/MatchCard.tsx` — displays real team logos, league badges, competition info; supports `trendingRank` prop for top UCL matches

#### Feature: Anti-Scalping Protection System
- `mock.ts` — `priceCapStatus`, `suspicious`, `suspiciousReason`, `purchaseLimit`, `escrowProtected`, `antiScalpingConfig`
- `ResaleCard.tsx` — price cap bar, suspicious flag, escrow indicator, seller trust score
- `Marketplace.tsx` — safe/flagged filter tabs, scalper alert banner, sell CTA
- `Checkout.tsx` — anti-scalping panel (quantity limiter max 4, escrow notice, security badges)
- `OrganizerDashboard.tsx` — gate scanner, live check-in feed, suspicious resale table with block/ban actions
- `AdminDashboard.tsx` — anti-scalping summary banner, event-level scalping monitor, fraud & scalping alerts table

#### Feature: Smart QR Ticket Verification
- `VerifyTicket.tsx` — manual/QR scanner modes, 4 demo codes, detailed verification results (venue/seat/holder/resale history), gate validation concept panel, security stats
- `TicketCard.tsx` — live 30s countdown timer, status badges (Valid/Pending/Used/Resold/Suspicious), dynamic QR lock, purchase count dots
- `MyTickets.tsx` — tabs: Upcoming / Pending / Past / Flagged; anti-scalping info strip

#### Feature: Intelligent Match Discovery
- `Home.tsx` — "Trending This Week" (UCL matches, ranked 1–3), "Near You" (London/Madrid geo), "Recommended for You" (personalized feed, live data) sections; sign-in CTA for personalization; "TickFan Shield" protection showcase section (6 protection feature cards on dark navy background)
- `Matches.tsx` — trending rank badges (🔥 #1–3) overlaid on top UCL match cards
- `FanDashboard.tsx` — Recommended, Near You, Trending This Week sections in sidebar/main column using live football data

#### Final Polish (2026)
- `EventDetails.tsx` — Fan Protection Guarantee panel (4 tiles: Anti-Scalping/Price Cap/QR/Escrow), fan reviews section, available ticket counter, trust icons in sidebar, anti-scalping warning badge in checkout sidebar
- `OrganizerAnalytics.tsx` — expanded: KPI strip (Revenue/Tickets/Check-ins/Flags), revenue bar chart, ticket tier pie chart, check-in trend line chart, top events table with fill-rate bars, anti-scalping performance summary
- `CreateEvent.tsx` — sport category dropdown, anti-scalping settings panel with toggles (price cap/purchase limit/ID requirement), success state with confirmation screen
- `DashboardLayout.tsx` — expanded sidebar links for all roles (Organizer: Attendees + Anti-Scalping; Admin: Fraud Alerts + Verify Queue + Users; Fan: Saved Events)

### `artifacts/api-server` football proxy (`src/routes/football.ts`)

API-Football (v3.football.api-sports.io) proxy with:
- **Free plan limitations**: seasons 2022–2024 only, 100 req/day
- **Strategy**: fetches 2024-season late fixtures (Apr–Jun 2025) from UCL, Europa, PL, La Liga, Bundesliga, Serie A
- **Caching**: 6-hour in-memory cache to respect the 100 req/day limit
- **Priority sort**: UCL/Europa League shown first, then domestic leagues
- Routes: `/api/football/upcoming`, `/api/football/fixture/:id`, `/api/football/search`, `/api/football/standings`
- `API_FOOTBALL_KEY` secret must be set in Replit Secrets

### `scripts` (`@workspace/scripts`)

Utility scripts package. Each script is a `.ts` file in `src/` with a corresponding npm script in `package.json`. Run scripts via `pnpm --filter @workspace/scripts run <script>`. Scripts can import any workspace package (e.g., `@workspace/db`) by adding it as a dependency in `scripts/package.json`.
