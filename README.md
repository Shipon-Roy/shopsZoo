# ShopsZoo

Production-ready, scalable full-stack e-commerce platform built with Next.js (App Router), TypeScript, MongoDB and Auth.js.

One integrated application: customer storefront + admin dashboard (Super Admin / Moderator RBAC) in a single repository.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, React 19, TypeScript) |
| Styling | Tailwind CSS 4 + shadcn/ui + Lucide React |
| Forms | React Hook Form + Zod |
| Charts | Recharts |
| Database | MongoDB + Mongoose |
| Auth | Auth.js (next-auth v4, credentials + JWT sessions) |
| Testing | Vitest |

**Not used (by design):** TanStack Query, Zustand, Redis, Cloudinary, Nodemailer, Stripe, SSLCommerz, separate Express backend, separate repositories.

## Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env.local
#    fill in MONGODB_URI and NEXTAUTH_SECRET

# 3. Seed roles, permission catalog and the Super Admin account
npm run seed:admin

# 4. Run the dev server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Health check: [http://localhost:3000/api/health](http://localhost:3000/api/health)

Sign in at [/login](http://localhost:3000/login) with the Super Admin credentials you put in `.env.local` (`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`).

### Environment Variables

| Key | Required | Description |
|---|---|---|
| `MONGODB_URI` | ✅ | `mongodb://` or `mongodb+srv://` connection string |
| `NEXTAUTH_SECRET` | ✅ | Auth.js signing secret (≥ 32 chars in production) |
| `NEXTAUTH_URL` | Production | Base URL of the app |
| `SUPER_ADMIN_EMAIL` | Seed | Email of the Super Admin created by `npm run seed:admin` |
| `SUPER_ADMIN_PASSWORD` | Seed | ≥ 8 chars, with a letter and a number |
| `SUPER_ADMIN_NAME` | Seed | Display name (default `ShopsZoo Admin`) |
| `TEST_MONGODB_URI` | Optional | Test database for `npm test` (see Testing) |

All secrets live in `.env.local` (git-ignored). `.env.example` documents the keys and is safe to commit.

> **Network note:** if `mongodb+srv://` fails on your network (SRV lookups blocked by the local DNS resolver), use the equivalent non-SRV form instead — `mongodb://user:pass@<shard-host>:27017,<shard-host>:27017,<shard-host>:27017/dbname?replicaSet=<set-name>&authSource=admin&tls=true`. The SRV record can be inspected with `nslookup -type=SRV _mongodb._tcp.<cluster-host>`.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run the Vitest suite once (unit + integration) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run seed:admin` | Idempotently seed roles, permission catalog and the Super Admin |

## Project Structure

```
src/
├── app/
│   ├── (auth)/           # Login / register pages          [Phase 2 ✅]
│   ├── (store)/          # Customer storefront             [Phase 3]
│   ├── dashboard/        # Admin shell + overview          [Phase 2 ✅, modules in Phase 4]
│   └── api/              # Route Handlers (thin; logic lives in services)
├── components/           # ui / auth / dashboard / shared components
├── lib/
│   ├── db/               # Cached Mongoose connection
│   ├── errors/           # ApiError + centralized route handler wrapper
│   ├── auth/             # Auth.js config, session, server-side guards
│   ├── permissions/      # RBAC contract + assignability catalog
│   ├── validations/      # Shared Zod schemas
│   └── utils/            # cn, api-response, pagination, rate-limit
├── models/               # Mongoose schemas (User, Role, Permission, ActivityLog)
├── services/             # Business logic used by route handlers
├── hooks/                # Client hooks
├── types/                # Shared TypeScript types (incl. next-auth augmentation)
├── config/               # Validated environment + constants
└── test/                 # Test setup + integration suite
scripts/                  # seed-super-admin, load-env
```

### Backend conventions

- **Route Handlers are thin** — validate with Zod, call a service, return an envelope via `ok()` / `created()` / `okWithMeta()`.
- **Errors** — throw `ApiError` subclasses from services; `withApiHandler()` maps them to HTTP responses and never leaks internals.
- **Response envelope** — `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? } }`.
- **Never trust the client** — prices, totals, permissions and stock are always computed/verified on the server.

## Authentication & RBAC

- **Providers** — Auth.js (next-auth v4) credentials provider, bcrypt-hashed passwords, JWT sessions (7 days). No auth adapter: accounts live in our own `users` collection.
- **Roles** — `super_admin`, `moderator`, `customer`, stored in `roles` and referenced by `users.role`.
- **Permissions** — composite keys (`products:view`, `orders:update_status`, …) defined in `src/lib/permissions/catalog.ts` (42 assignable permissions across 14 modules) and synced into the `permissions` collection. A moderator's `users.permissions` array may only contain keys from that catalog — anything else is rejected server-side.
- **Enforcement** — every protected Route Handler and server component calls `requireAuth()` / `requireRole()` / `requirePermission()` from `src/lib/auth/guards.ts`. The database is the source of truth on each request (role, permissions and blocked status are re-read), so permission changes take effect immediately and a blocked account loses access at once.
- **Super Admin** — bypasses permission checks by role.
- **Customers** — no dashboard access at all (server-side redirect + 403 on staff APIs).
- **Escalation prevention** — `POST /api/moderators`, `PATCH /api/moderators/[id]` and `PATCH /api/moderators/[id]/permissions` require the **super_admin role**, not merely a permission: a moderator holding `moderators:create` must not be able to mint an all-powerful account.
- **Audit trail** — moderator create/update/permission changes are written to `activity_logs` (actor, action, previous → new permission set, IP, user agent). Logging is fire-and-forget: a failed audit write never breaks the operation.
- **Rate limiting** — in-memory fixed-window limiter on registration and sign-in (Redis is excluded by design; the limitation is documented in `src/lib/utils/rate-limit.ts`).
- **Sidebar** — permission-aware navigation computed on the server. Hiding UI is cosmetic only; the server rejects unauthorized calls regardless.

## Testing

| Layer | Location | Needs |
|---|---|---|
| Unit (55) | `src/lib/**`, `src/config/**` | nothing — pure functions |
| Integration (21) | `src/test/integration.test.ts` | a MongoDB (see below) |

The integration suite covers registration, password hashing, authentication, blocking, moderator CRUD, permission assignment and activity logging against a real database.

MongoDB for integration tests, in order of preference:

1. **`TEST_MONGODB_URI`** — set it to a dedicated `*test*` database (e.g. `…/shopszoo_test`) in `.env.local`; the suite clears its collections before each run and **refuses to touch any database whose name doesn't contain `test`**.
2. **mongodb-memory-server** — used when `TEST_MONGODB_URI` is unset. On Windows it needs the VC++ 2015–2022 Redistributable (`vcruntime140.dll` / `msvcp140.dll`); without it the suite reports those tests as skipped.


## Development Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation (config, DB, errors, utilities, health check) | ✅ |
| 2 | Authentication & RBAC (login/register, guards, moderators, audit log) | ✅ |
| 3 | Storefront (home, listing, search, filters, details) | ⬜ |
| 4 | Product / category / brand management | ⬜ |
| 5 | Cart, wishlist, checkout, COD orders | ⬜ |
| 6 | Courier integration (adapter pattern) | ⬜ |
| 7 | Customers, reviews, notifications, analytics, logs | ⬜ |
| 8 | Version history, approval workflow, scheduled publishing | ⬜ |
| 9 | Testing & deployment | ⬜ |

## License

Private — all rights reserved.
