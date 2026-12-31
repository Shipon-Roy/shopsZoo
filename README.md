# ShopsZoo

[![CI](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml/badge.svg)](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16.5-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_9-green?logo=mongodb)
![License](https://img.shields.io/badge/license-private-red)

A production-ready, full-stack e-commerce platform — customer storefront and admin dashboard in a single Next.js repository. No separate backend, no external storage, no payment gateway required to run.

---

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Features](#features)
  - [Storefront](#storefront)
  - [Admin Dashboard](#admin-dashboard)
  - [Authentication & RBAC](#authentication--rbac)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Environment Variables](#environment-variables)
- [Scripts](#scripts)
- [API Reference](#api-reference)
- [Architecture Notes](#architecture-notes)
- [Testing](#testing)
- [Deployment](#deployment)

---

## Overview

ShopsZoo combines a customer-facing storefront with a full staff administration panel. Every page on the storefront is a **Partial Prerender**: the static shell builds without touching the database, and data streams in behind `<Suspense>` at request time. The admin dashboard is permission-aware at every layer — the server never queries data the caller isn't allowed to see, and no UI button bypasses a server-side guard.

The platform targets a Bangladeshi market (prices in ৳, cash-on-delivery only, district/thana shipping fields) and is built in clearly defined phases up to Phase 16, which adds a real HMAC-signed courier HTTP adapter, COD settlement tracking, and full Playwright E2E coverage.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16.5 — App Router, Partial Prerender, React Compiler |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 4 + shadcn/ui + Lucide React |
| Forms | React Hook Form 7 + Zod 4 |
| Charts | Recharts 3 |
| Database | MongoDB (Atlas or local) via Mongoose 9 |
| Auth | next-auth v4 (Auth.js) — credentials provider, bcryptjs, JWT sessions |
| HTTP client | Axios |
| Unit / Integration tests | Vitest 5 |
| End-to-end tests | Playwright |
| Dev build | Turbopack |

**Not used (by design):** TanStack Query, Zustand, Redis, Cloudinary, Nodemailer, Stripe, SSLCommerz, a separate Express backend.

---

## Features

### Storefront

- **Home page** — hero + four async content rails: Featured, Best Sellers, Shop by Category, New Arrivals. All rails stream behind `<Suspense>` with skeleton fallbacks; the page builds statically with no database access.
- **Product catalogue** (`/products`) — search, filter by category / brand / price / rating / stock, sort (newest, price, rating, popularity), pagination. Only `published` products are visible.
- **Product detail** (`/products/[slug]`) — image gallery, product variants (label-based options with per-option stock), JSON-LD `Product` schema, breadcrumbs, related items, qty stepper, add-to-cart, add-to-wishlist, review section.
- **Category & brand pages** — scoped product listings with category hierarchy (subtree BFS).
- **Cart** — guest cart via an httpOnly `sz_guest` cookie; merges into the user cart on sign-in. Per-line qty steppers, unavailability notices, free-shipping hint, ordering-paused banner.
- **Checkout** — sign-in required, COD only, configurable flat shipping fee (default ৳60, free over ৳5,000). Coupon apply box, one-tap saved address chips, idempotency key per attempt.
- **Orders** — order history, status timeline, cancel button (pending orders only), shipment tracking card, print-friendly invoice page.
- **Wishlist** — saved published products; offline items shown with `available: false` rather than disappearing.
- **Account** (`/account`) — profile edit (name / phone), password change, address book (up to 10 saved addresses), customer notifications inbox with unread bell badge.
- **Customer notifications** — in-app inbox events: `order_confirmed`, `order_processing`, `order_shipped`, `order_delivered`, `review_approved`, `review_rejected`.

### Admin Dashboard

#### Products
- Filterable table (all statuses including drafts and archived).
- Create / edit form with gallery manager (magic-byte-validated uploads, 2 MB/file, 8 images/product), status control, and label-based variants.
- **Approval workflow** — a creator without `products:approve` starts at `pending`; an approver promotes to `approved` before publication.
- **Scheduled publishing** — set a future `publishAt` on a draft; the storefront flips it atomically on the first request after that time.
- **Version history** — every create, edit and status change appends a full 12-field snapshot. Restore re-applies a snapshot as a new version — history is append-only and pre-restore state stays recoverable.
- SEO overrides (`<title>` / meta description / Open Graph).

#### Orders & Shipments
- Order search (order number / customer / email), status filter, pagination.
- Order detail with status advancement, shipment booking, cancel.
- **Shipment queue** — status controls (`booked → in_transit → out_for_delivery → delivered`, with `failed`), COD settlements panel (`open → collected → remitted`), courier webhook event log.
- **Public tracking** — `GET /api/shipments/[trackingNumber]` (unauthenticated; possession of the number is the credential).

#### Reviews
- Moderation queue with approve / reject / delete controls.
- State machine: `pending → approved | rejected`, `approved → rejected`, `rejected → approved`.
- Review editing by the author re-moderates an approved review back to `pending`.

#### Customers
- Search (name / email / phone), active / blocked filter, per-customer lifetime stats.
- Block / unblock — takes effect immediately on the next request; a blocked session dies at once.

#### Coupons
- Fixed (৳) or percentage discounts, minimum order amount, per-customer usage cap, global usage limit, `startsAt` / `expiresAt` window, active toggle.
- Lifecycle badges: active / scheduled / expired / inactive / exhausted.
- Checkout preview and order placement both compute discount from the same pure functions — preview and bill cannot disagree.

#### Analytics & Reports
- **Analytics** (`/dashboard/analytics`) — live revenue, order count, AOV, new customers (excludes cancelled orders) for 7 / 30 / 90-day windows; Recharts area chart + best-sellers table.
- **Reports** (`/dashboard/reports`) — sales time-series (weekly / monthly / yearly), revenue by current category, courier performance (delivery rate, mean delivery hours), COD settlement reconciliation.

#### Other Modules
- **Inventory** — append-only movements ledger (sale / restock / adjustment), manual stock adjustment dialog (`delta`-based, never raw value).
- **Activity logs** — append-only audit trail written by every mutation; filterable by module, action, actor, and date range. No delete endpoint.
- **Moderators** — team management with per-module permission matrix (Super Admin only). 43 assignable permissions across 14 modules.
- **Settings** — store name, tagline, announcement strip, support contact, delivery fee / free-delivery threshold, order-number prefix, ordering pause flag + message, footer social links.
- **Dashboard theme** — light / dark toggle stored in `localStorage`; a `beforeInteractive` script prevents a flash on `/dashboard*` routes; leaving the dashboard removes the `dark` class so the storefront always stays light.
- **Staff notifications** — in-app inbox events: `order_placed`, `low_stock`, `review_pending`, `order_cancelled`, `delivery_failed`, `order_returned`. Per-user read state; mark-read and mark-all-read.

### Authentication & RBAC

- **Provider:** credentials only (email + password). No OAuth / social login.
- **Roles:** `super_admin`, `moderator`, `customer`.
- **Permissions:** 43 composite keys (e.g. `products:view`, `orders:update_status`) across 14 modules, stored in a `permissions` collection and enforced on every protected route.
- **Enforcement:** `requireAuth()` / `requireRole()` / `requirePermission()` are called in every Route Handler and protected server component. Role, permissions, and `isBlocked` are re-read from the database on **every request** — changes take effect immediately without waiting for a session to expire.
- **Super Admin bypass:** role-level bypass of all permission checks.
- **Escalation prevention:** moderator management endpoints require the `super_admin` role, not just a permission — a moderator cannot mint a more powerful account.
- **Rate limiting:** in-memory fixed-window limiter on registration and sign-in.

---

## Project Structure

```
src/
├── app/
│   ├── (auth)/           # Login / register pages
│   ├── (store)/          # Storefront — home, catalogue, PDP, cart, checkout, orders, wishlist, account
│   ├── dashboard/        # Admin shell — all staff modules
│   └── api/              # Route Handlers (thin; logic lives in services)
│       ├── account/      # Customer self-service
│       ├── admin/        # Permission-guarded CRUD
│       ├── cart/         # Guest + signed-in cart
│       ├── coupons/      # Coupon validation (checkout preview)
│       ├── inventory/    # Stock ledger
│       ├── moderators/   # Moderator management
│       ├── notifications/# Customer notifications
│       ├── orders/       # Customer orders
│       ├── permissions/  # Permission catalog
│       ├── products/     # Public catalogue + reviews
│       ├── shipments/    # Public tracking
│       ├── webhooks/     # Signed courier webhooks
│       ├── wishlist/     # Saved products
│       ├── images/       # Product image binaries
│       └── taxonomy-images/ # Category cover / brand logo binaries
├── components/           # ui/ · store/ · dashboard/ component groups
├── lib/
│   ├── auth/             # Auth.js config, session, server-side guards
│   ├── cart/             # Guest cookie plumbing (sz_guest)
│   ├── catalog/          # Pure product filter/sort builders
│   ├── couriers/         # CourierAdapter contract + registry
│   ├── db/               # Cached Mongoose connection
│   ├── errors/           # ApiError subclasses + withApiHandler() wrapper
│   ├── orders/           # computeTotals(), order status state machine
│   ├── permissions/      # RBAC catalog (43 keys)
│   ├── reviews/          # Review moderation state machine
│   ├── settlements/      # COD settlement state machine
│   ├── shipments/        # Shipment status state machine
│   ├── utils/            # cn, response envelopes, pagination, rate-limit, slug
│   └── validations/      # Shared Zod schemas
├── models/               # 23 Mongoose models
├── services/             # Business logic used by route handlers
├── hooks/                # Client-side React hooks
├── types/                # Shared TypeScript types (incl. next-auth augmentation)
└── config/               # Validated environment + constants
scripts/
├── seed-super-admin.ts   # Idempotent: seeds roles, permission catalog, Super Admin
├── seed-catalog.ts       # Idempotent: seeds 8 categories, 6 brands, 26 products, 52 images
├── load-env.ts           # Env loader for scripts
└── lib/png.ts            # Dependency-free PNG generator (for seed images)
e2e/                      # Playwright end-to-end specs
```

### Mongoose Models (23)

`User` · `Role` · `Permission` · `ActivityLog` · `Category` · `Brand` · `Product` · `ProductVersion` · `ProductImage` · `TaxonomyImage` · `Cart` · `WishlistItem` · `Order` · `Shipment` · `Review` · `Notification` · `Counter` · `Coupon` · `StoreSetting` · `CodSettlement` · `InventoryMovement` · `CourierProvider` · `WebhookEvent`

---

## Getting Started

### Prerequisites

- **Node.js** ≥ 20
- **MongoDB** — a local instance (`mongodb://localhost:27017`) or a [MongoDB Atlas](https://www.mongodb.com/atlas) free-tier cluster

### Installation

```bash
# 1. Clone and install
git clone https://github.com/Shipon-Roy/shopsZoo.git
cd shopsZoo
npm install

# 2. Configure environment
cp .env.example .env.local
# Open .env.local and fill in MONGODB_URI, NEXTAUTH_SECRET,
# SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD

# 3. Seed roles, permission catalog, and the Super Admin account
npm run seed:admin

# 4. Seed the demo catalogue (categories, brands, 26 products, 52 PNG images)
npm run seed:catalog

# 5. Start the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) for the storefront.  
Open [http://localhost:3000/api/health](http://localhost:3000/api/health) to verify the server is running.  
Sign in at [http://localhost:3000/login](http://localhost:3000/login) with the credentials from `.env.local`.

> **MongoDB Atlas SRV note:** If `mongodb+srv://` fails (SRV lookups blocked by your DNS), use the equivalent non-SRV URI: `mongodb://user:pass@host1:27017,host2:27017/dbname?replicaSet=<set>&authSource=admin&tls=true`. Inspect the SRV record with `nslookup -type=SRV _mongodb._tcp.<cluster-host>`.

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `MONGODB_URI` | ✅ | `mongodb://` or `mongodb+srv://` connection string |
| `NEXTAUTH_SECRET` | ✅ | Auth.js signing secret — ≥ 32 chars in production (`npx auth secret`) |
| `NEXTAUTH_URL` | Production | Base URL of the app (e.g. `https://shopszoo.example.com`) |
| `SUPER_ADMIN_EMAIL` | Seed | Email of the Super Admin created by `npm run seed:admin` |
| `SUPER_ADMIN_PASSWORD` | Seed | ≥ 8 chars, containing a letter and a number |
| `SUPER_ADMIN_NAME` | Seed | Display name — defaults to `ShopsZoo Admin` |
| `TEST_MONGODB_URI` | Optional | A **test** database for the Vitest integration suite; leave unset to use `mongodb-memory-server` |
| `COURIER_PROVIDER` | Optional | Courier adapter key (phase 16) |
| `COURIER_API_URL` | Optional | Courier booking endpoint base URL |
| `COURIER_API_KEY` | Optional | HTTP courier API key |
| `COURIER_API_SECRET` | Optional | HMAC-SHA256 signing secret for outbound courier requests |
| `COURIER_WEBHOOK_SECRET` | Optional | HMAC-SHA256 secret for verifying incoming courier webhooks |
| `COURIER_TRACKING_URL` | Optional | Public tracking URL prefix |

All secrets go in `.env.local` (git-ignored). `.env.example` is safe to commit.

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server with Turbopack and hot reload |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `next typegen && tsc --noEmit` |
| `npm test` | Vitest unit + integration suite (single run) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:e2e` | Playwright E2E — builds prod, seeds the DB, runs the full journey |
| `npm run seed:admin` | Idempotently seed roles, permission catalog, and the Super Admin |
| `npm run seed:catalog` | Idempotently seed categories, brands, products, and placeholder images |

---

## API Reference

All responses follow a consistent envelope: `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? } }`. Validation failures answer `400` with Zod issue details. Auth failures answer `401` / `403`. State-machine violations answer `400` with `details.allowed`.

<details>
<summary><strong>Public storefront</strong></summary>

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/products` | Search / filter / sort / paginate published products (`q`, `category`, `brand`, `minPrice`, `maxPrice`, `minRating`, `inStock`, `featured`, `sort`, `page`, `limit`) |
| GET | `/api/products/[slug]` | Product detail (published only) |
| GET | `/api/products/[slug]/reviews` | Approved reviews (`sort` = newest/highest/lowest, `page`, `limit`) |
| POST | `/api/products/[slug]/reviews` | Write a review (auth; 403 if not received; 409 on duplicate) |
| GET | `/api/categories` | Active categories with published-product counts |
| GET | `/api/brands` | Active brands with published-product counts |
| GET | `/api/images/[id]/[imageId]` | Product image binary (1-year immutable cache) |
| GET | `/api/taxonomy-images/[kind]/[id]` | Category cover / brand logo binary |
| GET | `/api/shipments/[trackingNumber]` | Public shipment tracking (no auth required) |
| POST | `/api/coupons/validate` | Preview coupon discount + adjusted total (auth) |

</details>

<details>
<summary><strong>Cart & wishlist</strong></summary>

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/cart` | Hydrated cart (guest cookie or signed-in user; merges guest cart on sign-in) |
| POST | `/api/cart` | Add `{ product, qty?, variant? }` |
| PATCH | `/api/cart/[lineId]` | Set quantity on a line |
| DELETE | `/api/cart/[lineId]` | Remove one line |
| DELETE | `/api/cart` | Empty the cart |
| GET | `/api/wishlist` | Saved products list |
| POST | `/api/wishlist` | Save `{ product }` (409 on duplicate) |
| DELETE | `/api/wishlist/[productId]` | Remove from wishlist |

</details>

<details>
<summary><strong>Orders</strong></summary>

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/orders` | Customer order history (paginated) |
| POST | `/api/orders` | Place an order from cart (COD; server recomputes totals) |
| GET | `/api/orders/[id]` | One owned order (404 for other accounts) |
| POST | `/api/orders/[id]/cancel` | Cancel a pending order (409 otherwise; restocks) |

</details>

<details>
<summary><strong>Account self-service</strong></summary>

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/account/profile` | Own profile (password hash never returned) |
| PATCH | `/api/account/profile` | Edit `name` / `phone` (`""` clears phone) |
| POST | `/api/account/password` | Change password (re-verifies current password) |
| GET | `/api/account/addresses` | Address book, default first |
| POST | `/api/account/addresses` | Save an address (409 above 10) |
| PATCH | `/api/account/addresses/[id]` | Patch one address (`isDefault` moves the flag) |
| DELETE | `/api/account/addresses/[id]` | Remove one (default auto-promoted) |
| GET | `/api/account/notifications` | Customer notifications inbox (`status`, `page`, `limit`) |
| POST | `/api/account/notifications/[id]/read` | Mark one notification read |
| POST | `/api/account/notifications/read-all` | Mark all read (returns `{ updated }`) |
| PATCH | `/api/account/reviews/[id]` | Edit own review (409 if rejected; approved → pending) |

</details>

<details>
<summary><strong>Admin — products</strong></summary>

| Method | Endpoint | Permission |
|---|---|---|
| GET | `/api/admin/products` | `products:view` |
| POST | `/api/admin/products` | `products:create` |
| GET | `/api/admin/products/[id]` | `products:view` |
| PATCH | `/api/admin/products/[id]` | `products:update` |
| DELETE | `/api/admin/products/[id]` | `products:delete` |
| POST | `/api/admin/products/[id]/status` | `products:publish` |
| POST | `/api/admin/products/[id]/approval` | `products:update` (submit) · `products:approve` (approve/reject) |
| POST | `/api/admin/products/[id]/images` | `products:update` |
| PATCH | `/api/admin/products/[id]/images/[imageId]` | `products:update` |
| DELETE | `/api/admin/products/[id]/images/[imageId]` | `products:update` |
| GET | `/api/admin/products/[id]/versions` | `products:view` |
| GET | `/api/admin/products/[id]/versions/[versionId]` | `products:view` |
| POST | `/api/admin/products/[id]/versions/[versionId]/restore` | `products:update` |

</details>

<details>
<summary><strong>Admin — categories, brands, orders, reviews</strong></summary>

| Method | Endpoint | Permission |
|---|---|---|
| GET / POST | `/api/admin/categories` | `categories:view` / `categories:create` |
| PATCH / DELETE | `/api/admin/categories/[id]` | `categories:update` / `categories:delete` |
| POST / DELETE | `/api/admin/categories/[id]/image` | `categories:update` |
| GET / POST | `/api/admin/brands` | `brands:view` / `brands:create` |
| PATCH / DELETE | `/api/admin/brands/[id]` | `brands:update` / `brands:delete` |
| POST / DELETE | `/api/admin/brands/[id]/image` | `brands:update` |
| GET | `/api/admin/orders` | `orders:view` |
| GET | `/api/admin/orders/[id]` | `orders:view` |
| POST | `/api/admin/orders/[id]/status` | `orders:update_status` |
| POST | `/api/admin/orders/[id]/shipment` | `orders:create_shipment` |
| GET | `/api/admin/reviews` | `reviews:view` |
| GET | `/api/admin/reviews/[id]` | `reviews:view` |
| POST | `/api/admin/reviews/[id]/status` | `reviews:approve` |
| DELETE | `/api/admin/reviews/[id]` | `reviews:delete` |

</details>

<details>
<summary><strong>Admin — shipments, coupons, customers, analytics, settings, moderators</strong></summary>

| Method | Endpoint | Permission |
|---|---|---|
| GET | `/api/admin/shipments` | `courier:view` |
| POST | `/api/admin/shipments/[id]/status` | `courier:manage_delivery` |
| GET | `/api/admin/settlements` | `courier:view` |
| POST | `/api/admin/settlements/[id]/remittance` | `courier:manage_delivery` |
| POST | `/api/admin/settlements/[id]/void` | `courier:manage_delivery` |
| GET | `/api/admin/webhook-events` | `courier:view` |
| GET / POST | `/api/admin/coupons` | `coupons:view` / `coupons:create` |
| GET / PATCH / DELETE | `/api/admin/coupons/[id]` | `coupons:view` / `coupons:update` / `coupons:delete` |
| GET | `/api/admin/customers` | `customers:view` |
| GET | `/api/admin/customers/[id]` | `customers:view` |
| PATCH | `/api/admin/customers/[id]` | `customers:update` |
| POST | `/api/admin/customers/[id]/block` | `customers:block` |
| GET | `/api/admin/analytics` | `analytics:view` |
| GET | `/api/admin/reports/sales` | `analytics:view` |
| GET | `/api/admin/reports/revenue-by-category` | `analytics:view` |
| GET | `/api/admin/reports/courier-performance` | `analytics:view` |
| GET | `/api/admin/reports/cod-settlement` | `analytics:view` |
| GET | `/api/admin/activity-logs` | `activity_logs:view` |
| GET / PATCH | `/api/admin/settings` | `settings:view` / `settings:update` |
| GET / POST | `/api/moderators` | Super Admin |
| PATCH / DELETE | `/api/moderators/[id]` | Super Admin |
| PATCH | `/api/moderators/[id]/permissions` | Super Admin |
| GET | `/api/permissions` | Super Admin |
| GET / POST | `/api/admin/inventory` | `products:view` / `products:update` |
| POST | `/api/webhooks/courier/[provider]` | HMAC signature only (no session) |

</details>

---

## Architecture Notes

**Route Handlers are thin.** Every handler validates its input with Zod, calls a service function, and returns a response envelope. No business logic lives in handlers.

**Errors are typed.** Services throw `ApiError` subclasses (`NotFoundError`, `ConflictError`, etc.). The `withApiHandler()` wrapper maps them to HTTP responses and never leaks internal details.

**The server is the enforcement point.** UI hiding (disabled buttons, hidden sections) is cosmetic. Every permission check that matters lives in the service or route handler.

**Prices and totals are always computed server-side.** Request bodies from the client never carry money. `computeTotals()` in `src/lib/orders/pricing.ts` is the single source of truth for cart totals, shipping, discounts, and order amounts.

**Images are stored in MongoDB.** No external CDN or object storage. Product images and taxonomy images (category covers, brand logos) are raw binary buffers, served by dedicated Route Handlers with 1-year immutable cache headers and SVG-safe CSP. `toImageBytes()` normalises Mongoose 9 BSON `Binary` wrappers to `Uint8Array`.

**State machines are shared.** Order status, shipment status, review status, COD settlement status, and product approval status are all enforced by the same state-machine functions whether the caller is staff in the dashboard, a customer on the storefront, or a signed webhook event.

**All database writes involving stock, coupons, or concurrent moderation use conditional updates.** A lost race answers `409` with `details.allowed` — never silently double-processes or silently ignores a mutation.

---

## Testing

| Layer | Location | Count | Needs |
|---|---|---|---|
| Unit | `src/lib/**`, `src/config/**`, `src/services/webhooks.service.test.ts` | 312 | Nothing — pure functions |
| Integration | `src/test/integration.test.ts` | 24 | MongoDB |
| Integration | `src/test/catalog.integration.test.ts` | 27 | MongoDB |
| Integration | `src/test/admin-catalog.integration.test.ts` | 39 | MongoDB |
| Integration | `src/test/cart-wishlist.integration.test.ts` | 25 | MongoDB |
| Integration | `src/test/orders.integration.test.ts` | 23 | MongoDB |
| Integration | `src/test/orders-admin.integration.test.ts` | 22 | MongoDB |
| Integration | `src/test/reviews.integration.test.ts` | 18 | MongoDB |
| Integration | `src/test/reviews-admin.integration.test.ts` | 23 | MongoDB |
| Integration | `src/test/shipments.integration.test.ts` | 30 | MongoDB |
| Integration | `src/test/customers.integration.test.ts` | 22 | MongoDB |
| Integration | `src/test/activity-logs.integration.test.ts` | 17 | MongoDB |
| Integration | `src/test/analytics.integration.test.ts` | 16 | MongoDB |
| Integration | `src/test/notifications.integration.test.ts` | 24 | MongoDB |
| E2E | `e2e/` | — | Production build + MongoDB |

```bash
# Run unit + integration tests (uses mongodb-memory-server if TEST_MONGODB_URI is not set)
npm test

# Run E2E tests (builds and starts the production server, seeds the DB)
npm run test:e2e
```

The Playwright E2E suite drives a **production build** (never the dev server in CI) through the full order journey with no stubs: register → browse → add to cart → checkout → staff confirmation → shipment booking → signed courier webhook (tampered-signature test, redelivery deduplication, public tracking view) → delivery → COD settlement collected → reports.

---

## Deployment

1. Set all required environment variables on your host (see [Environment Variables](#environment-variables)).
2. Run the seed scripts once against your production database:
   ```bash
   npm run seed:admin
   npm run seed:catalog
   ```
3. Build and start:
   ```bash
   npm run build
   npm run start
   ```

The app requires no file-system writes at runtime (images are stored in MongoDB) and no background job runner (scheduled publishing fires on the first storefront read after the scheduled time).

For platforms like Vercel, set `NEXTAUTH_URL` to your deployment URL. MongoDB Atlas free tier is sufficient for development and low-traffic production use.
