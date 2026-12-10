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

# 4. Seed the demo catalogue (categories, brands, 26 products, images)
npm run seed:catalog

# 5. Run the dev server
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
| `npm run seed:catalog` | Idempotently seed categories, brands, products and generated images |

## Project Structure

```
src/
├── app/
│   ├── (auth)/           # Login / register pages          [Phase 2 ✅]
│   ├── (store)/          # Storefront shell, home, listing, PDP, collections [Phase 3 ✅]
│   ├── dashboard/        # Admin shell + product/taxonomy modules  [Phase 2 ✅, Phase 4 ✅]
│   └── api/              # Route Handlers (thin; logic lives in services)
│       ├── admin/        # Permission-guarded CRUD (products, categories, brands, images)
│       ├── products/     # Public catalogue + product detail
│       ├── categories/   # Public category list
│       ├── brands/       # Public brand list
│       └── images/       # Immutable product image binaries
├── components/           # ui / auth / dashboard / store components
├── lib/
│   ├── db/               # Cached Mongoose connection
│   ├── errors/           # ApiError + centralized route handler wrapper
│   ├── auth/             # Auth.js config, session, server-side guards
│   ├── catalog/          # Pure product filter/sort builders
│   ├── permissions/      # RBAC contract + assignability catalog
│   ├── validations/      # Shared Zod schemas
│   └── utils/            # cn, api-response, pagination, rate-limit, slug, format, query
├── models/               # User, Role, Permission, ActivityLog, Category, Brand, Product, ProductImage
├── services/             # Business logic used by route handlers
├── hooks/                # Client hooks
├── types/                # Shared TypeScript types (incl. next-auth augmentation)
├── config/               # Validated environment + constants
└── test/                 # Test setup + integration suites
scripts/                  # seed-super-admin, seed-catalog, load-env, PNG generator
```

### Backend conventions

- **Route Handlers are thin** — validate with Zod, call a service, return an envelope via `ok()` / `created()` / `okWithMeta()`.
- **Errors** — throw `ApiError` subclasses from services; `withApiHandler()` maps them to HTTP responses and never leaks internals.
- **Response envelope** — `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? } }`.
- **Never trust the client** — prices, totals, permissions and stock are always computed/verified on the server.

## Storefront (Phase 3)

- **Routes** — `/` (hero + featured/category/new-arrival rails), `/products` (filters, sort, pagination), `/products/[slug]` (gallery, JSON-LD `Product` schema, breadcrumbs, related items), `/categories/[slug]` and `/brands/[slug]` (scoped listings). A hand-edited query string falls back to defaults — it never 500s; API routes answer `400` with the Zod issues instead.
- **Read model** — `src/services/products.service.ts` returns plain serialisable DTOs; categories, brands and image metadata are hydrated in exactly three queries (no N+1), and image binaries never enter a listing payload.
- **Visibility** — only `status: "published"` products reach the storefront; drafts/archived items are invisible everywhere (listing, search, detail, rails).
- **Images** — stored as real PNG/JPEG binaries in the `product_images` collection (`data` is `select: false`), served by `GET /api/images/[id]/[imageId]` with a one-year immutable cache and an SVG sandbox CSP. No Cloudinary, by design.
- **Build without a database** — every storefront page is a Partial Prerender: the static shell builds with no DB access, and database reads run at request time behind `<Suspense>` (via `connection()` / awaited `params`/`searchParams`).
- **Seed** — `npm run seed:catalog` creates 8 categories, 6 brands, 26 products (25 published + 1 hidden draft) and 52 placeholder images generated locally as real PNGs (`scripts/lib/png.ts`, dependency-free). Idempotent: re-running updates in place and never duplicates images.

### API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/products` | Search/filter/sort/paginate published products (`q`, `category`, `brand`, `minPrice`, `maxPrice`, `minRating`, `inStock`, `featured`, `sort`, `page`, `limit`) |
| `GET /api/products/[slug]` | Product detail (published only) |
| `GET /api/categories` | Active categories with published-product counts |
| `GET /api/brands` | Active brands with published-product counts |
| `GET /api/images/[id]/[imageId]` | Immutable product image binary |

## Admin dashboard (Phase 4)

- **Routes** — `/dashboard/products` (filterable table incl. drafts/archived), `/dashboard/products/new` and `/dashboard/products/[id]` (RHF + Zod form, gallery manager, status control), `/dashboard/categories` and `/dashboard/brands` (inline create/edit/reorder tables).
- **Permissions** — every `/api/admin/*` handler calls `requirePermission()` server-side: categories/brands need `view`/`create`/`update`/`delete`; products need the same, plus a separate `products:publish` for `POST /api/admin/products/[id]/status` and for creating a product with `status ≠ "draft"`. The UI mirrors these gates (hidden buttons, read-only status select), but the server is the enforcement point.
- **Slugs** — an explicit `slug` that exists answers `409`; an omitted slug is derived from the name and auto-uniquified (`-2`, `-3`, …).
- **Taxonomy deletes** — a category/brand still referenced by products answers `409` (deactivate it instead); once unreferenced, `DELETE` succeeds.
- **Images** — multipart upload (`file` + optional `alt`) validated by magic bytes + parsed dimensions, 2 MB per file, 8 images per product; the declared MIME type, file extension and bytes must all agree. Stored in MongoDB, served by the immutable image route.
- **Query parsing** — API routes parse strictly (`400` + Zod issues); dashboard pages parse leniently (`src/lib/validations/admin.schema.ts` walks the *schema shape*, so hand-edited URL params fall back to defaults and never 500).
- **Audit** — every mutation writes an `activity_logs` row (actor, action, module, metadata, IP, user agent).

### Admin API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/products` | List all products incl. drafts (`q`, `category`, `brand`, `status`, `sort`, `page`, `limit`) |
| `POST /api/admin/products` | Create (explicit slug → 409, derived slug → auto-uniquified) |
| `PATCH /api/admin/products/[id]` | Partial update (`clearBrand`/`clearSku`/`clearCompareAtPrice` to unset) |
| `DELETE /api/admin/products/[id]` | Delete product + its images |
| `POST /api/admin/products/[id]/status` | draft / published / archived (requires `products:publish`) |
| `POST /api/admin/products/[id]/images` | Multipart image upload (validated server-side) |
| `PATCH /api/admin/products/[id]/images/[imageId]` | Alt text / ordering |
| `DELETE /api/admin/products/[id]/images/[imageId]` | Remove one image |
| `GET /api/admin/categories` · `POST` | List (incl. inactive, with product counts) / create |
| `PATCH /api/admin/categories/[id]` · `DELETE` | Update / delete (409 while referenced) |
| `GET /api/admin/brands` · `POST` | List / create |
| `PATCH /api/admin/brands/[id]` · `DELETE` | Update / delete (409 while referenced) |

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
| Unit (162) | `src/lib/**`, `src/config/**` | nothing — pure functions |
| Integration (21) | `src/test/integration.test.ts` | a MongoDB (see below) |
| Integration (27) | `src/test/catalog.integration.test.ts` | a MongoDB (see below) |
| Integration (39) | `src/test/admin-catalog.integration.test.ts` | a MongoDB (see below) |

**249 tests total.** The Phase 2 suite covers registration, password hashing, authentication, blocking, moderator CRUD, permission assignment and activity logging; the Phase 3 suite covers catalogue visibility (drafts/archived), filters, sorts, pagination, relation hydration and taxonomy counts; the Phase 4 suite covers permission-guarded product/category/brand CRUD, slug conflict rules, reference-checked deletes, status transitions, image upload validation (magic bytes, dimensions, size limit, per-product cap) and activity logging — all against a real database.

The suites wipe only their own collections, but they share one test database, so `vitest.config.mts` sets `fileParallelism: false` and the files run sequentially (adding a suite that runs in parallel would let it wipe another suite's rows mid-run).

MongoDB for integration tests, in order of preference:

1. **`TEST_MONGODB_URI`** — set it to a dedicated `*test*` database (e.g. `…/shopszoo_test`) in `.env.local`; the suite clears its collections before each run and **refuses to touch any database whose name doesn't contain `test`**.
2. **mongodb-memory-server** — used when `TEST_MONGODB_URI` is unset. On Windows it needs the VC++ 2015–2022 Redistributable (`vcruntime140.dll` / `msvcp140.dll`); without it the suite reports those tests as skipped.


## Development Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation (config, DB, errors, utilities, health check) | ✅ |
| 2 | Authentication & RBAC (login/register, guards, moderators, audit log) | ✅ |
| 3 | Storefront (home, listing, search, filters, details) | ✅ |
| 4 | Product / category / brand management | ✅ |
| 5 | Cart, wishlist, checkout, COD orders | ⬜ |
| 6 | Courier integration (adapter pattern) | ⬜ |
| 7 | Customers, reviews, notifications, analytics, logs | ⬜ |
| 8 | Version history, approval workflow, scheduled publishing | ⬜ |
| 9 | Testing & deployment | ⬜ |

## License

Private — all rights reserved.
