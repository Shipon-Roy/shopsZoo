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

# 3. Run the dev server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Health check: [http://localhost:3000/api/health](http://localhost:3000/api/health)

### Environment Variables

| Key | Required | Description |
|---|---|---|
| `MONGODB_URI` | ✅ | `mongodb://` or `mongodb+srv://` connection string |
| `NEXTAUTH_SECRET` | ✅ | Auth.js signing secret (≥ 32 chars in production) |
| `NEXTAUTH_URL` | Production | Base URL of the app |

All secrets live in `.env.local` (git-ignored). `.env.example` documents the keys and is safe to commit.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Vitest in watch mode |

## Project Structure

```
src/
├── app/                  # Next.js App Router (routes + API handlers)
│   ├── (store)/          # Customer storefront        [Phase 3]
│   ├── (auth)/           # Login / register           [Phase 2]
│   ├── dashboard/        # Admin dashboard            [Phase 4]
│   └── api/              # Route Handlers (thin; logic lives in services)
├── components/           # ui / shared / storefront / dashboard components
├── features/             # Feature modules (products, orders, cart, ...)
├── lib/
│   ├── db/               # Cached Mongoose connection
│   ├── errors/           # ApiError + centralized route handler wrapper
│   ├── auth/             # Auth.js config (Phase 2)
│   ├── permissions/      # RBAC types + pure checks
│   ├── validations/      # Shared Zod schemas
│   └── utils/            # cn, api-response, pagination
├── models/               # Mongoose schemas (Phase 4+)
├── services/             # Business logic used by route handlers
├── hooks/                # Client hooks
├── types/                # Shared TypeScript types
└── config/               # Validated environment + constants
```

### Backend conventions

- **Route Handlers are thin** — validate with Zod, call a service, return an envelope via `ok()` / `created()` / `okWithMeta()`.
- **Errors** — throw `ApiError` subclasses from services; `withApiHandler()` maps them to HTTP responses and never leaks internals.
- **Response envelope** — `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? } }`.
- **Never trust the client** — prices, totals, permissions and stock are always computed/verified on the server.

## Development Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation (config, DB, errors, utilities, health check) | ✅ |
| 2 | Authentication & RBAC | ⬜ |
| 3 | Storefront (home, listing, search, filters, details) | ⬜ |
| 4 | Product / category / brand management | ⬜ |
| 5 | Cart, wishlist, checkout, COD orders | ⬜ |
| 6 | Courier integration (adapter pattern) | ⬜ |
| 7 | Customers, reviews, notifications, analytics, logs | ⬜ |
| 8 | Version history, approval workflow, scheduled publishing | ⬜ |
| 9 | Testing & deployment | ⬜ |

## License

Private — all rights reserved.
