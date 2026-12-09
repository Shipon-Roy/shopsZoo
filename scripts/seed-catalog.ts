/**
 * Seeds the storefront catalogue: categories, brands, products and
 * generated placeholder images (real PNG binaries stored in MongoDB).
 *
 * Idempotent — re-running updates the catalogue in place and never
 * duplicates images or deletes anything you created in the dashboard.
 *
 * Usage:  npm run seed:catalog
 * Requires MONGODB_URI from .env.local.
 */
import { loadLocalEnv } from "./load-env";
import { generatePlaceholderPng, hashString } from "./lib/png";

import { connectDB } from "../src/lib/db/connection";
import { Brand } from "../src/models/Brand";
import { Category } from "../src/models/Category";
import { Product } from "../src/models/Product";
import { ProductImage } from "../src/models/ProductImage";
import { slugify } from "../src/lib/utils/slug";

loadLocalEnv();

const IMAGE_SIZE = 600;

const CATEGORIES = [
  { name: "Fashion", description: "Clothing, footwear and accessories for men and women" },
  { name: "Electronics", description: "Phones, TVs, appliances and gadgets" },
  { name: "Home & Kitchen", description: "Cookware, dining and everyday home essentials" },
  { name: "Beauty & Personal Care", description: "Skincare, haircare and grooming" },
  { name: "Sports & Outdoors", description: "Gear for cricket, fitness and the outdoors" },
  { name: "Books & Stationery", description: "Books, notebooks and study supplies" },
  { name: "Toys & Kids", description: "Toys, games and learning fun" },
  { name: "Grocery", description: "Staples, oils and pantry favourites" },
] as const;

const BRANDS = [
  { name: "Samsung", description: "Consumer electronics and home appliances" },
  { name: "Xiaomi", description: "Smartphones, power accessories and smart devices" },
  { name: "Walton", description: "Bangladeshi electronics and appliances" },
  { name: "Bata", description: "Footwear for the whole family" },
  { name: "Fresh", description: "Everyday grocery staples" },
  { name: "Yellow", description: "Contemporary South Asian fashion" },
] as const;

interface SeedProduct {
  name: string;
  category: string;
  brand?: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  tags: string[];
  isFeatured?: boolean;
  status?: "published" | "draft";
  description: string;
}

const PRODUCTS: SeedProduct[] = [
  // ---- Fashion ----
  {
    name: "Men's Classic Cotton Shirt",
    category: "fashion",
    brand: "yellow",
    price: 1290,
    compareAtPrice: 1790,
    stock: 42,
    tags: ["shirt", "cotton", "men", "casual"],
    isFeatured: true,
    description:
      "A breathable 100% cotton shirt with a relaxed fit that works from the office to a weekend outing. Pre-shrunk fabric holds its shape wash after wash.",
  },
  {
    name: "Women's Embroidered Kurti",
    category: "fashion",
    brand: "yellow",
    price: 1590,
    compareAtPrice: 2100,
    stock: 30,
    tags: ["kurti", "women", "embroidered", "ethnic"],
    isFeatured: true,
    description:
      "Hand-finished embroidery on a soft cotton-blend kurti, cut for everyday comfort. Pair it with jeans or leggings for an easy, put-together look.",
  },
  {
    name: "Casual Canvas Sneakers",
    category: "fashion",
    brand: "bata",
    price: 1850,
    stock: 18,
    tags: ["shoes", "sneakers", "unisex", "canvas"],
    description:
      "Lightweight canvas sneakers with a cushioned insole and flexible rubber sole — built for long days on your feet.",
  },
  {
    name: "Reversible Leather Belt",
    category: "fashion",
    brand: "bata",
    price: 790,
    compareAtPrice: 990,
    stock: 0,
    tags: ["belt", "leather", "accessories", "men"],
    description:
      "Full-grain leather belt with a brushed metal buckle — black on one side, brown on the other, so one belt covers two looks.",
  },

  // ---- Electronics ----
  {
    name: "Samsung Galaxy A55 5G (8/256GB)",
    category: "electronics",
    brand: "samsung",
    price: 54999,
    compareAtPrice: 59999,
    stock: 12,
    tags: ["phone", "5g", "samsung", "smartphone"],
    isFeatured: true,
    description:
      "A 6.6-inch Super AMOLED display, 50MP OIS camera and a 5000mAh battery that comfortably lasts a day. Dual-SIM with 5G on both slots.",
  },
  {
    name: "Xiaomi Redmi Note 13 (8/256GB)",
    category: "electronics",
    brand: "xiaomi",
    price: 28999,
    compareAtPrice: 31999,
    stock: 25,
    tags: ["phone", "xiaomi", "smartphone", "am oled"],
    isFeatured: true,
    description:
      "120Hz AMOLED screen, 108MP main camera and 33W fast charging in a slim glass body. Great value for everyday use.",
  },
  {
    name: 'Samsung 43" Full HD Smart TV',
    category: "electronics",
    brand: "samsung",
    price: 42900,
    compareAtPrice: 47500,
    stock: 6,
    tags: ["tv", "smart-tv", "samsung", "43-inch"],
    description:
      "Crisp Full HD picture with built-in streaming apps, Bluetooth audio and three HDMI inputs for your set-top box and console.",
  },
  {
    name: "Xiaomi 20000mAh Power Bank",
    category: "electronics",
    brand: "xiaomi",
    price: 2490,
    compareAtPrice: 2990,
    stock: 60,
    tags: ["power-bank", "battery", "charging", "accessories"],
    description:
      "High-density 20000mAh battery with 18W two-way fast charging and dual USB output — enough for three phone recharges on the road.",
  },
  {
    name: "Walton 20L Microwave Oven",
    category: "electronics",
    brand: "walton",
    price: 8450,
    stock: 9,
    tags: ["microwave", "kitchen", "appliance", "walton"],
    description:
      "700W microwave with 10 power levels, a defrost programme and a child lock — sized perfectly for small households.",
  },
  {
    name: "Wireless Earbuds Pro",
    category: "electronics",
    brand: "xiaomi",
    price: 3200,
    compareAtPrice: 3900,
    stock: 15,
    tags: ["earbuds", "bluetooth", "audio", "wireless"],
    isFeatured: true,
    description:
      "Hybrid active noise cancellation, 30-hour total battery life with the case, and low-latency mode for video and games.",
  },

  // ---- Home & Kitchen ----
  {
    name: "Non-stick Frying Pan 26cm",
    category: "home-and-kitchen",
    price: 1450,
    compareAtPrice: 1890,
    stock: 34,
    tags: ["pan", "cookware", "non-stick", "kitchen"],
    description:
      "Heavy-gauge aluminium pan with a PFOA-free non-stick coating and a heat-resistant handle — eggs and pancakes slide right out.",
  },
  {
    name: "Stainless Steel Lunch Box",
    category: "home-and-kitchen",
    price: 890,
    stock: 50,
    tags: ["lunch-box", "steel", "office", "kitchen"],
    description:
      "Leak-proof three-layer steel lunch box that keeps rice warm for hours and is fully dishwasher safe.",
  },
  {
    name: "Ceramic Dinner Set (16 pcs)",
    category: "home-and-kitchen",
    price: 4200,
    compareAtPrice: 5200,
    stock: 8,
    tags: ["dinner-set", "ceramic", "dining", "kitchen"],
    description:
      "A sixteen-piece stoneware set for four — dinner plates, side plates and bowls with a chip-resistant glaze.",
  },
  {
    name: "Electric Kettle 1.7L",
    category: "home-and-kitchen",
    brand: "walton",
    price: 1950,
    compareAtPrice: 2300,
    stock: 22,
    tags: ["kettle", "appliance", "tea", "kitchen"],
    description:
      "Boils 1.7 litres in under seven minutes with automatic shut-off, boil-dry protection and a removable filter.",
  },

  // ---- Beauty & Personal Care ----
  {
    name: "Vitamin C Face Serum 30ml",
    category: "beauty-and-personal-care",
    price: 1150,
    compareAtPrice: 1450,
    stock: 40,
    tags: ["serum", "skincare", "vitamin-c", "beauty"],
    isFeatured: true,
    description:
      "10% vitamin C with hyaluronic acid to brighten dull skin and fade dark spots. Fragrance-free and suitable for daily use.",
  },
  {
    name: "Herbal Shampoo 400ml",
    category: "beauty-and-personal-care",
    price: 690,
    stock: 55,
    tags: ["shampoo", "haircare", "herbal", "beauty"],
    description:
      "Sulphate-free herbal shampoo with amla and hibiscus that cleans gently without stripping natural oils.",
  },

  // ---- Sports & Outdoors ----
  {
    name: "Cricket Bat (English Willow)",
    category: "sports-and-outdoors",
    price: 6500,
    compareAtPrice: 7800,
    stock: 5,
    tags: ["cricket", "bat", "willow", "sports"],
    description:
      "Grade-A English willow bat with a large sweet spot, pre-knocked and matched with a full-width handle for clean drives.",
  },
  {
    name: "Yoga Mat 6mm",
    category: "sports-and-outdoors",
    price: 1250,
    compareAtPrice: 1500,
    stock: 28,
    tags: ["yoga", "mat", "fitness", "sports"],
    description:
      "Non-slip 6mm TPE mat with alignment lines and a carry strap — cushioned enough for knees, firm enough for balance poses.",
  },
  {
    name: "Football Size 5",
    category: "sports-and-outdoors",
    price: 1650,
    stock: 19,
    tags: ["football", "soccer", "sports", "outdoor"],
    description:
      "Machine-stitched size 5 football with a butyl bladder that holds pressure for months of weekend matches.",
  },

  // ---- Books & Stationery ----
  {
    name: "JavaScript: The Good Parts",
    category: "books-and-stationery",
    price: 1850,
    stock: 14,
    tags: ["book", "javascript", "programming", "tech"],
    description:
      "The classic pocket guide to the language's best features — a fast read for anyone who writes JavaScript for a living.",
  },
  {
    name: "Stationery Starter Kit",
    category: "books-and-stationery",
    price: 750,
    compareAtPrice: 950,
    stock: 45,
    tags: ["stationery", "notebook", "pen", "school"],
    description:
      "Everything a semester needs in one box: two notebooks, gel pens, highlighters, a ruler, eraser and sharpener.",
  },

  // ---- Toys & Kids ----
  {
    name: "Building Blocks Set (500 pcs)",
    category: "toys-and-kids",
    price: 2350,
    compareAtPrice: 2800,
    stock: 16,
    tags: ["blocks", "kids", "educational", "toys"],
    description:
      "Five hundred colourful blocks compatible with major brands, packed with a idea booklet for young builders.",
  },
  {
    name: "Remote Control Car",
    category: "toys-and-kids",
    price: 1990,
    stock: 0,
    tags: ["rc-car", "kids", "toys", "gift"],
    description:
      "Full-function 2.4GHz RC car with forward, reverse, left and right control and a rechargeable battery pack.",
  },

  // ---- Grocery ----
  {
    name: "Basmati Rice 5kg",
    category: "grocery",
    brand: "fresh",
    price: 890,
    stock: 120,
    tags: ["rice", "basmati", "grocery", "staple"],
    description:
      "Aged aromatic basmati with extra-long grains that stay separate after cooking — ideal for biryani and pulao.",
  },
  {
    name: "Mustard Oil 1L",
    category: "grocery",
    brand: "fresh",
    price: 320,
    compareAtPrice: 380,
    stock: 90,
    tags: ["oil", "mustard", "grocery", "cooking"],
    description:
      "Cold-pressed mustard oil with its classic pungent aroma, bottled in food-grade packaging and sealed for freshness.",
  },

  // ---- Not visible on the storefront (proves status filtering works) ----
  {
    name: "Unreleased Prototype Gadget",
    category: "electronics",
    price: 9999,
    stock: 5,
    tags: ["prototype", "internal"],
    status: "draft",
    description: "Draft product used to verify that unpublished items never reach the storefront.",
  },
];

/** Cohesive gradient palettes, indexed deterministically by slug hash. */
const PALETTES = [
  { from: [99, 102, 241], to: [30, 64, 175], accent: [165, 180, 252] },
  { from: [13, 148, 136], to: [19, 78, 74], accent: [153, 246, 228] },
  { from: [217, 119, 6], to: [124, 45, 18], accent: [253, 230, 138] },
  { from: [225, 29, 72], to: [136, 19, 55], accent: [253, 164, 175] },
  { from: [5, 150, 105], to: [6, 78, 59], accent: [167, 243, 208] },
  { from: [79, 70, 229], to: [55, 48, 163], accent: [199, 210, 254] },
  { from: [3, 105, 161], to: [12, 74, 110], accent: [165, 243, 252] },
  { from: [163, 230, 53], to: [77, 124, 15], accent: [236, 252, 203] },
] as const;

function paletteFor(seed: string, variant: number) {
  const index = (hashString(seed) + variant * 3) % PALETTES.length;
  return PALETTES[index];
}

async function main(): Promise<void> {
  console.log("→ Connecting to MongoDB…");
  await connectDB();

  // ---- Categories ----
  console.log("→ Seeding categories…");
  const categoryIds = new Map<string, string>();
  for (const [index, category] of CATEGORIES.entries()) {
    const slug = slugify(category.name);
    const doc = await Category.findOneAndUpdate(
      { slug },
      {
        $set: {
          name: category.name,
          slug,
          description: category.description,
          isActive: true,
          sortOrder: index,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    categoryIds.set(slug, doc._id.toString());
  }

  // ---- Brands ----
  console.log("→ Seeding brands…");
  const brandIds = new Map<string, string>();
  for (const brand of BRANDS) {
    const slug = slugify(brand.name);
    const doc = await Brand.findOneAndUpdate(
      { slug },
      {
        $set: {
          name: brand.name,
          slug,
          description: brand.description,
          isActive: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    brandIds.set(slug, doc._id.toString());
  }

  // ---- Products ----
  console.log(`→ Seeding ${PRODUCTS.length} products…`);
  let imageCount = 0;

  for (const [index, product] of PRODUCTS.entries()) {
    const slug = slugify(product.name);
    const categoryId = categoryIds.get(product.category);
    if (!categoryId) {
      throw new Error(`Product "${product.name}" references unknown category "${product.category}"`);
    }
    const brandId = product.brand ? brandIds.get(product.brand) : undefined;
    if (product.brand && !brandId) {
      throw new Error(`Product "${product.name}" references unknown brand "${product.brand}"`);
    }

    const doc = await Product.findOneAndUpdate(
      { slug },
      {
        $set: {
          name: product.name,
          slug,
          description: product.description,
          category: categoryId,
          brand: brandId ?? null,
          sku: `SZ-${String(index + 1).padStart(4, "0")}`,
          price: product.price,
          compareAtPrice: product.compareAtPrice ?? null,
          stock: product.stock,
          tags: product.tags,
          status: product.status ?? "published",
          isFeatured: product.isFeatured ?? false,
        },
        $setOnInsert: {
          rating: { average: 0, count: 0 },
          soldCount: 0,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    // Images are only created once — a later re-seed never duplicates them.
    const existingImages = await ProductImage.countDocuments({ product: doc._id });
    if (existingImages > 0) continue;

    const images = [0, 1].map((variant) => {
      const palette = paletteFor(slug, variant);
      const buffer = generatePlaceholderPng({
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
        from: palette.from,
        to: palette.to,
        accent: palette.accent,
        seed: hashString(`${slug}:${variant}`),
      });

      return {
        product: doc._id,
        alt: variant === 0 ? product.name : `${product.name} — alternate view`,
        sortOrder: variant,
        contentType: "image/png",
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
        data: buffer,
        sizeBytes: buffer.length,
      };
    });

    await ProductImage.insertMany(images);
    imageCount += images.length;
  }

  const [categoryCount, brandCount, productCount, publishedCount, storedImages] =
    await Promise.all([
      Category.countDocuments(),
      Brand.countDocuments(),
      Product.countDocuments(),
      Product.countDocuments({ status: "published" }),
      ProductImage.countDocuments(),
    ]);

  console.log("\n✔ Catalogue seed complete");
  console.log(`  categories:   ${categoryCount}`);
  console.log(`  brands:       ${brandCount}`);
  console.log(`  products:     ${productCount} (${publishedCount} published)`);
  console.log(`  images:       ${storedImages} (${imageCount} newly generated)`);
  console.log(`  storefront:   ${process.env.NEXTAUTH_URL ?? "http://localhost:3000"}/products\n`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("\n✖ Catalogue seed failed:", error instanceof Error ? error.message : error, "\n");
    process.exit(1);
  });
