<div align="center">

# 🛍️ ShopsZoo

**A full-stack e-commerce platform built with Next.js, MongoDB, and TypeScript.**

[![CI](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml/badge.svg)](https://github.com/Shipon-Roy/shopsZoo/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16.5-black?logo=next.js&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_9-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

[Live Demo](#) · [Report a Bug](https://github.com/Shipon-Roy/shopsZoo/issues) · [Request a Feature](https://github.com/Shipon-Roy/shopsZoo/issues)

</div>

---

## ✨ About

ShopsZoo is a production-ready e-commerce platform that ships a **customer storefront** and a **staff admin dashboard** in one Next.js application — no separate backend, no external file storage, no payment gateway required to run locally.

The storefront supports browsing, cart, wishlist, cash-on-delivery checkout, order tracking, and customer reviews. The dashboard covers everything a store needs to operate: product management, order processing, shipment tracking, coupon campaigns, customer management, analytics, and a full audit trail.

---

## 🖼️ Screenshots

> _Add screenshots or a GIF demo here once the app is running._

---

## 🚀 Tech Stack

| | Technology |
|---|---|
| **Framework** | [Next.js 16](https://nextjs.org) — App Router, React 19, TypeScript 5 |
| **Styling** | [Tailwind CSS 4](https://tailwindcss.com) + [shadcn/ui](https://ui.shadcn.com) + [Lucide](https://lucide.dev) icons |
| **Database** | [MongoDB](https://www.mongodb.com) via [Mongoose 9](https://mongoosejs.com) |
| **Auth** | [Auth.js (next-auth v4)](https://authjs.dev) — credentials provider, JWT sessions |
| **Forms** | [React Hook Form](https://react-hook-form.com) + [Zod](https://zod.dev) |
| **Charts** | [Recharts](https://recharts.org) |
| **Testing** | [Vitest](https://vitest.dev) (unit + integration) · [Playwright](https://playwright.dev) (E2E) |

---

## 🗂️ Features

<details>
<summary><b>🛒 Storefront</b></summary>

- Home page with hero, featured products, best-sellers, new arrivals, and category tiles
- Product catalogue with search, filters (category, brand, price, rating, stock), sorting, and pagination
- Product detail page with image gallery, variants, stock badge, and customer reviews
- Category and brand pages with scoped product listings
- Guest cart (persists across sessions) that merges into the user cart on sign-in
- Cash-on-delivery checkout with coupon support and saved address book
- Order history, real-time status timeline, shipment tracking, and printable invoice
- Wishlist with availability status
- Customer account: profile, password, address book (up to 10), and notifications inbox

</details>

<details>
<summary><b>🏢 Admin Dashboard</b></summary>

- **Products** — create/edit with gallery, variants, scheduled publishing, approval workflow, and version history with restore
- **Orders** — search, filter by status, advance order status, book shipments
- **Shipments** — tracking queue, COD settlement management, courier webhook event log
- **Reviews** — moderation queue (approve / reject / delete)
- **Customers** — search, lifetime stats, block/unblock
- **Coupons** — fixed (৳) or percentage discounts, usage limits, date windows
- **Analytics** — live KPIs (revenue, orders, AOV, new customers) with charts
- **Reports** — sales time-series, revenue by category, courier performance, COD reconciliation
- **Inventory** — movements ledger, manual stock adjustment
- **Moderators** — team management with per-module permission matrix (Super Admin only)
- **Settings** — store name, announcement, shipping rules, ordering pause, social links
- **Activity logs** — append-only audit trail of every staff action
- **Light / dark theme** toggle with no flash on page load

</details>

<details>
<summary><b>🔐 Auth & Roles</b></summary>

- Three roles: **Super Admin**, **Moderator**, **Customer**
- 43 granular permissions across 14 modules assignable to moderators
- Permissions enforced server-side on every request — changes take effect immediately
- Rate limiting on registration and sign-in

</details>

---

## 🏁 Getting Started

### Prerequisites

- **Node.js** ≥ 20
- **MongoDB** — a [MongoDB Atlas](https://www.mongodb.com/atlas) free-tier cluster, or a local instance

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/Shipon-Roy/shopsZoo.git
cd shopsZoo

# 2. Install dependencies
npm install

# 3. Set up environment variables
cp .env.example .env.local
# Edit .env.local and fill in the required values (see below)

# 4. Seed the database
npm run seed:admin    # Creates roles, permissions, and the Super Admin account
npm run seed:catalog  # Creates 8 categories, 6 brands, and 26 sample products

# 5. Start the development server
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)** to see the storefront.  
Sign in at **[http://localhost:3000/login](http://localhost:3000/login)** with the credentials you set in `.env.local`.

---

## ⚙️ Environment Variables

Copy `.env.example` to `.env.local` and fill in the values. Never commit `.env.local`.

| Variable | Required | Description |
|---|---|---|
| `MONGODB_URI` | ✅ | MongoDB connection string (`mongodb://` or `mongodb+srv://`) |
| `NEXTAUTH_SECRET` | ✅ | Random secret for signing sessions — generate with `npx auth secret` |
| `NEXTAUTH_URL` | Production | Your app's public URL |
| `SUPER_ADMIN_EMAIL` | Seed | Email for the Super Admin account |
| `SUPER_ADMIN_PASSWORD` | Seed | Password — min 8 chars, must contain a letter and a number |
| `SUPER_ADMIN_NAME` | Seed | Display name (defaults to `ShopsZoo Admin`) |
| `TEST_MONGODB_URI` | Optional | A test database URI for the integration test suite |
| `COURIER_*` | Optional | Courier provider credentials for the HTTP courier adapter |

See `.env.example` for the full list with descriptions.

---

## 🧰 Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript type checks |
| `npm test` | Run unit and integration tests |
| `npm run test:e2e` | Run the Playwright end-to-end suite |
| `npm run seed:admin` | Seed roles, permissions, and the Super Admin |
| `npm run seed:catalog` | Seed the demo product catalogue |

---

## 🧪 Testing

The project has three layers of tests.

**Unit tests** cover pure functions (pricing, state machines, validators) and run with no external dependencies.

**Integration tests** run the service layer against a real MongoDB. If `TEST_MONGODB_URI` is not set in `.env.local`, they fall back to an in-memory MongoDB instance automatically.

**End-to-end tests** use Playwright against a production build. `npm run test:e2e` builds the app, starts the server, seeds the database, and runs the full order journey — register → browse → checkout → shipment → delivery — with no mocks or stubs.

```bash
npm test          # unit + integration
npm run test:e2e  # full E2E suite (requires a production build)
```

---

## 🤝 Contributing

Contributions are welcome. Please open an issue first to discuss what you'd like to change, then submit a pull request against the `main` branch. All PRs must pass lint, type checks, the test suite, and a production build — the CI workflow checks these automatically.

---

## 📄 License

This project is private. All rights reserved.
