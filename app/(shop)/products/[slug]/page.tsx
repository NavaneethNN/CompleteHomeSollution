import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "@/auth";
import { cacheFetch, CACHE_KEYS, CACHE_TTL } from "@/lib/redis";
import { ProductGallery } from "@/components/shop/product-gallery";
import { AddToCartButton } from "@/components/shop/add-to-cart-button";
import { ProductReviews } from "@/components/shop/product-reviews";
import { Breadcrumbs } from "@/components/shop/breadcrumbs";
import { ProductDetailsClient } from "@/components/shop/product-details-client";
import { RecommendedProducts } from "@/components/shop/recommended-products";
import { WishlistToggleButton } from "@/components/shop/wishlist-toggle-button";
import { MembershipUpsellBanner } from "@/components/shop/membership-upsell-banner";
import { ProductAssurance } from "@/components/shop/product-assurance";
import { Star, Check, PhoneCall, Sparkles } from "lucide-react";
import { STORE_PHONE, STORE_PHONE_DISPLAY } from "@/lib/store-info";

export const dynamic = "force-dynamic";

async function getProduct(slug: string) {
  // Security: validate slug format to prevent injection
  if (!/^[a-z0-9-]+$/.test(slug)) return null;

  return await cacheFetch(
    CACHE_KEYS.product(slug),
    CACHE_TTL.product,
    async () => {
      const product = await db.product.findUnique({
        where: { slug, isActive: true },
        include: {
          category: true,
          variantAttributes: {
            orderBy: { displayOrder: "asc" },
            include: {
              variantValues: {
                orderBy: { value: "asc" },
                select: {
                  id: true,
                  value: true,
                  hexCode: true,
                  images: true,
                  variantAttributeId: true,
                },
              },
            },
          },
          productVariants: {
            where: { isActive: true },
            orderBy: { price: "asc" },
            include: {
              values: {
                include: {
                  variantValue: {
                    include: { variantAttribute: true },
                  },
                },
              },
              images: {
                orderBy: { displayOrder: "asc" },
              },
            },
          },
          reviews: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              rating: true,
              comment: true,
              images: true,
              createdAt: true,
              user: { select: { name: true, image: true } },
            },
          },
          _count: { select: { reviews: true } },
        },
      });

      if (!product) return null;

      return {
        ...product,
        // Group variants by their attribute combinations
        variantMap: product.productVariants.reduce((acc, variant) => {
          const key = [...variant.values]
            .sort((a, b) => a.variantValue.variantAttribute.name.localeCompare(b.variantValue.variantAttribute.name))
            .map((v) => `${v.variantValue.variantAttribute.name}:${v.variantValue.value}`)
            .join("|");
          acc[key] = variant;
          return acc;
        }, {} as Record<string, typeof product.productVariants[0]>),
      };
    }
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);
  
  if (!product) {
    return { title: "Product Not Found" };
  }

  return {
    title: product.name,
    description: product.description.slice(0, 160),
    alternates: { canonical: `/products/${product.slug}` },
    openGraph: {
      images: product.images[0] ? [{ url: product.images[0] }] : undefined,
    },
  };
}

export default async function ProductDetailPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ variant?: string }>;
}>) {
  const { slug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const requestedVariantId = resolvedSearchParams?.variant;

  const [product, session] = await Promise.all([
    getProduct(slug),
    auth(),
  ]);

  if (!product) {
    return notFound();
  }

  const isMember = Boolean(session?.user?.isMember);

  // Match requested variant if query param is provided
  const requestedVariant = requestedVariantId && product.hasVariants
    ? (product.productVariants.find(
        (variant) => variant.id === requestedVariantId || variant.sku === requestedVariantId
      ) ?? null)
    : null;

  // Default to requested variant if valid, else first in-stock variant, else first variant
  const defaultVariant = product.hasVariants
    ? (requestedVariant ?? (product.productVariants.find(variant => variant.stock > 0) ?? product.productVariants[0]))
    : null;
  // The recliner's first uploaded image is a generic room scene. Lead with the
  // actual product photo until the catalog has dedicated images per variant.
  const productImages = product.slug === "recliner-sofa" && product.images.length > 1
    ? [product.images[1], product.images[0], ...product.images.slice(2)]
    : product.images;

  const avgRating =
    product.reviews.length > 0
      ? product.reviews.reduce((sum, r) => sum + r.rating, 0) / product.reviews.length
      : null;

  // Calculate potential member savings
  const potentialSavings = product.memberPrice && product.memberPrice < product.basePrice
    ? product.basePrice - product.memberPrice
    : 0;

  const wishlistProduct = {
    id: product.id,
    name: product.name,
    slug: product.slug,
    sku: product.sku,
    price: product.basePrice ?? 0,
    comparePrice: product.comparePrice ?? null,
    memberPrice: product.memberPrice ?? null,
    images: productImages,
    stock: product.stock ?? 0,
    description: product.description ?? "",
    material: product.material ?? null,
    category: { name: product.category.name, slug: product.category.slug },
  };

  return (
    <main className="min-h-screen bg-white">
      {/* Breadcrumbs */}
      <div className="container mx-auto px-4 py-2.5 md:px-6 md:py-4 xl:px-8">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Products", href: "/products" },
            { label: product.category.name, href: `/categories/${product.category.slug}` },
            { label: product.name },
          ]}
        />
      </div>

      <div className="container mx-auto space-y-10 sm:space-y-14 px-4 pb-16 md:px-6 md:pb-24 xl:px-8">
        {/* ── Product Detail ── */}
        {product.hasVariants ? (
          <ProductDetailsClient
            product={{
              id: product.id,
              name: product.name,
              sku: product.sku,
              slug: product.slug,
              basePrice: product.basePrice,
              comparePrice: product.comparePrice,
              memberPrice: product.memberPrice,
              stock: product.stock,
              images: productImages,
              description: product.description,
              bulletTitle: product.bulletTitle,
              bulletPoints: product.bulletPoints,
              material: product.material,
              weight: product.weight,
              length: product.length,
              width: product.width,
              height: product.height,
              category: { name: product.category.name, slug: product.category.slug },
              isPreOrder: product.isPreOrder ?? false,
              memberFreeDelivery: product.memberFreeDelivery ?? false,
              memberDeliveryCharge: product.memberDeliveryCharge ?? null,
              nonMemberDeliveryCharge: product.nonMemberDeliveryCharge ?? null,
              reviewCount: product._count.reviews,
              avgRating,
            }}
            attributes={product.variantAttributes}
            variants={product.productVariants}
            variantMap={product.variantMap}
            defaultVariant={defaultVariant}
            isMember={isMember}
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1.12fr)_minmax(390px,0.88fr)] lg:items-start lg:gap-12 xl:gap-16">
            <div className="min-w-0 lg:sticky lg:top-24">
              <ProductGallery images={productImages} productName={product.name} />
            </div>
            <div className="space-y-4 sm:space-y-5">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-primary">{product.category.name}</p>
                  <h1 className="mt-1 text-xl font-bold tracking-tight text-foreground sm:text-2xl md:text-3xl lg:text-4xl leading-snug">{product.name}</h1>
                  {product.material && <p className="text-xs text-muted-foreground mt-1">Material: {product.material}</p>}
                </div>
                <WishlistToggleButton product={wishlistProduct} className="h-10 w-10 sm:h-11 sm:w-11 shrink-0" />
              </div>

              {/* Rating summary */}
              {avgRating !== null && (
                <div className="flex items-center gap-1.5 text-xs sm:text-sm">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${i < Math.round(avgRating) ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`}
                    />
                  ))}
                  <span className="text-xs text-muted-foreground ml-1">
                    {avgRating.toFixed(1)} ({product._count.reviews} {product._count.reviews === 1 ? "review" : "reviews"})
                  </span>
                </div>
              )}

              {/* Price (hidden for pre-order custom products) */}
              {!product.isPreOrder && (
                <>
                  <div className="border-y border-border/70 py-3 sm:py-4">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">${product.basePrice.toLocaleString()}</span>
                      {product.comparePrice && product.comparePrice > product.basePrice && (
                        <>
                          <span className="text-sm sm:text-base text-muted-foreground line-through">${product.comparePrice.toLocaleString()}</span>
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                            Save {Math.round(((product.comparePrice - product.basePrice) / product.comparePrice) * 100)}%
                          </span>
                        </>
                      )}
                    </div>
                    {product.memberPrice && (
                      <p className="mt-1.5 text-xs sm:text-sm text-primary font-medium">
                        Member price: ${product.memberPrice.toLocaleString()}
                        <span className="text-xs text-muted-foreground font-normal ml-1">(Save ${(product.basePrice - product.memberPrice).toLocaleString()})</span>
                      </p>
                    )}
                    {product.memberFreeDelivery && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-200">
                        <Sparkles className="h-3 w-3 text-emerald-600" />
                        Free Delivery for Members
                      </div>
                    )}
                    {!product.memberFreeDelivery &&
                      typeof product.memberDeliveryCharge === "number" &&
                      product.memberDeliveryCharge >= 0 && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary border border-primary/20">
                          <Sparkles className="h-3 w-3 text-primary" />
                          ${product.memberDeliveryCharge.toFixed(2)} Delivery for Members
                        </div>
                      )}
                    {!isMember &&
                      typeof product.nonMemberDeliveryCharge === "number" &&
                      product.nonMemberDeliveryCharge >= 0 && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary border border-primary/20">
                          <Sparkles className="h-3 w-3 text-primary" />
                          {product.nonMemberDeliveryCharge === 0
                            ? "Free Delivery"
                            : `$${product.nonMemberDeliveryCharge.toFixed(2)} Delivery`}
                        </div>
                      )}
                  </div>

                  {/* Membership Upsell for Non-Members */}
                  {!isMember && potentialSavings > 0 && (
                    <MembershipUpsellBanner savings={potentialSavings} />
                  )}
                </>
              )}

              {/* SKU / Stock */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm pt-1">
                {product.isPreOrder ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full text-xs">
                    <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                    Pre-Order Only • Custom Made to Order
                  </span>
                ) : (
                  <span className={product.stock > 0 ? "font-medium text-emerald-800" : "font-medium text-destructive"}>
                    {product.stock > 0 ? `● In Stock (${product.stock} available)` : "● Out of Stock"}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">SKU: {product.sku}</span>
              </div>

              {/* Add to Cart or Call & Customize / Call to Order */}
              {product.isPreOrder ? (
                <div className="space-y-2">
                  <a
                    href={`tel:${STORE_PHONE}`}
                    className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl px-5 py-3.5 text-sm font-bold bg-primary text-white hover:bg-primary/90 shadow-md transition-all duration-200 hover:scale-[1.01]"
                  >
                    <PhoneCall className="h-4 w-4" />
                    Call & Customize
                  </a>
                  <p className="text-center text-[11px] sm:text-xs text-muted-foreground">
                    This product is built to order. Call us directly ({STORE_PHONE_DISPLAY}) to discuss custom sizes, materials, and delivery.
                  </p>
                </div>
              ) : (product.stock ?? 0) <= 0 ? (
                <div className="space-y-2">
                  <a
                    href={`tel:${STORE_PHONE}`}
                    className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl px-5 py-3.5 text-sm font-bold bg-primary text-white hover:bg-primary/90 shadow-md transition-all duration-200 hover:scale-[1.01]"
                  >
                    <PhoneCall className="h-4 w-4" />
                    Call to Order
                  </a>
                  <p className="text-center text-[11px] sm:text-xs text-muted-foreground">
                    This item is currently out of stock. Call us directly ({STORE_PHONE_DISPLAY}) to check incoming stock, reserve, or place an order over the phone.
                  </p>
                </div>
              ) : (
                <>
                  <div>
                    <AddToCartButton
                      product={{
                        id: product.id,
                        name: product.name,
                        slug: product.slug,
                        price: product.basePrice ?? 0,
                        memberPrice: product.memberPrice ?? null,
                        images: productImages,
                        stock: product.stock ?? 0,
                        description: product.description ?? "",
                      }}
                      disabled={!product.stock || product.stock <= 0}
                      hasVariants={false}
                    />
                  </div>
                  <p className="text-center text-[11px] sm:text-xs text-muted-foreground">Shipping options are calculated from your address at checkout.</p>
                </>
              )}

              {/* Description */}
              {product.description.trim() && (
                <div className="border-t border-border/70 pt-4 space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Description</h2>
                  <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">{product.description}</p>
                </div>
              )}

              {/* Bullet Points / Highlights */}
              {product.bulletPoints && product.bulletPoints.length > 0 && (
                <div className="rounded-xl border border-border/70 bg-slate-50/70 p-3.5 space-y-2">
                  <h3 className="text-xs sm:text-sm font-semibold text-foreground tracking-tight flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {product.bulletTitle?.trim() || "Key Features"}
                  </h3>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-muted-foreground">
                    {product.bulletPoints.map((point, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Specifications */}
              {(product.productLength || (product.length && product.width && product.height)) && (
                <div className="pt-4 border-t border-border/70">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Specifications</h2>
                  <div className="grid grid-cols-1 gap-y-2 text-xs sm:text-sm">
                    {product.productLength && product.productWidth && product.productHeight ? (
                      <div className="flex justify-between py-1">
                        <span className="text-muted-foreground">Product Dimensions (L × W × H)</span>
                        <span className="font-medium text-foreground">{product.productLength} × {product.productWidth} × {product.productHeight} cm</span>
                      </div>
                    ) : product.length && product.width && product.height ? (
                      <div className="flex justify-between py-1">
                        <span className="text-muted-foreground">Product Dimensions (L × W × H)</span>
                        <span className="font-medium text-foreground">{product.length} × {product.width} × {product.height} cm</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              <div className="pt-2">
                <ProductAssurance />
              </div>
            </div>
          </div>
        )}

        {/* ── Reviews Section ── */}
        <ProductReviews
          productId={product.id}
          reviews={product.reviews}
          reviewCount={product._count.reviews}
        />

        {/* ── Recommended Products ── */}
        <RecommendedProducts
          categoryId={product.categoryId}
          currentProductId={product.id}
        />
      </div>
    </main>
  );
}
