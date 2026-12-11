import { Types, type QueryFilter } from "mongoose";

import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { BadRequestError, NotFoundError } from "@/lib/errors/api-error";
import type { AuthContext } from "@/lib/auth/guards";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { Order } from "@/models/Order";
import { Role } from "@/models/Role";
import { User, type UserSchemaType } from "@/models/User";
import { WishlistItem } from "@/models/WishlistItem";
import type {
  ListCustomersQuery,
  SetCustomerBlockInput,
  UpdateCustomerInput,
} from "@/lib/validations/customer.schema";

import { recordActivity } from "./activity-log.service";

/**
 * Customer account management (Phase 8).
 *
 * Every read is scoped to the `customer` role — this module never lists
 * staff accounts (moderators have their own API). Permissions are
 * checked by the route (`customers:view` to read, `customers:update` to
 * edit the profile, `customers:block` to block/unblock); this module
 * owns the rules: role scoping, the no-op block guard and the audit
 * rows.
 *
 * Blocking is effective immediately: the auth guards re-read
 * `isBlocked` from the database on every request, so a blocked account
 * loses storefront and dashboard access at once (the JWT itself is
 * irrelevant once the guard says no).
 */

export interface CustomerSummary {
  id: string;
  name: string;
  email: string;
  phone?: string;
  isBlocked: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
}

export interface CustomerStats {
  /** Every order placed, including cancelled ones. */
  orderCount: number;
  /** Sum of order totals excluding cancelled orders (cancelled = no revenue). */
  totalSpend: number;
  wishlistCount: number;
  lastOrderAt?: Date;
}

export interface CustomerRecentOrder {
  id: string;
  orderNumber: string;
  status: string;
  total: number;
  placedAt: Date;
}

export interface CustomerDetailView extends CustomerSummary {
  stats: CustomerStats;
  recentOrders: CustomerRecentOrder[];
}

export interface CustomerListResult {
  items: CustomerSummary[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toSummary(user: UserSchemaType): CustomerSummary {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    ...(user.phone ? { phone: user.phone } : {}),
    isBlocked: user.isBlocked,
    ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt } : {}),
    createdAt: user.createdAt,
  };
}

/** Resolves the `customer` role id. @throws NotFoundError when missing. */
async function customerRoleId(): Promise<Types.ObjectId> {
  const role = await Role.findOne({ key: USER_ROLES.CUSTOMER })
    .select("_id")
    .lean();
  if (!role) throw new NotFoundError("Customer role");
  return role._id;
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/**
 * Paginated customer list with `q` (name / email / phone) and
 * `status` filters, newest registered first. Staff accounts are never
 * included.
 */
export async function listCustomers(
  query: ListCustomersQuery,
): Promise<CustomerListResult> {
  await connectDB();

  const roleId = await customerRoleId();
  const filter: QueryFilter<UserSchemaType> = { role: roleId };

  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    filter.$or = [
      { name: pattern },
      { email: pattern },
      { phone: pattern },
    ];
  }

  if (query.status === "active") filter.isBlocked = false;
  if (query.status === "blocked") filter.isBlocked = true;

  const [docs, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    items: docs.map((doc) => toSummary(doc as unknown as UserSchemaType)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * One customer with lifetime stats and their latest orders.
 *
 * @throws NotFoundError for an unknown id **or** for a staff account —
 *         this endpoint only ever describes customers, so probing with
 *         a moderator id answers 404 rather than leaking staff data.
 */
export async function getCustomerDetail(
  customerId: string,
): Promise<CustomerDetailView> {
  await connectDB();

  const roleId = await customerRoleId();

  const user = await User.findOne({ _id: customerId, role: roleId }).lean();
  if (!user) throw new NotFoundError("Customer");

  const objectId = new Types.ObjectId(customerId);
  const [orderCount, spendAgg, lastOrder, wishlistCount, recentOrders] =
    await Promise.all([
      Order.countDocuments({ user: objectId }),
      Order.aggregate<{ total: number }>([
        { $match: { user: objectId, status: { $ne: "cancelled" } } },
        { $group: { _id: null, total: { $sum: "$total" } } },
      ]),
      Order.findOne({ user: objectId })
        .sort({ placedAt: -1 })
        .select("placedAt")
        .lean(),
      WishlistItem.countDocuments({ user: objectId }),
      Order.find({ user: objectId })
        .sort({ placedAt: -1, _id: -1 })
        .limit(5)
        .select("orderNumber status total placedAt")
        .lean(),
    ]);

  return {
    ...toSummary(user as unknown as UserSchemaType),
    stats: {
      orderCount,
      totalSpend: spendAgg[0]?.total ?? 0,
      wishlistCount,
      ...(lastOrder ? { lastOrderAt: lastOrder.placedAt } : {}),
    },
    recentOrders: recentOrders.map((order) => ({
      id: order._id.toString(),
      orderNumber: order.orderNumber,
      status: order.status,
      total: order.total,
      placedAt: order.placedAt,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */

/**
 * Updates a customer's profile (name / phone).
 *
 * @throws NotFoundError for an unknown id or a staff target.
 */
export async function updateCustomer(
  customerId: string,
  input: UpdateCustomerInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<CustomerSummary> {
  await connectDB();

  const roleId = await customerRoleId();
  const user = await User.findOne({ _id: customerId, role: roleId });
  if (!user) throw new NotFoundError("Customer");

  if (input.name !== undefined) user.name = input.name;
  // `""` means "clear" — an undefined value would mean "leave alone", so
  // the two states stay distinguishable. Saving a document path set to
  // `undefined` issues a `$unset` (mongoose document delta builder).
  if (input.phone !== undefined) {
    user.phone = input.phone === "" ? undefined : input.phone;
  }
  await user.save();

  const changedFields = Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "customers",
    targetId: user._id.toString(),
    targetModel: "User",
    description: `Updated customer ${user.email}`,
    metadata: { fields: changedFields },
    ...meta,
  });

  return toSummary(user);
}

/**
 * Blocks or unblocks a customer account.
 *
 * @throws NotFoundError for an unknown id or a staff target.
 * @throws BadRequestError on a no-op (already in the requested state).
 */
export async function setCustomerBlocked(
  customerId: string,
  input: SetCustomerBlockInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<CustomerSummary> {
  await connectDB();

  const roleId = await customerRoleId();
  const user = await User.findOne({ _id: customerId, role: roleId });
  if (!user) throw new NotFoundError("Customer");

  if (user.isBlocked === input.isBlocked) {
    throw new BadRequestError(
      input.isBlocked
        ? "This customer is already blocked"
        : "This customer is already active",
    );
  }

  user.isBlocked = input.isBlocked;
  await user.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: input.isBlocked ? "blocked" : "unblocked",
    module: "customers",
    targetId: user._id.toString(),
    targetModel: "User",
    description: `${input.isBlocked ? "Blocked" : "Unblocked"} customer ${user.email}`,
    ...(input.reason ? { metadata: { reason: input.reason } } : {}),
    ...meta,
  });

  return toSummary(user);
}
