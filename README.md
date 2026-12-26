# ShopsZoo

[![CI](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml/badge.svg)](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml)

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
| `COURIER_*` | Optional | Phase 7/16 courier adapter credentials — `COURIER_PROVIDER`, `COURIER_API_URL`, `COURIER_API_KEY`, `COURIER_API_SECRET`, `COURIER_WEBHOOK_SECRET` (signs courier webhooks), `COURIER_TRACKING_URL` (see `.env.example`) |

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
| `npm run test:e2e` | Playwright end-to-end suite (builds and serves the app, seeds the DB — see Testing) |
| `npm run seed:admin` | Idempotently seed roles, permission catalog and the Super Admin |
| `npm run seed:catalog` | Idempotently seed categories, brands, products and generated images |

## Project Structure

```
src/
├── app/
│   ├── (auth)/           # Login / register pages          [Phase 2 ✅]
│   ├── (store)/          # Storefront: home, listing, PDP, collections, cart, checkout, orders, reviews [Phase 3 ✅, Phase 5 ✅, Phase 6 ✅]
│   ├── dashboard/        # Admin shell + permission-aware overview + product/taxonomy/orders/reviews/shipments/customers/activity/analytics/notifications modules  [Phase 2 ✅, Phase 4 ✅, Phase 5 ✅, Phase 6 ✅, Phase 7 ✅, Phase 8 ✅, Phase 9 ✅]
│   └── api/              # Route Handlers (thin; logic lives in services)
│       ├── admin/        # Permission-guarded CRUD (products, categories, brands, images, orders, reviews, shipments, customers, activity-logs, analytics)
│       ├── cart/         # Guest + signed-in shopping cart
│       ├── wishlist/     # Saved products (auth only)
│       ├── orders/       # Customer order history / placement / cancel
│       ├── products/     # Public catalogue + product detail + reviews
│       ├── categories/   # Public category list
│       ├── brands/       # Public brand list
│       ├── notifications/ # Staff inbox: list + per-row / read-all   [Phase 8 ✅]
│       └── images/       # Immutable product image binaries
├── components/           # ui / auth / dashboard / store components
├── lib/
│   ├── db/               # Cached Mongoose connection
│   ├── errors/           # ApiError + centralized route handler wrapper
│   ├── auth/             # Auth.js config, session, server-side guards
│   ├── cart/             # Guest cookie plumbing (sz_guest)
│   ├── catalog/          # Pure product filter/sort builders
│   ├── orders/           # Pricing (computeTotals) + status state machine
│   ├── shipments/        # Courier shipment state machine
│   ├── couriers/         # Courier adapter contract + registry (manual in-house)
│   ├── reviews/          # Review moderation state machine
│   ├── permissions/      # RBAC contract + assignability catalog
│   ├── validations/      # Shared Zod schemas
│   └── utils/            # cn, api-response, pagination, rate-limit, slug, format, query, redirect
├── models/               # User, Role, Permission, ActivityLog, Category, Brand, Product, ProductVersion, ProductImage, Cart, WishlistItem, Order, Shipment, Review, Notification, Counter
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
- **Images** — stored as real PNG/JPEG binaries in the `product_images` collection (`data` is `select: false`), served by `GET /api/images/[id]/[imageId]` with a one-year immutable cache and an SVG sandbox CSP. No Cloudinary, by design. Both image routes (product and taxonomy) normalise the field through `toImageBytes()` (`src/lib/utils/image-bytes.ts`): `.lean()` queries return BSON `Binary` wrappers under Mongoose 9, and reading one straight as a `Uint8Array` silently served zero-byte responses. A regression suite (`src/test/images.integration.test.ts`) asserts the actual HTTP payload bytes.
- **Site settings** — store name, tagline, announcement, support email/phone, address, delivery fee/free-delivery threshold, order-number prefix, ordering pause state/message and footer social links are edited at `/dashboard/settings` (singleton `store_settings` row, defaults applied before the first save) and read at request time: the header brand, announcement strip and footer stream behind `<Suspense>` with static fallbacks, while the cart, checkout preview and order placement apply the saved shipping rule, prefix and pause flag. The storefront still prerenders without a database and a DB failure keeps the defaults.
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

## Dashboard overview (`/dashboard`)

- **Permission-aware landing page** — `/dashboard` is open to any signed-in staff account (customers are redirected to `/`). Every widget is assembled by `getDashboardOverview()` (`src/services/overview.service.ts`), which checks the caller's live role/permissions **before** touching a collection: unauthorized modules are never queried and their widgets never render. Request-time reads stream behind `<Suspense>` with a skeleton fallback.
- **Header & quick actions** — welcome message with role badge and permission-gated shortcuts (new product / coupon, orders, categories, brands, moderators, store settings, analytics, storefront).
- **KPIs, revenue trend & top products (`analytics:view`)** — last-30-day revenue, order count, AOV and new customers (cancelled orders excluded) from the same `getAnalyticsReport()` service as `/dashboard/analytics`, plus a compact Recharts revenue area chart and best-sellers list. Without analytics access, order staff see an all-time order-pipeline KPI row instead.
- **Needs attention** — a single action queue built only from accessible modules: pending orders (`orders:view`), failed deliveries and collected COD awaiting remittance (`courier:view`), low/out-of-stock products (`products:view`), products pending approval (`products:view` + `products:approve`), reviews awaiting moderation (`reviews:view`) and unread notifications (`notifications:view`). Shows an honest "all clear" state when empty, and every row deep-links to the matching filtered page.
- **Live feeds & store snapshot** — recent orders with status badges (`orders:view`), low-stock watchlist with per-product thresholds (`products:view`), the caller's newest notifications and unread count (`notifications:view`), newest audit-log rows (`activity_logs:view`), and a store snapshot (products, customers, pending reviews, active coupons, active shipments, COD settlement totals) covering only permitted modules.
- **Access summary** — the modules granted to the signed-in user and, for moderators, their exact permission keys — or a clear "no modules assigned" state.
- **Light/dark dashboard theme** — a Light/Dark switch sits in the desktop sidebar and the compact mobile header (`DashboardThemeProvider` in the dashboard layout; preference stored under `sz-dashboard-theme` in `localStorage`). A pre-paint `beforeInteractive` script restores a saved dark choice on `/dashboard*` routes without a light flash, while leaving the dashboard removes the `dark` class so the storefront always stays light. Native controls follow via `color-scheme`, and Recharts tooltips use the same design tokens as cards.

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

## Shopping & orders (Phase 5)

- **Guest cart** — an anonymous visitor gets a random UUID in an httpOnly `sz_guest` cookie (1 year, same-site lax) on the first cart mutation; the cookie only ever addresses a `carts` document (`ownerKind: "guest"`), never grants privileges. On the first *authenticated* cart access the guest cart is merged into the user's cart (line `_id`s preserved), the cookie is cleared, and a fresh guest cart is only minted on a later mutation.
- **Hydrated cart** — `Cart` stores product references + quantities only; every read re-hydrates live catalogue data and reports `available` / `stockLimited` / `maxQty` per line, so a product that went offline or sold out is flagged immediately. Totals are always computed server-side (`computeTotals()` in `src/lib/orders/pricing.ts`, float-safe 2dp); request bodies never carry money.
- **Checkout** — sign-in required, **cash on delivery only**, flat shipping ৳60, free over ৳5,000 (`SHIPPING` in `src/config/constants.ts`). Placing an order decrements stock atomically (`stock: { $gte: qty }` guard, compensating restock on failure), snapshots line items (name/slug/sku/price), clears the cart and answers `201` — the client then redirects to `/orders/[orderNumber]`. Order numbers are `SZ-000123` via a `Counter` document.
- **Order lifecycle** — `pending → confirmed → processing → shipped → delivered`, plus `cancelled` from any non-terminal state (`src/lib/orders/status.ts`). Customers may cancel only their own `pending` orders (409 otherwise, stock restored); admins advance status through `POST /api/admin/orders/[id]/status`, a conditional update that answers `409` if someone else changed the order first.
- **Wishlist** — signed-in only, published products only, duplicate → 409 (unique `{ user, product }` index). Offline products stay visible with `available: false` instead of vanishing.
- **RBAC** — order *reading* needs `orders:view`; status changes need `orders:update_status`; cancelling needs `orders:cancel`. All enforced server-side (`requirePermission()` / inline `hasPermission()`); the dashboard control renders only the buttons the API would accept (built from the same `nextStatuses()` state machine).
- **Storefront UI** — header cart badge (server component behind `<Suspense>`, guest short-circuits without a DB hit), PDP qty stepper + add-to-cart/wishlist, `/cart` (per-line steppers, unavailable notice, free-shipping hint), `/wishlist`, `/checkout` (RHF + Zod, COD), `/orders` history and `/orders/[orderNumber]` confirmation with status history + pending-only cancel. A validated `?next=` return target (internal paths only, `sanitizeNextPath`) sends users back after sign-in.
- **Dashboard UI** — `/dashboard/orders` (search by order # / customer / email, status filter, pagination) and `/dashboard/orders/[id]` (items snapshot, status history, summary/customer/address/payment cards, status control).
- **Cleanup** — deleting a product also purges it from every cart (`purgeProductFromCarts`), so carts never point at dead references.

### Orders API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/cart` | Hydrated cart (guest cookie or signed-in user; merges a guest cart on sign-in) |
| `POST /api/cart` | Add `{ product, qty? }` (clamped to `CART_LIMITS`, increments an existing line) |
| `PATCH /api/cart/[lineId]` · `DELETE /api/cart/[lineId]` | Set quantity / remove one line |
| `DELETE /api/cart` | Empty the cart |
| `GET /api/wishlist` · `POST /api/wishlist` | List / save `{ product }` (409 on duplicate) |
| `DELETE /api/wishlist/[productId]` | Remove from wishlist |
| `GET /api/orders` | The customer's order history (paginated) |
| `POST /api/orders` | Place an order from the cart (COD; server recomputes totals) |
| `GET /api/orders/[id]` | One owned order (404 for other people's orders — no leak) |
| `POST /api/orders/[id]/cancel` | Cancel while `pending` (409 otherwise; restocks) |
| `GET /api/admin/orders` | All orders (`q` = order # / customer / email, `status`, `page`, `limit`) — `orders:view` |
| `GET /api/admin/orders/[id]` | Full order detail — `orders:view` |
| `POST /api/admin/orders/[id]/status` | Advance / cancel (400 illegal or same status, 403 missing permission, 409 lost race) |

## Reviews & ratings (Phase 6)

- **Eligibility** — only a customer with a `delivered` order containing the product may review it; the qualifying `order` id is stored on the review for audit. One review per customer per product (unique `{ user, product }` index → `409`, including lost races).
- **Moderation** — new reviews start `pending` and count towards nothing. The state machine lives in `src/lib/reviews/status.ts`: `pending → approved | rejected`, `approved → rejected`, `rejected → approved`; a no-op or illegal jump answers `400` (`details.allowed` lists the legal targets), and the write is conditional (`409` if someone else moderated first).
- **Rollup** — `recomputeProductRating()` is the single writer of `Product.rating` (average rounded to 1 dp + count from **approved** reviews only), rebuilt after every approve/reject/delete — storefront stars, the `minRating` filter and the JSON-LD `aggregateRating` always read the same numbers.
- **Public list** — approved reviews only, reviewer **display name only** (emails never leave the server), `newest` / `highest` / `lowest` sort, pagination.
- **PDP UI** — summary card, sort links, review list, and an eligibility-aware write form: sign-in prompt for guests, "only customers who received it" notice for everyone else, "awaiting moderation" confirmation after submitting, RHF + Zod form for eligible buyers — streamed behind `<Suspense>`.
- **Dashboard** — `/dashboard/reviews` queue (search by reviewer / product / text, status filter, pagination, approve/reject/delete controls) and `/dashboard/reviews/[id]` detail (qualifying order links to the order, product links to the storefront). Every moderation change writes an `activity_logs` row.
- **RBAC** — `reviews:view` (read), `reviews:approve` (status transitions), `reviews:delete` (hard delete + rollup rebuild), enforced server-side; the UI only renders buttons the API would accept (built from the same state machine).
- **Search polish** — the catalogue `q` now matches name, **description**, SKU and tags (the rating filter UI was already wired to the real rollup).

### Reviews API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/products/[slug]/reviews` | Approved reviews (`sort` = newest/highest/lowest, `page`, `limit`) |
| `POST /api/products/[slug]/reviews` | Write one (auth; 403 not received, 409 duplicate, 201 → `pending`) |
| `GET /api/admin/reviews` | Moderation queue (`q`, `status`, `page`, `limit`) — `reviews:view` |
| `GET /api/admin/reviews/[id]` | Full detail + qualifying order — `reviews:view` |
| `POST /api/admin/reviews/[id]/status` | Approve / reject (400 illegal or same status, 403 missing permission, 409 lost race) — `reviews:approve` |
| `DELETE /api/admin/reviews/[id]` | Delete + rollup rebuild — `reviews:delete` |

## Courier integration (Phase 7)

- **Adapter pattern** — `src/lib/couriers/` defines the `CourierAdapter` contract (`isAvailable()`, `book()`, optional `trackingUrl()`) and a registry keyed by `SHIPMENT_COURIERS`. The only implementation today is `manual` (in-house delivery): no network call — it mints a local tracking number (`SZ-` + 16 hex chars) and staff advance the status by hand. A unit-tested exhaustiveness guard keeps constants and adapters in lockstep. **No fake integrations**: a provider that is not integrated reports `isAvailable() === false` instead of pretending to ship.
- **Booking** — `POST /api/admin/orders/[id]/shipment` (needs `orders:create_shipment`) books from the order server-side: recipient, address and COD amount (the order total for cash on delivery) never come from the request body. Preconditions: the order must be `confirmed` or later (`400` for `pending`), never terminal (`400` for `delivered`/`cancelled`), and at most one shipment per order (`409`, including the lost race on the unique `order` index → `E11000`).
- **State machine** — `src/lib/shipments/status.ts`: `booked → in_transit → out_for_delivery → delivered`, with `failed` reachable from any active state and `failed → in_transit` to retry; `delivered` is terminal and stamps `deliveredAt`. A no-op or illegal jump answers `400` with `details.allowed`, and every status write is conditional (`409` if someone else moved it first). The request schema never accepts `booked` — that is the state a shipment is *created* in.
- **Two independent machines** — the shipment lifecycle deliberately does **not** drive the order status (and vice versa): a shipment records what the courier did, an order records what the store confirmed. Staff advance both; nothing couples them implicitly.
- **Queue** — `/dashboard/shipments` (search by tracking number / courier / order number, status filter, pagination, inline status controls) behind `courier:view`; the status buttons render only with `courier:manage_delivery`. The order detail page carries a shipment panel: booking gated by `orders:create_shipment`, timeline + status control gated by `courier:manage_delivery`, and honest states for pending orders ("confirm first") and terminal ones.
- **Customer tracking** — the shipment is embedded in the shared order detail view (`toDetail`), so the admin detail API and `/orders/[orderNumber]` render from one source of truth — there is no separate track endpoint. The customer card shows courier, tracking number and the status timeline; an order without a shipment says so instead of faking a status.
- **Audit** — bookings and every status change write an `activity_logs` row (`module: "courier"`).

### Courier API surface

| Endpoint | Purpose |
|---|---|
| `POST /api/admin/orders/[id]/shipment` | Book `{ courier? }` (400 unconfirmed / terminal, 404 unknown order, 409 duplicate) — `orders:create_shipment` |
| `GET /api/admin/shipments` | Queue (`q` = tracking / courier / order #, `status`, `page`, `limit`) — `courier:view` |
| `POST /api/admin/shipments/[id]/status` | Advance status (400 no-op / illegal with `details.allowed`, 404, 409 lost race) — `courier:manage_delivery` |

## Customer operations & insights (Phase 8)

- **Customers module** — `/dashboard/customers` (+ `[id]`) lists **customer-role accounts only** (staff never appear) with search over name/email/phone, active/blocked filter, pagination, and per-customer lifetime stats (order count including cancellations, spend excluding them, wishlist size, last order). Three separate permissions mirror the three powers: `customers:view` to read, `customers:update` to edit name/phone (the email is the login identity and is never writable; `phone: ""` explicitly clears the number while `undefined` leaves it alone), `customers:block` to freeze an account. Blocking is immediate — the auth guards re-read `isBlocked` on every request, a blocked session dies at once, and a no-op block answers 400. Staff ids answer 404: this module describes customers, not colleagues.
- **Activity log (read side)** — `/dashboard/activity-logs` renders the append-only audit trail written by `recordActivity()` during admin operations. Filters: `q` (description, target id, or the acting user's name/email — resolved via a two-step lookup since one `$or` cannot span collections), `module`, `action` (free strings: the audit vocabulary is open by design), and `from`/`to` inclusive **UTC calendar days**. Rows of deleted accounts render with a `null` actor instead of breaking the join. There is deliberately **no write or edit endpoint**: rows are append-only and audit data has no delete API.
- **Analytics** — `/dashboard/analytics` (+ `GET /api/admin/analytics?days=7|30|90`) computes every figure live from the collections on each request — no cache, no precomputation, no sampled data. Conventions: revenue/orders/AOV **exclude cancelled orders** (a cancellation earned nothing) while the status breakdown shows every status so nothing is hidden; day series are zero-filled UTC days; top products come from the order **item snapshots** (name/price as sold, so deleted products still report honestly); new customers count only `customer`-role signups. The window is a strict enum — `days=999` answers 400 so no one can turn a dashboard load into a full collection scan (the page parses leniently and falls back to 30).
- **Notifications** — an **in-app staff inbox** fed only by real server events: `order_placed`, `low_stock` (a placed order leaves a line at ≤ 5 units), `review_pending`, `order_cancelled` (customer or staff) and `delivery_failed`. `notifyStaff()` fans one event out to a document-per-recipient for every Super Admin and every moderator holding `notifications:view`, so read state is genuinely per-user; like `recordActivity()` it is fire-and-forget and never throws, and callers `await` it only after the business write has committed. Reads are strictly scoped to the owner (someone else's row is a 404 — not even existence is confirmed), mark-read is idempotent, and `POST read-all` reports how many changed. The dashboard shell computes an unread badge from the same service (permission-gated, failure-tolerant) and `/dashboard/notifications` renders the inbox with All/Unread filters. **No email, no push, no marketing channel** — in-app only, by design.

### Customer operations API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/customers` | List (`q`, `status=active\|blocked`, `page`, `limit`) — `customers:view` |
| `GET /api/admin/customers/[id]` | Detail + lifetime stats (404 for staff/unknown ids) — `customers:view` |
| `PATCH /api/admin/customers/[id]` | Edit name/phone only (400 empty or email-only payload; `""` clears the phone) — `customers:update` |
| `POST /api/admin/customers/[id]/block` | `{ isBlocked }` (400 no-op, effective immediately) — `customers:block` |
| `GET /api/admin/activity-logs` | Audit trail (`q`, `module`, `action`, `from`, `to`, `page`, `limit`) — `activity_logs:view` |
| `GET /api/admin/analytics` | Live report (`days=7\|30\|90`, strict) — `analytics:view` |
| `GET /api/notifications` | Own inbox (`status=all\|unread`, `page`, `limit`) — `notifications:view` |
| `POST /api/notifications/[id]/read` | Mark one row read (404 for foreign/unknown ids, idempotent) — `notifications:view` |
| `POST /api/notifications/read-all` | Mark the caller's whole inbox read (returns `{ updated }`) — `notifications:view` |

## Product lifecycle (Phase 9)

- **Version history** — every product create, edit and status change appends a row to `product_versions`: a **full snapshot** (12 fields: name, slug, description, category, brand, sku, price, compare-at, stock, tags, featured, status) plus the fields that actually changed, the actor and a note. Rows are **append-only** — a no-op edit and a repeated status write nothing, and **restore never rewrites history**: it re-applies the chosen snapshot to the live product and appends a *new* `restored` row (so the pre-restore state stays recoverable), then writes an activity-log entry. A slug another product has taken since answers 409 instead of silently renaming anything. `GET …/versions` is newest-first with honest pagination and hydrated category/brand/actor labels; a version belonging to a different product answers 404. Recording is fire-and-forget (a failed version row never breaks the business write, same contract as `recordActivity`), with one duplicate-key retry on the `{product, version}` unique index. Requires `products:view` to read, `products:update` to restore.
- **Scheduled publishing** — a draft may carry a `publishAt` in the future; there is **no cron**: the storefront itself is the scheduler. `flipDuePublishes()` runs at the top of all five public reads, atomically flips every due draft (`{status:"draft", publishAt:{$lte:now}}` + a per-product guard filter, so concurrent reads flip at most once) and appends a **system** version row (`changedBy: null`, note "Scheduled publish"). Failures are logged, never thrown — a broken flip must not take the storefront down; the schedule simply fires on the next read, which is why "scheduled" honestly means *live by the next storefront visit after the chosen instant*. Rules: future-only and draft-only (schema `superRefine` + a service re-check against the stored status on update), `clearSchedule` to cancel, and **any manual status change clears the schedule** (recorded as `["status","publishAt"]`). The form field and badge render only for `products:publish` holders.
- **Approval workflow** — a new `products:approve` permission (the 43rd catalog key) gates publication. Anyone holding it (Super Admin via the role bypass) creates **approved** products; every other creator starts at **pending**, and a pending product can be neither created as `published` (403 with guidance) nor published through the status endpoint (403) unless the actor holds `products:approve` — approving first would be two clicks for the same person, so it is one. Transitions are strict: `rejected --submit--> pending --approve--> approved`, `pending --reject--> rejected` (a rejection **requires a note** — it is the reviewer's feedback to the creator; resubmitting clears the stale one), wrong state → 400, unknown product → 404. Approval writes an activity row but **never a version row** — the product's content did not change. `submit` needs `products:update`, `approve`/`reject` need `products:approve`. Legacy rows default to `approved`, so everything created before Phase 9 stays publishable.

### Product lifecycle API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/products/[id]` | Full admin detail incl. images, schedule and approval — `products:view` |
| `GET /api/admin/products/[id]/versions` | Append-only history, newest first (`page`, `limit`) — `products:view` |
| `GET /api/admin/products/[id]/versions/[versionId]` | One snapshot (404 across products) — `products:view` |
| `POST /api/admin/products/[id]/versions/[versionId]/restore` | Re-apply a snapshot as a *new* version (409 on slug conflicts) — `products:update` |
| `POST /api/admin/products/[id]/approval` | `{ action: submit\|approve\|reject, note? }` — `submit` → `products:update`, `approve`/`reject` → `products:approve` (note required on reject) |
| `POST /api/admin/products/[id]/status` | Also clears any pending schedule on a manual change — `products:publish` |

## Coupons & discounts (Phase 11)

- **Model & rules** — a `coupons` collection: unique uppercase `code`, `fixed` (৳) or `percentage` discount, `minOrderAmount`, `maxDiscount` cap (percentage only), global `usageLimit` + `usedCount`, `perCustomerLimit`, a `startsAt`/`expiresAt` window and an `isActive` toggle. The dashboard status column derives `active / scheduled / expired / inactive / exhausted` from those fields; every cross-field rule (percentage ≤ 100, cap only for percentages, ordered window) is enforced by the Zod schema on the single write path.
- **Pricing** — two pure functions in `src/lib/orders/pricing.ts`: `computeDiscount()` (fixed face value / percentage rounded to 2dp, capped, clamped to the subtotal) and `applyCoupon()` (reduces the total, never below zero). The **free-shipping threshold stays evaluated on the pre-discount subtotal**, so redeeming a coupon can only ever *keep* shipping free, never revoke it.
- **Placement** — `placeOrder()` re-validates every rule against the **live** document (a coupon disabled after the preview still fails), then claims a redemption slot with a conditional `$inc` inside the compensation window — two concurrent checkouts can never both take the last slot, and a failed placement releases the claim exactly like the stock rollback. Per-customer usage is derived from `Order.coupon.code`, so the order history *is* the ledger and can never drift (re-using a deleted code inherits its history — the safe direction).
- **Snapshots** — the order stores `discount` plus a `coupon` snapshot (code, type, value, amount honoured). Deleting or editing a coupon never rewrites a bill; both the customer and admin order views render the discount row from that snapshot.
- **Checkout UI** — the summary aside carries an apply box: `POST /api/coupons/validate` answers with the server-computed discount *and* the new total (both sides run the same pure functions, so preview and bill cannot disagree), with a remove button; the placement body sends only the code as a declared intent.
- **Dashboard** — `/dashboard/coupons` (this also fixes the sidebar link that previously 404'd): searchable/filterable table with usage counters, lifecycle badges and window, `?new`/`?edit` form panel, all behind `coupons:view/create/update/delete`; every mutation appends an `activity_logs` row (`module: "coupons"`).

### Coupons API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/coupons` | List (`q`, `status`=all/active/inactive/expired, `page`, `limit`) — `coupons:view` |
| `POST /api/admin/coupons` | Create (409 on duplicate code) — `coupons:create` |
| `GET /api/admin/coupons/[id]` | One coupon for the edit form — `coupons:view` |
| `PATCH /api/admin/coupons/[id]` | Update rules/status; `null` clears a nullable field — `coupons:update` |
| `DELETE /api/admin/coupons/[id]` | Hard delete (orders keep their own snapshot) — `coupons:delete` |
| `POST /api/coupons/validate` | Checkout preview `{ code }` → discount + adjusted total (signed-in; subtotal from the server-side cart) |

## Customer self-service (Phase 12)

- **Profile** — `/account` (linked from the header) shows the signed-in customer's profile with an edit form. `PATCH /api/account/profile` accepts `name` / `phone` only: the email is stripped as an unknown key (it is the login identity and is never writable from self-service), `phone: ""` clears the number (the same convention as the admin customer editor), and every change appends an `activity_logs` row (`module: "customers"`).
- **Password** — the change form re-verifies the **current** password (400 when wrong; a failed attempt writes nothing), hashes the new one with bcrypt (cost 12) through the shared `passwordSchema` policy (≥ 8 chars, letter + digit, must differ from the current one) and logs a `password_changed` activity row. Auth.js sessions are JWT cookies, so devices already signed in keep their session until it expires (documented limitation).
- **Staff account** — `/dashboard/account` ("My account" in the sidebar, also linked from the sidebar user block) is available to every signed-in staff role with **no module permission**, because it only touches the caller's own account. It reuses the shared profile and password cards so moderators and the Super Admin can edit their own name/phone and change their own password; the same `PasswordCard` is also shown on `/dashboard/settings`. Writes still go through the session-scoped `/api/account/profile` and `/api/account/password` routes, and staff self-service audit rows are logged under `module: "moderators"` instead of `customers`.
- **Address book** — up to 10 delivery addresses embedded on the user document (`addresses` subdocs — every read is always alongside its owner, so no separate collection). Rules enforced in the service: the first saved address is auto-default, `isDefault: true` demotes the previous default, deleting the default promotes the oldest remaining address (the book never ends up without one), `""` clears optional fields, **409** above the cap, **404** for ids outside the caller's book. Every route is session-scoped (`/api/account/addresses…`) — there is no path parameter that could address another account.
- **Checkout integration** — `shippingAddressSchema` now requires `district` (every courier provider routes by district — Phase 16) and accepts an optional `area` (thana); both are stored on the order. The mongoose subdoc keeps them *optional* so pre-Phase-12 orders still validate on save — Zod on the placement path is the enforcement point. The checkout form renders the two fields and, when the account has saved addresses, shows one-tap chips (default first) that fill the form.
- **Wishlist → move-to-cart** — the button already existed; a test now documents the server path behind it (wishlist add + cart add + cart read).

### Account API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/account/profile` | Own profile (never the password hash) |
| `PATCH /api/account/profile` | Edit `name` / `phone` (`""` clears the phone) |
| `POST /api/account/password` | Change password (re-verifies the current one) |
| `GET /api/account/addresses` | Address book, default first |
| `POST /api/account/addresses` | Save an address (409 above 10) |
| `PATCH /api/account/addresses/[id]` | Patch one address (`isDefault` moves the flag) |
| `DELETE /api/account/addresses/[id]` | Remove one (the default is promoted) |

## Product depth (Phase 13)

- **Variants** — a product may carry label-based options (`{ label, sku?, price, compareAtPrice?, stock, isActive }`, embedded — every read is alongside its owner, like the address book). The product's own `price` / `stock` / `compareAtPrice` become a **derived rollup of the active options**: price = cheapest active (all options when none are active, so a fully paused product keeps a sensible price), stock = sum of active stocks, compare-at = the highest one *only if* it beats the derived price (otherwise it is dropped rather than shown as a fake discount). Admin writes run `deriveFromVariants()` after every save; input options carry their `_id` so a re-save with an unchanged list keeps ids stable — **cart lines and order snapshots survive edits** (removing an option and re-adding it creates a *new* id: old lines then read as unavailable, which is the honest outcome). The list is replaced wholesale on update; clearing it returns the product to single-SKU mode where the form's own price/stock apply again. The storefront only ever receives **active** options; the product-level compare-at cross-check is skipped while options exist (the rollup is derived, not typed).
- **Variant-aware cart & orders** — a cart line is identified by `(product, variant)`; adding the same option twice increments the one line, and a plain line stays separate. Hydration resolves each line's current price/stock/label; a deactivated option renders as *no longer available* and is skipped at placement. `placeOrder` guards stock against **the option's own pool** (`$elemMatch` on `variants`) and decrements both the option and the rollup with a positional `$inc` — a sold-out option blocks even when the rollup would cover the quantity. The order item snapshots `variantId` / `variantLabel` (and prefers the option's SKU); cancel/restock and admin restock restore both pools, falling back to the product-only pool if the option has since vanished. Cart, customer order detail and admin order detail all render the option label.
- **SEO + low-stock threshold** — an optional per-product `seo { title, description }` block overrides the `<title>` / meta description (and Open Graph) via `seoTitleFor` / `seoDescriptionFor`, falling back to the name/description; saving an empty block clears it. `lowStockThreshold` (0–1000, default 5) drives the product page's *Only N left* badge and the staff low-stock notification (`$expr` + `$ifNull` so pre-Phase-13 rows keep the default) — `getStockState(stock, threshold)` is the single source of truth.
- **Category hierarchy** — categories gain an optional `parent`. A cycle is rejected three ways: the select never offers the editing row or its descendants (BFS), and the service re-walks the chain (self → *own parent*, ancestor → *own ancestor*, dangling id → 404). Deleting a category that still has children is a 409. The nav and homepage tiles list **top-level only**; a category page lists its **whole subtree** (BFS over `parent`, then `listProducts` with an explicit id list — a single id still filters by equality, `?category=` in `/products` stays exact-match) and shows child chips with counts and covers.
- **Category covers / brand logos** — a `taxonomy_images` collection (unique `{kind, owner}`, so one image per row — upload replaces in place) stores the raw Buffer with the same magic-byte/dimension validation as product images. `GET /api/taxonomy-images/[kind]/[id]` serves it with an immutable cache + SVG-safe CSP; the dashboard form uploads/replaces/removes through `POST`/`DELETE /api/admin/categories|[brands]/[id]/image` (permission `update`, activity row on both). Homepage tiles use `next/image`; the product page joins the brand logo and the brand page shows it in its header.
- **Best sellers** — `getBestSellers(limit)` ranks published products with `soldCount > 0` by sales; the homepage rail after *Featured* links to `/products?sort=popular`, and products nobody has bought are excluded (so the rail never duplicates *New arrivals*).

### Product depth API surface

| Endpoint | Purpose |
|---|---|
| `POST /api/admin/categories/[id]/image` | Upload / replace the cover (`update` permission, multipart) |
| `DELETE /api/admin/categories/[id]/image` | Remove the cover |
| `POST /api/admin/brands/[id]/image` | Upload / replace the logo |
| `DELETE /api/admin/brands/[id]/image` | Remove the logo |
| `GET /api/taxonomy-images/[kind]/[id]` | Serve the stored bytes (immutable cache) |

## Order & inventory depth (Phase 14)

- **Returned status** — staff with `orders:update_status` may move a `delivered` order to **`returned`** (the same decision as a cancellation, one step later): stock and `soldCount` are restored, a `restock` ledger row carries the return reason, and every entitled staff member (super admins plus `notifications:view` holders) gets an `order_returned` notification. `returned` is terminal — no transition leaves it. Review eligibility treats a returned order as *never received* (the delivered-order filter is an equality on `delivered`), so the buyer cannot review a product they sent back.
- **Checkout idempotency** — `orders.idempotencyKey` with a **partial unique index** per customer. The checkout form generates a UUID per attempt; a retry with the same key resolves to the first order *before any cart work* (the first attempt emptied the cart, so a replay must not depend on it) — one document, one decrement, one ledger row. A lost duplicate-insert race (two concurrent retries) compensates its own stock/cart/coupon work and answers with the winner's order instead of surfacing the index violation. The key is validated at the schema boundary (8–64 chars, `[A-Za-z0-9_-]`).
- **Inventory ledger** — a new append-only `inventory_movements` collection (`sale` / `restock` / `adjustment`, each row carrying the pool's `stockAfter`, plus optional order, actor and reason). Placement writes one `sale` row per line — **option pools only**, never the derived rollup (logging both would double count); product creation logs the opening balance; manual stock edits and variant-list changes append one `adjustment` row per pool that actually moved (label-only edits stay silent); cancellation and returns append `restock` rows. Rows are best-effort inside committed flows: a failed audit write is logged, never allowed to break the operation itself.
- **Manual stock adjustment** — `POST /api/inventory` (`products:update`) takes a signed `delta` and a `reason`, never the target value: the server recomputes and guards the write so no pool can go below zero (single-SKU pool → one `$expr` re-check + `$inc`; option pool → a single `$expr` over both pools, then an aggregation-pipeline update that raises the option and the rollup together). Each adjustment appends a ledger row and a `stock_adjusted` activity entry. The dashboard page `/dashboard/inventory` lists the ledger (`GET /api/inventory`, `products:view`, filterable by product/type/date) with an adjust dialog.
- **Invoice** — `/orders/[orderNumber]/invoice` renders a print-friendly invoice (no PDF library — the stack has none and none was added): the owning customer reads their own order first, staff holding `orders:view` may open any invoice, everyone else gets 404. A `PrintButton` triggers the browser print dialog; the site header/footer are `print:hidden`.
- **Review editing** — `PATCH /api/account/reviews/[id]` lets the author edit their own review: someone else's id answers 404 (not *your* review), a rejected review is a final moderation decision (409), and editing an **approved** review re-moderates it (`approved → pending`), rebuilds the product rollup and notifies staff (`review_pending`). An absent `title` keeps the stored one; `""` clears it — the same convention as every other optional text field.

### Order & inventory API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/inventory` | Movements ledger (`product`, `type`, `from`, `to`, `page`, `limit`), newest first — `products:view` |
| `POST /api/inventory` | Manual stock correction `{ product, variant?, delta, reason }` (404 unknown pool, 409 below zero) — `products:update` |
| `PATCH /api/account/reviews/[id]` | Edit your own review (404 others, 409 rejected; approved → pending) |

## Reports & notifications (Phase 15)

- **Sales reports** — `GET /api/admin/reports/sales` answers a weekly/monthly/yearly time-series over `orders.placedAt` (one `$dateTrunc` group plus a JS zero-fill walk): revenue excludes cancelled orders (the Phase 8 convention), buckets are UTC and zero-filled, money is rounded to 2 dp, and the summary carries revenue / orders / cancelled / discount / AOV. `?period=` picks the granularity (defaults: 12 weeks, 12 months, 5 years); `?from` / `?to` (`YYYY-MM-DD`, `to` inclusive) override the window. The span is capped at 10 years — a reversed or oversized window answers 400 instead of scanning forever.
- **Revenue by category** — `GET /api/admin/reports/revenue-by-category` joins `order item → product → category` *at report time*, so a rename or move is reflected immediately. The documented trade-off: order items store no category snapshot, so a **deleted** product lands in `Uncategorized` rather than keeping a historical copy, and the split reflects each product's *current* category. Shares are rounded to one decimal and sum to 100.
- **Courier performance** — `GET /api/admin/reports/courier-performance` counts bookings and outcomes from the `shipments` rows (the collection that owns those facts): booked, delivered, failed, `inTransit` as the honest remainder (booked − delivered − failed, so a future terminal status cannot vanish), delivery rate, and mean `bookedAt → deliveredAt` hours over delivered shipments that carry a `deliveredAt`.
- **COD settlement** — `GET /api/admin/reports/cod-settlement` classifies every `cod` order total into **collectible** (open statuses — cash the courier still collects), **awaiting remittance** (delivered — cash the courier holds) and **no settlement** (cancelled/returned), plus the raw per-status rows. Nothing is marked as already remitted: the real `cod_settlements` / `webhook_events` records land with the real courier provider in Phase 16 and reconcile against these numbers.
- **Reports page** — `/dashboard/reports` (Recharts): KPI cards, the sales area chart with a weekly/monthly/yearly switcher, category bars, the COD bucket cards + status pie, and the courier chart/table. Reading needs `analytics:view` — the existing Phase 8 key, so the 43-key catalog is unchanged.
- **Customer notifications** — `notifyUser()` is the single-customer twin of `notifyStaff()` (exactly one row, never throws) and six event kinds extend the model enum: `order_confirmed`, `order_processing`, `order_shipped`, `order_delivered`, `review_approved`, `review_rejected`. Real hooks only: placement files an `order_placed` receipt, every staff status move (confirmed / processing / shipped / delivered / cancelled / returned) lands in the buyer's inbox, a customer's own cancel confirms itself, and review verdicts notify the author with a link to the product page. Links are storefront paths — customers have no dashboard.
- **Customer read surface** — `/account/notifications` is the server-rendered inbox (all/unread filter, pagination, mark-read, mark-all) with a header bell showing the unread count. The API is session-scoped: `requireAuth()` supplies the id, the service filters every query on it, and a foreign row answers 404. Staff keep their existing dashboard inbox and sidebar badge; the shared label/icon maps (`src/lib/notification-display.ts`) are exhaustive over the type enum, so a new kind without a label is a compile error.

### Reports & notifications API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/reports/sales` | Sales time-series (`period=weekly|monthly|yearly`, `from`, `to`) — `analytics:view` |
| `GET /api/admin/reports/revenue-by-category` | Revenue share per current category (deleted products → Uncategorized) — `analytics:view` |
| `GET /api/admin/reports/courier-performance` | Per-courier booked/delivered/failed/in-transit, delivery rate, mean delivery hours — `analytics:view` |
| `GET /api/admin/reports/cod-settlement` | COD exposure by settlement bucket + raw per-status rows — `analytics:view` |
| `GET /api/account/notifications` | Your own inbox (`status`, `page`, `limit`) plus the unread count — session |
| `POST /api/account/notifications/[id]/read` | Mark one of your rows read (404 for others' ids) — session |
| `POST /api/account/notifications/read-all` | Mark your whole inbox read (returns how many changed) — session |

## Real courier & end-to-end tests (Phase 16)

- **HTTP courier adapter** — `src/lib/couriers/http.ts` books `POST {COURIER_API_URL}/bookings` with `x-courier-key`, `x-courier-timestamp` and `x-courier-signature` = `hex(hmac_sha256(COURIER_API_SECRET, \`${timestamp}.${body}\`))` (`signCourierRequest`). Availability is env-gated: without credentials `isAvailable()` is `false`, the booking select renders that option *disabled with a reason*, and a live failure answers `502 courier_unavailable` — **no fake tracking number is ever minted**. `manual` (in-house delivery) stays the default; bookings also open a `cod_settlements` row (`open`) for cash-on-delivery orders.
- **Signed webhooks** — `POST /api/webhooks/courier/[provider]` is unauthenticated *by design*: trust is the HMAC over the **raw** body plus timestamp (`hex(hmac_sha256(COURIER_WEBHOOK_SECRET, \`${timestamp}.${body}\`))`), constant-time verified and bounded by ±300 s of clock skew (`WEBHOOK_CLOCK_SKEW_SECONDS`) **before any database work**. Identity resolves from the signed body's `eventId` → `x-courier-event-id` → a `sha256:` hash of the exact bytes and is claimed idempotently under the unique `(provider, eventId)` index: a redelivery of a finished event is acknowledged as `duplicate` (never re-run), one stuck in `received`/`failed` is retried. An event is matched to a shipment by `{trackingNumber, courier}` and moved through the **same** state machine and conditional write as the staff path; the order machine is never advanced by a webhook. Unknown event types are stored and `ignored` — never guessed. No secret configured → honest `401`, no secret comparison at all.
- **COD settlements** — `cod_settlements` follows `open → collected → remitted` with `open|collected → void` (`src/lib/settlements/status.ts`). `collected` comes from a real delivery (staff transition or signed webhook), `remitted` needs a staff reference (min 3 chars), `void` needs a reason; every write is conditional, so two moderators clicking at once can never both win (`400 details.allowed` for an illegal move, `409` for a lost race). Cancelling or returning an order voids its settlement through `voidSettlementOnOrderEnd()` (best-effort with a loud log); `remitted` is terminal.
- **Staff surfaces** — `/dashboard/shipments` gained two cards: **COD settlements** (filter chips via `?settle=`, remittance/void actions gated by `courier:manage_delivery`) and **Courier webhook events** (the ten newest raw rows with their outcome; the payload is deliberately *not* inlined — it can carry recipient PII).
- **COD report reconciliation** — `GET /api/admin/reports/cod-settlement` now classifies against the real settlement rows: a `settlements` block `{ open, collected, remitted, void, unrecorded }` where `unrecorded` is the honest "no row yet" bucket. The weekly `defaultWindow()` bug (13 buckets on every day except Monday) is fixed: the window now aligns to the Monday of this week and always yields 12 buckets.
- **Public tracking** — `GET /api/shipments/[trackingNumber]` is unauthenticated: possession of the number *is* the credential, exactly like a courier's own tracking page. It answers the minimal `PublicTrackingView` — tracking number, courier, status, bookend dates and a `{status, at}` timeline — and never the order, the shipment id, staff names or internal notes. Exact match on the unique `trackingNumber` index; an unknown number answers `404`, malformed input (over 64 chars, control characters) `400`.
- **Playwright E2E** — `npm run test:e2e` drives a **production** build (`next build` + `next start`, `reuseExistingServer` locally) through the real journeys with no stubs: storefront → register → add to cart → checkout → staff confirmation → shipment booking → a signed courier webhook (tampered signature `401`, redelivery `duplicate`, public tracking view) → delivery → settlement `collected` → webhook log → reports → the customer's own tracking card. `e2e/global-setup.ts` loads `.env.local` and seeds through the project's **own** `seed:admin` / `seed:catalog` scripts, so E2E runs against exactly what a fresh deployment has. CI runs the suite as a separate `e2e` job with its own MongoDB service and a Chromium install.

### Real courier & tracking API surface

| Endpoint | Purpose |
|---|---|
| `POST /api/webhooks/courier/[provider]` | Signed courier webhook — `200` processed / ignored / duplicate, `401` bad signature or no secret, `400` non-object body, `404` unknown provider — HMAC only, no session |
| `GET /api/shipments/[trackingNumber]` | Public tracking view (minimal fields; `404` unknown number, `400` malformed) — no session |
| `GET /api/admin/settlements` | COD settlement list (`status`, `page`, `limit`) — `courier:view` |
| `POST /api/admin/settlements/[id]/remittance` | `collected → remitted` with a reference (min 3 chars) — `courier:manage_delivery` |
| `POST /api/admin/settlements/[id]/void` | `open\|collected → void` with a reason — `courier:manage_delivery` |
| `GET /api/admin/webhook-events` | Raw event log (`q`, `status`, `provider`, paging; payload omitted) — `courier:view` |

## Authentication & RBAC

- **Providers** — Auth.js (next-auth v4) credentials provider, bcrypt-hashed passwords, JWT sessions (7 days). No auth adapter: accounts live in our own `users` collection.
- **Roles** — `super_admin`, `moderator`, `customer`, stored in `roles` and referenced by `users.role`.
- **Permissions** — composite keys (`products:view`, `orders:update_status`, …) defined in `src/lib/permissions/catalog.ts` (43 assignable permissions across 14 modules) and synced into the `permissions` collection. A moderator's `users.permissions` array may only contain keys from that catalog — anything else is rejected server-side.
- **Enforcement** — every protected Route Handler and server component calls `requireAuth()` / `requireRole()` / `requirePermission()` from `src/lib/auth/guards.ts`. The database is the source of truth on each request (role, permissions and blocked status are re-read), so permission changes take effect immediately and a blocked account loses access at once.
- **Super Admin** — bypasses permission checks by role.
- **Customers** — no dashboard access at all (server-side redirect + 403 on staff APIs).
- **Escalation prevention** — `POST /api/moderators`, `PATCH /api/moderators/[id]`, `DELETE /api/moderators/[id]` and `PATCH /api/moderators/[id]/permissions` require the **super_admin role**, not merely a permission: a moderator holding `moderators:create` must not be able to mint an all-powerful account or delete a colleague.
- **Moderator management** — `/dashboard/moderators` is the team page behind `moderators:view`: search/status filter, pagination, an inline create/edit panel (name, email, optional phone, password, blocked toggle) and a permission matrix grouped by module with per-module All/None helpers. Writes render only for a Super Admin and call `POST /api/moderators`, `PATCH /api/moderators/[id]`, `PATCH /api/moderators/[id]/permissions` and `DELETE /api/moderators/[id]` (moderator-role accounts only; other users answer 404). An empty optional phone field is normalised to "no phone" on create, and `""` clears it on edit. Every mutation appends an `activity_logs` row (`module: "moderators"`).
- **Audit trail** — moderator create/update/permission changes/deletes are written to `activity_logs` (actor, action, previous → new permission set, IP, user agent). Logging is fire-and-forget: a failed audit write never breaks the operation.
- **Rate limiting** — in-memory fixed-window limiter on registration and sign-in (Redis is excluded by design; the limitation is documented in `src/lib/utils/rate-limit.ts`).
- **Sidebar** — permission-aware navigation computed on the server. Hiding UI is cosmetic only; the server rejects unauthorized calls regardless. "My account" is visible to every staff role (no module key); the signed-in name/email block also links there.

## Store settings (dashboard)

- **Page** — `/dashboard/settings` reads the singleton `store_settings` document (`src/models/StoreSetting.ts`). The form is grouped into three sections: **Storefront details** (store name, tagline, support email, support phone, address, announcement strip), **Checkout & orders** (delivery fee, free-delivery threshold, order-number prefix, ordering status **Open/Paused** and an optional pause message) and **Social links** (Facebook, Instagram, X, YouTube full http/https URLs shown in the footer). Rendering needs `settings:view`; store fields and the save button appear only with `settings:update`, and the API re-checks the same permission server-side. Below the store form the page renders the signed-in user's **Password** card (session-scoped; no settings permission needed to change your own password).
- **Defaults & clearing** — before the first save `getStoreSettings()` returns `STORE_SETTINGS_DEFAULTS` (`src/config/constants.ts`), so a fresh install works immediately: shipping defaults to `SHIPPING.FEE` (৳60) waived from `SHIPPING.FREE_OVER` (৳5,000), order prefix `SZ`, ordering open (`ordersPaused: false`, blank message = `ORDERS_PAUSED_MESSAGE`). Saving merges the submitted fields into the defaults; optional text/social/pause-message fields are cleared explicitly by sending `""`, and `0` shipping fee / threshold means free delivery. Older saved documents missing the new fields fall back to the defaults when read.
- **Effect on the storefront** — `SiteBrand`, `StoreAnnouncement` and `SiteFooter` read the saved values per request (inside Suspense with static fallbacks), so edits show up on the next storefront request without a redeploy. The saved shipping rule flows through `computeTotals()` into cart hydration, wishlist totals, coupon validation, checkout and `placeOrder()` (the cart view's free-shipping hint uses the same threshold), and `placeOrder()` builds each new order number with the saved prefix via `formatOrderNumber()` (`src/lib/orders/number.ts`). Orders already placed keep their original fees and numbers. Social links are protocol-checked (`isHttpUrl`) on write and on render so non-http(s) URLs can never become footer `href`s.
- **Pausing orders** — when `ordersPaused` is true, `placeOrder()` rejects new checkouts with `400` and the saved message (or the default copy) before touching stock, coupons, cart or counters — but after the idempotency replay, so a retry of an order placed before the pause still resolves to that order. Cart hydration exposes `orderingPaused` + the effective `orderingPausedMessage`: the cart shows an alert and replaces "Proceed to checkout" with a disabled "Checkout paused" button, and the checkout page disables "Place order" with the same message. Existing orders, shipments and staff operations are unaffected.
- **Audit** — every update writes an `activity_logs` row (`module: "settings"`, action `updated`, changed field names in metadata).

### Settings API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/admin/settings` | Current store settings (defaults when never saved) — `settings:view` |
| `PATCH /api/admin/settings` | Partial update (at least one field; `""` clears optional text/social/pause-message fields, `0` allows free delivery, `ordersPaused` pauses new orders) — `settings:update` |

### Moderator API surface

| Endpoint | Purpose |
|---|---|
| `GET /api/moderators` | List moderators (`q`, `isBlocked`, `page`, `limit`) — Super Admin |
| `POST /api/moderators` | Create moderator with explicit permissions — Super Admin |
| `PATCH /api/moderators/[id]` | Edit name/phone/password/blocked (`""` clears phone) — Super Admin |
| `DELETE /api/moderators/[id]` | Delete a moderator-role account (404 for customers/other roles) — Super Admin |
| `PATCH /api/moderators/[id]/permissions` | Replace the explicit permission set — Super Admin |
| `GET /api/permissions` | Permission catalog (43 keys / 14 modules) — Super Admin |

## Testing

| Layer | Location | Needs |
|---|---|---|
| Unit (312) | `src/lib/**`, `src/config/**`, `src/services/webhooks.service.test.ts` | nothing — pure functions |
| Integration (24) | `src/test/integration.test.ts` | a MongoDB (see below) |
| Integration (27) | `src/test/catalog.integration.test.ts` | a MongoDB (see below) |
| Integration (39) | `src/test/admin-catalog.integration.test.ts` | a MongoDB (see below) |
| Integration (25) | `src/test/cart-wishlist.integration.test.ts` | a MongoDB (see below) |
| Integration (23) | `src/test/orders.integration.test.ts` | a MongoDB (see below) |
| Integration (22) | `src/test/orders-admin.integration.test.ts` | a MongoDB (see below) |
| Integration (18) | `src/test/reviews.integration.test.ts` | a MongoDB (see below) |
| Integration (23) | `src/test/reviews-admin.integration.test.ts` | a MongoDB (see below) |
| Integration (30) | `src/test/shipments.integration.test.ts` | a MongoDB (see below) |
| Integration (22) | `src/test/customers.integration.test.ts` | a MongoDB (see below) |
| Integration (17) | `src/test/activity-logs.integration.test.ts` | a MongoDB (see below) |
| Integration (16) | `src/test/analytics.integration.test.ts` | a MongoDB (see below) |
| Integration (24) | `src/test/notifications.integration.test.ts` | a MongoDB (see below) |
| Integration (24) | `src/test/product-versions.integration.test.ts` | a MongoDB (see below) |
| Integration (16) | `src/test/scheduled-publishing.integration.test.ts` | a MongoDB (see below) |
| Integration (20) | `src/test/product-approval.integration.test.ts` | a MongoDB (see below) |
| Integration (26) | `src/test/coupons.integration.test.ts` | a MongoDB (see below) |
| Integration (19) | `src/test/account.integration.test.ts` | a MongoDB (see below) |
| Integration (28) | `src/test/product-depth.integration.test.ts` | a MongoDB (see below) |
| Integration (28) | `src/test/order-depth.integration.test.ts` | a MongoDB (see below) |
| Integration (21) | `src/test/reports.integration.test.ts` | a MongoDB (see below) |
| Integration (15) | `src/test/account-notifications.integration.test.ts` | a MongoDB (see below) |
| Integration (36) | `src/test/webhooks.integration.test.ts`, `src/test/settlements.integration.test.ts` (Phase 16) | a MongoDB (see below) |
| Integration (4) | `src/test/images.integration.test.ts` (image bytes regression) | a MongoDB (see below) |
| Integration (6) | `src/test/settings.integration.test.ts` (settings module) | a MongoDB (see below) |
| Integration (5) | `src/test/overview.integration.test.ts` (permission-aware overview) | a MongoDB (see below) |
| E2E (9) | `e2e/storefront.spec.ts`, `e2e/order-lifecycle.spec.ts`, `e2e/dashboard-theme.spec.ts`, `e2e/settings.spec.ts`, `e2e/account.spec.ts` | a production build + MongoDB + Chromium (Playwright) — `npm run test:e2e` |

**870 tests total (plus 9 Playwright end-to-end tests).** The Phase 2 suite covers registration, password hashing, authentication, blocking, moderator CRUD, permission assignment and activity logging; the Phase 3 suite covers catalogue visibility (drafts/archived), filters, sorts, pagination, relation hydration and taxonomy counts; the Phase 4 suite covers permission-guarded product/category/brand CRUD, slug conflict rules, reference-checked deletes, status transitions, image upload validation (magic bytes, dimensions, size limit, per-product cap) and activity logging; the Phase 5 suites cover guest-cart cookie lifecycle + merge-on-sign-in, quantity clamping, wishlist duplicate/visibility rules, checkout pricing (server-owned money, free-shipping threshold), atomic stock decrement with compensating restock, order placement/ownership/cancellation, and the admin orders RBAC matrix (`orders:view` / `update_status` / `cancel`) with transition legality; the Phase 6 suites cover review eligibility (delivered-order proof, one-per-product 409), the moderation state machine (no-op / illegal-jump 400, lost-race 409), the approve-only `Product.rating` rollup, public approved-only lists without email leaks, and the reviews RBAC matrix (`reviews:view` / `approve` / `delete`); the Phase 7 suites cover the courier adapter registry (exhaustiveness, honest availability, unique tracking numbers), the shipment state machine (stage skipping, terminal `delivered`, `deliveredAt`), booking preconditions (pending/terminal 400, duplicate 409 incl. the lost race), queue filters (status, tracking/order-number search, regex-literal `q`), shipment embedding in both order detail views, and the shipment RBAC matrix (`orders:create_shipment` / `courier:view` / `courier:manage_delivery`); the Phase 8 suites cover the customers module (role-scoped list/detail, profile edit incl. explicit phone clearing, the no-op block guard, staff-id 404s and the `customers:view/update/block` split), the activity-log read side (q over description/target/actor, UTC day ranges, deleted-actor population, append-only contract), the analytics report (hand-computed aggregates over fixture orders — cancelled revenue excluded, zero-filled days, snapshot top products, window boundaries) and notifications (fan-out to entitled staff only, never-throws, per-owner reads with 404 scoping, idempotent mark-read, the real `placeOrder`/`createReview` event hooks, and the `notifications:view` RBAC matrix); the Phase 9 suites cover version history (recording hooks with changed-field diffs, append-only guarantees, no-op silence, newest-first paging with hydration, cross-product 404s, restore semantics incl. slug-conflict 409 and the appended `restored` row), scheduled publishing (future-only/draft-only validation, schedule store/clear, manual-status cancellation, and the lazy storefront flip — due draft published once with a system version row, future schedules untouched, stale `publishAt` on published rows ignored) and the approval workflow (the 43-key catalog, the create and publish gates, the strict submit/approve/reject state machine with required rejection notes, activity-row-but-no-version-row side effects, and the `products:update` vs `products:approve` RBAC split); the Phase 11 suite covers the pure coupon pricing math (fixed, percentage, cap, clamp-to-subtotal, shipping kept pre-discount), every redemption rule (unknown, disabled, window, minimum, global quota, per-customer quota from order history), the race-safe reserve/release pair incl. its never-negative guard, and end-to-end couponed placement (bill discount, code snapshot, quota bump, invalid code leaving stock and cart untouched); the Phase 12 suite covers the profile edit (name/phone updates, `""` clears the phone, an absent field stays untouched, the email is never carried, 404 for a vanished account), the password change (current-password re-verification with 400 + no write on failure, the shared policy and difference rule), the address book (first-is-default, default promotion on delete, optional-field clearing, the 10-address cap with 409, cross-account 404s, the district requirement and book defaults) and the self-service integration (`placeOrder` persists `district`/`area`, the wishlist → cart move-to-cart path); and the Phase 13 suite covers the variant derivation invariant (money/stock/compare-at from the active options, empty list ⇒ single-SKU mode, a compare-at that no longer beats the price is dropped), option validation (unique labels, per-option compare-at above price), stable option ids across saves with replace-list semantics, version snapshots (`variants` only when they actually changed, `seo`/`lowStockThreshold` in the 14-field snapshot), cart line identity `(product, variant)` with per-option hydration and the deactivated-option unavailable state, order placement against the **option's** stock pool (both pools decremented/restored, snapshot carries `variantLabel`, a sold-out option blocks even when the rollup would allow it), category hierarchy (parent assignment, self/ancestor cycle rejection, dangling-parent 404, child-blocked deletes, subtree ids + subtree listing), taxonomy image upload/replace/delete with magic-byte validation, SEO override persistence/clearing, the per-product low-stock threshold, and best-seller ranking (`soldCount > 0`, published only); and the Phase 14 suite covers the `returned` staff decision (stock/soldCount restoration, the `restock` ledger row with its reason, the `order_returned` fan-out to entitled staff, terminality, and review eligibility after a return), checkout idempotency (key replay without a second order or double decrement, per-owner key scoping, the compensated duplicate-insert race, and the schema boundary for malformed keys), the inventory ledger (per-line `sale` rows with pool-only logging, opening stock on create, manual and variant-list `adjustment` rows incl. label-only silence and per-option diffs, cancel restocks), `adjustStock` (activity rows, below-zero guards for both pool shapes, 404/400 probes), the filtered movement list, review editing (ownership 404, rejected 409, approved → pending re-moderation with rollup rebuild and staff notification, title semantics, the viewer's `ownReview`), and invoice access (owner vs staff `orders:view` vs 404); and the Phase 15 suite covers the four reports (hand-computed sales buckets with cancelled revenue excluded and zero-filled UTC periods, the weekly alignment, default window sizes, empty-window honesty, the reversed/oversized-window 400s, the category join incl. the deleted-product `Uncategorized` bucket and cancelled-order exclusion, courier outcome counts with the honest in-transit remainder and mean delivery hours, the COD three-bucket classification with buckets that add up to the total, the strict/lenient query parses, and the `analytics:view` RBAC matrix) and the customer notification surface (`notifyUser` writing exactly one row for exactly one account and never throwing, the real hooks — placement receipt, every staff status move with storefront links, customer and staff cancels, review verdicts to the author — per-owner reads with 404 scoping and mark-all isolation, `requireAuth` answering 401 signed out, and the label/icon maps staying exhaustive over the type enum); and the Phase 16 suites cover the HTTP courier adapter contract (env-gated availability, HMAC request signing, the honest `502 courier_unavailable` with no fake tracking number ever minted), the webhook signature rules (constant-time verification, the ±300 s clock-skew window, pinned known-answer vectors), the ingestion pipeline (raw-body HMAC rejection before any database work, idempotent `(provider, eventId)` claims with redelivery → `duplicate`, shipment matching by provider + tracking number, honest `ignored` reasons), the settlement state machine (conditional `open → collected → remitted` / `void` moves, lost-race 409s, void-on-cancel/return, the remittance-reference and void-reason requirements), the public tracking view (minimal field set, exact-match 404, malformed-input 400) and the COD report's settlement reconciliation (the `unrecorded` bucket and the fixed weekly window alignment) — all against a real database. The audit pass adds coverage for optional blank phone registration, moderator lookup/update/delete, store settings defaults/merge/clear/audit, and the image routes returning real bytes from lean queries. The overview suite covers the permission-aware `/dashboard` landing page: hand-checked live aggregates for every widget on a Super Admin account (30-day revenue excluding cancellations, order status counts, recent orders, per-product low-stock thresholds, COD settlement sums, active coupons, own-inbox unread count), skipped unpermitted modules for limited moderators (catalogue/reviews, orders/courier, notifications-only), strict own-inbox notification scoping, and the empty-permissions state. The settings additions cover custom shipping-rule totals (incl. zero fee = always free), order-number formatting from a configured prefix, validation/normalisation of shipping numbers, order prefixes, ordering-pause settings and http(s)-only social URLs, persistence/clearing of the new settings, cart totals hydrating the saved shipping rule, and order placement using the saved shipping rule and order prefix. Ordering-pause coverage verifies the 400 rejection with saved vs default message (no order, stock or cart mutation), the cart view's `orderingPaused` flag and message fallback, and the settings schema's boolean/length rules; staff self-service coverage verifies that a moderator's own profile write is audited under `moderators`. The dashboard-theme coverage adds unit tests for the preference parser and pre-paint script, plus an end-to-end test of the Light/Dark switch, reload persistence, client-side navigation and storefront isolation. The settings end-to-end test saves the form, rejects an invalid social URL inline, verifies persistence after reload, the footer link on the storefront and the paused cart/checkout UI (disabled checkout/paused notice), then restores the original values and cart. The account end-to-end test opens "My account" from the sidebar, saves and reloads its own phone number, rejects a wrong current password, changes the password for real, checks the password card on `/dashboard/settings`, and restores both phone and password.

The suites wipe only their own collections, but they share one test database, so `vitest.config.mts` sets `fileParallelism: false` and the files run sequentially (adding a suite that runs in parallel would let it wipe another suite's rows mid-run).

MongoDB for integration tests, in order of preference:

1. **`TEST_MONGODB_URI`** — set it to a dedicated `*test*` database (e.g. `…/shopszoo_test`) in `.env.local`; the suite clears its collections before each run and **refuses to touch any database whose name doesn't contain `test`**.
2. **mongodb-memory-server** — used when `TEST_MONGODB_URI` is unset. On Windows it needs the VC++ 2015–2022 Redistributable (`vcruntime140.dll` / `msvcp140.dll`); without it the suite reports those tests as skipped.


## Deployment (Vercel)

1. **Import the repo** — push to GitHub, then import `Shipon-Roy/shopsZoo` in Vercel. The framework is auto-detected; `vercel.json` pins `npm ci` + `npm run build`.
2. **Set environment variables** (Project → Settings → Environment Variables, for Production *and* Preview):

   | Key | Value |
   |---|---|
   | `MONGODB_URI` | MongoDB Atlas connection string (pick an Atlas region near the deployment) |
   | `NEXTAUTH_SECRET` | `npx auth secret` — production validation requires ≥ 32 characters |
   | `NEXTAUTH_URL` | `https://<project>.vercel.app` — Auth.js v4 needs the exact production origin |
   | `COURIER_*` | Optional (Phase 7 adapter credentials) |

   `SUPER_ADMIN_*` keys are **not** set on Vercel — seeding runs from your machine, not from the deployment.
3. **Seed once against Atlas, from your machine**: `npm run seed:admin` (roles, 43 permissions, Super Admin) and `npm run seed:catalog` (demo catalogue).
4. **Deploy** — every push to `main` runs `.github/workflows/ci.yml` (lint → typecheck → tests → build → E2E) first; Vercel then builds the same `npm run build`.

**What runs where:** everything is a serverless function. There is deliberately no cron, queue or WebSocket: scheduled publishing flips on the next storefront read (see Phase 9), notifications are in-app only, and analytics are computed live per request.

**Serverless caveats (honest):**

- The in-memory rate limiter counts **per instance** — under serverless concurrency it is weaker than a single long-running process (documented in `src/lib/utils/rate-limit.ts`; Redis is excluded by design).
- Mongoose connections are cached per warm instance (global-symbol pattern); a cold start pays one connection.
- Image uploads are capped at 2 MB per image (`IMAGE_UPLOAD.MAX_SIZE_BYTES`), comfortably under Vercel's request-body limit.
- Preview deployments share one `NEXTAUTH_URL`: sign-in works on the production domain; for auth on preview URLs set a per-environment `NEXTAUTH_URL` (and matching cookie settings).
- Local production parity: `npm run build && npm run start`.

## Development Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation (config, DB, errors, utilities, health check) | ✅ |
| 2 | Authentication & RBAC (login/register, guards, moderators, audit log) | ✅ |
| 3 | Storefront (home, listing, search, filters, details) | ✅ |
| 4 | Product / category / brand management | ✅ |
| 5 | Cart, wishlist, checkout, COD orders | ✅ |
| 6 | Reviews & ratings, search polish | ✅ |
| 7 | Courier integration (adapter pattern) | ✅ |
| 8 | Customers, notifications, analytics, activity logs | ✅ |
| 9 | Version history, approval workflow, scheduled publishing | ✅ |
| 10 | Testing & deployment | ✅ |
| 11 | Coupons & discounts | ✅ |
| 12 | Customer self-service | ✅ |
| 13 | Product depth | ✅ |
| 14 | Order & inventory depth | ✅ |
| 15 | Reports & notifications | ✅ |
| 16 | Real courier (HTTP adapter + signed webhooks), COD settlements, public tracking, Playwright E2E | ✅ |

## License

Private — all rights reserved.
