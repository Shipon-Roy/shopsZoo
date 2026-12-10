import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ProductForm } from "@/components/dashboard/product-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { loadProductFormOptions } from "@/services/product-admin.service";

export const metadata = { title: "New product" };

export default function NewProductPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <NewProductForm />
    </Suspense>
  );
}

async function NewProductForm() {
  const access = await checkModuleAccess("products", "create");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="products" action="create" />;
  }

  // Creating is not publishing: the status select only appears with `publish`.
  const canPublish = hasPermission(
    access.actor.role,
    access.actor.permissions,
    "products",
    "publish",
  );

  const options = await loadProductFormOptions();

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <BackLink />
        <h1 className="mt-2 text-2xl font-bold tracking-tight">New product</h1>
        <p className="text-sm text-muted-foreground">
          Products start as drafts until they are published.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Product details</CardTitle>
          <CardDescription>
            Name, pricing, stock and how the product is categorised.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProductForm
            mode="create"
            categories={options.categories}
            brands={options.brands}
            canPublish={canPublish}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/dashboard/products"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" data-slot="icon" />
      All products
    </Link>
  );
}
