"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Plus,
  Trash2,
  X,
  Check,
  ChevronDown,
  Package,
  DollarSign,
  Palette,
  Layers,
  Ruler,
  List,
  FileText,
  Save,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ImageUploader } from "@/components/admin/image-uploader";
import type { Category } from "@prisma/client";

interface VariantAttribute {
  id: string;
  name: string;
  displayOrder: number;
  values: { id: string; value: string; hexCode?: string; images?: string[] }[];
}

interface EditableExtraPackageBox {
  weight: number | string;
  length: number | string;
  width: number | string;
  height: number | string;
}

interface ProductVariant {
  id: string;
  sku: string;
  price: number | string;
  comparePrice?: number | string;
  memberPrice?: number | string;
  stock: number | string;
  isActive: boolean;
  valueIds: string[];
  images: string[];
  description?: string;
  bulletTitle?: string;
  bulletPoints?: string[];
  productLength?: number | string;
  productWidth?: number | string;
  productHeight?: number | string;
  weight?: number | string;
  length?: number | string;
  width?: number | string;
  height?: number | string;
  extraPackages?: EditableExtraPackageBox[];
  requiresPackaging?: boolean;
}

function parseExtraPackagesForSubmit(
  extraBoxes: EditableExtraPackageBox[] | undefined,
  primary: {
    weight?: number | string;
    length?: number | string;
    width?: number | string;
    height?: number | string;
  },
  contextLabel: string
): { error: string } | { extraPackages: { weight: number; length: number; width: number; height: number }[] } {
  const boxes = extraBoxes ?? [];
  if (boxes.length === 0) {
    return { extraPackages: [] };
  }
  for (const [fieldLabel, raw] of [
    ["Box 1 weight", primary.weight],
    ["Box 1 length", primary.length],
    ["Box 1 width", primary.width],
    ["Box 1 height", primary.height],
  ] as const) {
    const num = parseFloat(String(raw ?? ""));
    if (raw === undefined || raw === "" || isNaN(num) || num <= 0) {
      return {
        error: `${fieldLabel} ${contextLabel} must be greater than 0 when extra packaging boxes are added`,
      };
    }
  }
  const parsed: { weight: number; length: number; width: number; height: number }[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const boxNum = i + 2;
    const w = parseFloat(String(box.weight ?? ""));
    const l = parseFloat(String(box.length ?? ""));
    const wi = parseFloat(String(box.width ?? ""));
    const h = parseFloat(String(box.height ?? ""));
    if ([w, l, wi, h].some((n) => isNaN(n) || n <= 0)) {
      return {
        error: `Box ${boxNum} ${contextLabel} must have weight, length, width, and height greater than 0`,
      };
    }
    parsed.push({ weight: w, length: l, width: wi, height: h });
  }
  return { extraPackages: parsed };
}

function CourierExtraPackagesSection({
  extraPackages,
  onChange,
  compact = false,
}: {
  extraPackages: EditableExtraPackageBox[];
  onChange: (next: EditableExtraPackageBox[]) => void;
  compact?: boolean;
}) {
  const updateBoxField = (idx: number, field: keyof EditableExtraPackageBox, value: string) => {
    const next = extraPackages.map((box, i) => (i === idx ? { ...box, [field]: value } : box));
    onChange(next);
  };

  return (
    <div className="space-y-3 pt-2">
      {extraPackages.map((box, idx) => (
        <div
          key={idx}
          className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">
              Box {idx + 2} (Booked Separately)
            </span>
            <button
              type="button"
              onClick={() => onChange(extraPackages.filter((_, i) => i !== idx))}
              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </button>
          </div>
          <div className={cn("grid grid-cols-2 sm:grid-cols-4", compact ? "gap-3" : "gap-4")}>
            <div className={compact ? "space-y-1.5" : "space-y-2"}>
              <Label className={compact ? "text-xs text-slate-500" : ""}>Courier Weight (kg)</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={box.weight}
                onChange={(e) => updateBoxField(idx, "weight", e.target.value)}
                className={compact ? "h-8 text-xs bg-white" : "bg-white"}
                placeholder="kg"
              />
            </div>
            <div className={compact ? "space-y-1.5" : "space-y-2"}>
              <Label className={compact ? "text-xs text-slate-500" : ""}>Parcel Length (cm)</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={box.length}
                onChange={(e) => updateBoxField(idx, "length", e.target.value)}
                className={compact ? "h-8 text-xs bg-white" : "bg-white"}
                placeholder="cm"
              />
            </div>
            <div className={compact ? "space-y-1.5" : "space-y-2"}>
              <Label className={compact ? "text-xs text-slate-500" : ""}>Parcel Width (cm)</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={box.width}
                onChange={(e) => updateBoxField(idx, "width", e.target.value)}
                className={compact ? "h-8 text-xs bg-white" : "bg-white"}
                placeholder="cm"
              />
            </div>
            <div className={compact ? "space-y-1.5" : "space-y-2"}>
              <Label className={compact ? "text-xs text-slate-500" : ""}>Parcel Height (cm)</Label>
              <Input
                type="number"
                min="0"
                step="any"
                value={box.height}
                onChange={(e) => updateBoxField(idx, "height", e.target.value)}
                className={compact ? "h-8 text-xs bg-white" : "bg-white"}
                placeholder="cm"
              />
            </div>
          </div>
        </div>
      ))}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([...extraPackages, { weight: "", length: "", width: "", height: "" }])
          }
          className={compact ? "h-8 text-xs" : ""}
        >
          <Plus className="h-3.5 w-3.5 mr-1.5" />
          Add Another Packaging
        </Button>
        {extraPackages.length > 0 && (
          <span className="text-[11px] text-slate-500">
            {extraPackages.length + 1} separate courier boxes per unit
          </span>
        )}
      </div>
    </div>
  );
}

function VariantCard({
  variant,
  label,
  onUpdate,
  primaryImages,
  primaryLabel,
}: {
  variant: ProductVariant;
  label: string;
  onUpdate: (updates: Partial<ProductVariant>) => void;
  primaryImages?: string[];   // images inherited from the primary attribute value
  primaryLabel?: string;      // e.g. "Black" — shown in the inherited badge
}) {
  const [expanded, setExpanded] = useState(false);
  const [variantNewBullet, setVariantNewBullet] = useState("");
  const hasCustomImages = !!(variant.images && variant.images.length > 0);
  const hasCustomDetails = !!(
    variant.description?.trim() ||
    (variant.bulletPoints && variant.bulletPoints.length > 0) ||
    variant.bulletTitle?.trim()
  );
  const effectiveImages = hasCustomImages
    ? variant.images
    : (primaryImages && primaryImages.length > 0 ? primaryImages : []);
  const hasImages = effectiveImages.length > 0;

  return (
    <div className="rounded-lg border border-slate-200 overflow-hidden">
      {/* Header row — always visible */}
      <div
        className="flex items-center gap-3 px-4 py-3 bg-slate-50 cursor-pointer select-none hover:bg-slate-100 transition-colors"
        onClick={() => setExpanded((v) => !v)}
      >
        {/* Thumbnail */}
        <div className="h-10 w-10 shrink-0 rounded-md overflow-hidden border border-slate-200 bg-white flex items-center justify-center">
          {hasImages ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={effectiveImages[0]} alt="" className="h-full w-full object-cover" />
          ) : (
            <Package className="h-5 w-5 text-slate-300" />
          )}
        </div>

        <span className="flex-1 text-sm font-medium text-slate-700">{label}</span>

        {/* Quick stats */}
        {hasCustomDetails && (
          <span className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200/60 rounded px-1.5 py-0.5 hidden sm:inline">
            Custom info
          </span>
        )}
        <span className="text-xs text-slate-400 hidden sm:inline">
          {hasCustomImages
            ? <span className="text-emerald-700 font-medium">{variant.images.length} custom img</span>
            : primaryImages && primaryImages.length > 0
              ? <span className="text-primary/70">↑ {primaryLabel} ({primaryImages.length} img)</span>
              : "No images"}
        </span>
        <span className="text-xs text-slate-400 hidden sm:inline">Stock: {variant.stock}</span>
        {variant.productLength && variant.productWidth && variant.productHeight ? (
          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded flex items-center gap-1 hidden md:inline-flex">
            <Ruler className="h-3 w-3" />
            {variant.productLength}×{variant.productWidth}×{variant.productHeight} cm
          </span>
        ) : (
          <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 rounded hidden md:inline-flex">
            No product dims
          </span>
        )}
        <Switch
          checked={variant.isActive}
          onCheckedChange={(checked: boolean) => {
            onUpdate({ isActive: checked });
          }}
          onClick={(e) => e.stopPropagation()}
        />
        <ChevronDown
          className={cn("h-4 w-4 text-slate-400 transition-transform shrink-0", expanded && "rotate-180")}
        />
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div className="p-4 space-y-4 border-t border-slate-200">
          {/* SKU + Price + Stock row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">SKU</Label>
              <Input
                value={variant.sku}
                onChange={(e) => onUpdate({ sku: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={variant.price ?? ""}
                onChange={(e) => onUpdate({ price: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Stock</Label>
              <Input
                type="number"
                min="0"
                placeholder="0"
                value={variant.stock ?? ""}
                onChange={(e) => onUpdate({ stock: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Compare Price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={variant.comparePrice ?? ""}
                onChange={(e) => onUpdate({ comparePrice: e.target.value })}
                className="h-8 text-xs"
                placeholder="Optional"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Member Price ($)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={variant.memberPrice ?? ""}
                onChange={(e) => onUpdate({ memberPrice: e.target.value })}
                className="h-8 text-xs"
                placeholder="Optional"
              />
            </div>
          </div>

          {/* Variant Images */}
          <div className="space-y-2">
            {hasCustomImages ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium text-slate-600">
                    Variant Images {primaryLabel && <span className="text-emerald-600 font-normal">(overriding {primaryLabel})</span>}
                  </Label>
                  {primaryImages && primaryImages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onUpdate({ images: [] })}
                      className="text-xs text-primary hover:underline font-medium"
                    >
                      Revert to {primaryLabel} images
                    </button>
                  )}
                </div>
                <ImageUploader
                  images={variant.images ?? []}
                  onChange={(imgs) => onUpdate({ images: imgs })}
                  maxImages={5}
                  folder="products/variants"
                  compact
                />
              </div>
            ) : primaryImages && primaryImages.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium text-slate-600">
                    Variant Images <span className="text-slate-400 font-normal">— inherited from {primaryLabel}</span>
                  </Label>
                  <button
                    type="button"
                    onClick={() => onUpdate({ images: [...primaryImages] })}
                    className="text-xs text-primary hover:underline font-medium"
                  >
                    + Customize for this variant
                  </button>
                </div>
                <div className="flex items-center gap-3 p-2.5 rounded-lg border border-primary/20 bg-primary/5">
                  <div className="flex gap-2 overflow-x-auto py-0.5">
                    {primaryImages.map((img, i) => (
                      <div key={i} className="h-11 w-11 rounded-md border border-slate-200 overflow-hidden bg-white shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={img} alt="" className="h-full w-full object-cover" />
                      </div>
                    ))}
                  </div>
                  <span className="text-xs text-primary ml-auto pr-1 whitespace-nowrap hidden sm:inline">
                    Shared with {primaryLabel}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-slate-600">Variant Images</Label>
                <ImageUploader
                  images={variant.images ?? []}
                  onChange={(imgs) => onUpdate({ images: imgs })}
                  maxImages={5}
                  folder="products/variants"
                  compact
                />
              </div>
            )}
          </div>

          {/* Product Dimensions (Customer Visible) */}
          <div className="space-y-2 p-3 rounded-lg border border-emerald-200/80 bg-emerald-50/40">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                <Ruler className="h-3.5 w-3.5 text-emerald-600" />
                Product Dimensions (Customer Visible)
              </Label>
              <Badge variant="outline" className="text-emerald-700 bg-white border-emerald-300 text-[10px]">
                Shown on Product Page
              </Badge>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Actual assembled product size displayed to customers on the product page.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-500">Product Length (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.productLength ?? ""}
                  onChange={(e) => onUpdate({ productLength: e.target.value })}
                  className="h-8 text-xs bg-white" placeholder="cm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-500">Product Width (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.productWidth ?? ""}
                  onChange={(e) => onUpdate({ productWidth: e.target.value })}
                  className="h-8 text-xs bg-white" placeholder="cm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-500">Product Height (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.productHeight ?? ""}
                  onChange={(e) => onUpdate({ productHeight: e.target.value })}
                  className="h-8 text-xs bg-white" placeholder="cm"
                />
              </div>
            </div>
          </div>

          {/* Courier Parcel Dimensions & Weight */}
          <div className="space-y-2 p-3 rounded-lg border border-slate-200 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Package className="h-3.5 w-3.5 text-slate-500" />
                Courier Parcel Dimensions &amp; Weight (Shipping Calculation)
              </Label>
              <Badge variant="outline" className="text-slate-600 bg-white border-slate-300 text-[10px]">
                Shipping Only (Hidden from Customer)
              </Badge>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Packed parcel/carton box dimensions and weight used strictly for courier quotes, packaging, and labels.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-400">Courier Weight (kg)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.weight ?? ""}
                  onChange={(e) => onUpdate({ weight: e.target.value })}
                  className="h-8 text-xs" placeholder="kg"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-400">Parcel Length (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.length ?? ""}
                  onChange={(e) => onUpdate({ length: e.target.value })}
                  className="h-8 text-xs" placeholder="cm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-400">Parcel Width (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.width ?? ""}
                  onChange={(e) => onUpdate({ width: e.target.value })}
                  className="h-8 text-xs" placeholder="cm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-400">Parcel Height (cm)</Label>
                <Input
                  type="number" min="0" step="any"
                  value={variant.height ?? ""}
                  onChange={(e) => onUpdate({ height: e.target.value })}
                  className="h-8 text-xs" placeholder="cm"
                />
              </div>
            </div>

            <CourierExtraPackagesSection
              extraPackages={variant.extraPackages ?? []}
              onChange={(extraPackages) => onUpdate({ extraPackages })}
              compact
            />
          </div>

          {/* Variant-specific Description & Highlights (Optional) */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-slate-500" />
                Variant Description &amp; Highlights (Optional)
              </Label>
              <span className="text-[11px] text-slate-400">
                {hasCustomDetails ? (
                  <button
                    type="button"
                    onClick={() => onUpdate({ description: undefined, bulletTitle: undefined, bulletPoints: [] })}
                    className="text-primary hover:underline font-medium"
                  >
                    Reset to product defaults
                  </button>
                ) : (
                  "Inherits product description & highlights if empty"
                )}
              </span>
            </div>

            {/* Variant Description */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 font-normal">Variant Description</Label>
              <Textarea
                rows={3}
                placeholder="Leave blank to use the common product description..."
                value={variant.description ?? ""}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onUpdate({ description: e.target.value })}
                className="text-xs"
              />
            </div>

            {/* Variant Bullet Title */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 font-normal">Variant Bullet Title</Label>
              <Input
                placeholder="Leave blank to use common title (e.g., Special Features)..."
                value={variant.bulletTitle ?? ""}
                onChange={(e) => onUpdate({ bulletTitle: e.target.value })}
                className="h-8 text-xs"
              />
            </div>

            {/* Variant Bullet Points */}
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 font-normal">Variant Bullet Points</Label>
              {variant.bulletPoints && variant.bulletPoints.length > 0 && (
                <div className="space-y-1.5 mb-2">
                  {variant.bulletPoints.map((pt, pIdx) => (
                    <div key={pIdx} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded px-2.5 py-1 text-xs">
                      <span className="text-primary font-bold">•</span>
                      <span className="flex-1 text-slate-700">{pt}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = (variant.bulletPoints || []).filter((_, i) => i !== pIdx);
                          onUpdate({ bulletPoints: updated });
                        }}
                        className="text-slate-400 hover:text-red-500"
                        title="Remove point"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Input
                  placeholder="Add a variant bullet point..."
                  value={variantNewBullet}
                  onChange={(e) => setVariantNewBullet(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (variantNewBullet.trim()) {
                        const current = variant.bulletPoints || [];
                        onUpdate({ bulletPoints: [...current, variantNewBullet.trim()] });
                        setVariantNewBullet("");
                      }
                    }
                  }}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (variantNewBullet.trim()) {
                      const current = variant.bulletPoints || [];
                      onUpdate({ bulletPoints: [...current, variantNewBullet.trim()] });
                      setVariantNewBullet("");
                    }
                  }}
                  className="h-8 text-xs px-2.5 shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function NewProductPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const productId = searchParams.get("id");
  const isEditMode = !!productId;
  
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [activeTab, setActiveTab] = useState<"basic" | "variants" | "shipping">("basic");

  // Basic product info
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [bulletTitle, setBulletTitle] = useState("");
  const [bulletPoints, setBulletPoints] = useState<string[]>([]);
  const [newBulletPoint, setNewBulletPoint] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sku, setSku] = useState("");
  const [skuManuallyEdited, setSkuManuallyEdited] = useState(false);
  const [basePrice, setBasePrice] = useState("");
  const [comparePrice, setComparePrice] = useState("");
  const [memberPrice, setMemberPrice] = useState("");
  const [stock, setStock] = useState("");
  const [material, setMaterial] = useState("");
  const [roomType, setRoomType] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [isPreOrder, setIsPreOrder] = useState(false);
  const [isLargeItem, setIsLargeItem] = useState(false);
  const [memberFreeDelivery, setMemberFreeDelivery] = useState(false);
  const [memberFixedDeliveryEnabled, setMemberFixedDeliveryEnabled] = useState(false);
  const [memberDeliveryCharge, setMemberDeliveryCharge] = useState("");
  const [nonMemberFixedDeliveryEnabled, setNonMemberFixedDeliveryEnabled] = useState(false);
  const [nonMemberDeliveryCharge, setNonMemberDeliveryCharge] = useState("");
  const [hasVariants, setHasVariants] = useState(false);
  const [images, setImages] = useState<string[]>([]);

  // Product dimensions (customer visible)
  const [productLength, setProductLength] = useState("");
  const [productWidth, setProductWidth] = useState("");
  const [productHeight, setProductHeight] = useState("");

  // Courier parcel dimensions (shipping calculation)
  const [weight, setWeight] = useState("");
  const [length, setLength] = useState("");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [extraPackages, setExtraPackages] = useState<EditableExtraPackageBox[]>([]);

  // Variants
  const [variantAttributes, setVariantAttributes] = useState<VariantAttribute[]>([]);
  const [productVariants, setProductVariants] = useState<ProductVariant[]>([]);
  const [newAttributeName, setNewAttributeName] = useState("");
  const [newValueName, setNewValueName] = useState("");
  const [newValueHex, setNewValueHex] = useState("");
  const [selectedAttributeId, setSelectedAttributeId] = useState<string | null>(null);
  const [primaryAttributeId, setPrimaryAttributeId] = useState<string | null>(null);

  // Fetch categories
  useEffect(() => {
    fetch("/api/admin/categories")
      .then((res) => res.json())
      .then((data) => setCategories(data.categories))
      .catch(() => toast.error("Failed to load categories"));
  }, []);

  // Auto-generate SKU from product name
  useEffect(() => {
    if (isEditMode || skuManuallyEdited || !name) return;
    
    // Generate SKU: Take first 3 chars of each word, uppercase, add random 3 digits
    const words = name.trim().split(/\s+/).filter(w => w.length > 0);
    const prefix = words
      .slice(0, 3)
      .map(w => w.substring(0, 3).toUpperCase())
      .join('-');
    const randomNum = Math.floor(100 + Math.random() * 900); // 100-999
    setSku(`${prefix}-${randomNum}`);
  }, [name, isEditMode, skuManuallyEdited]);

  // Load product data in edit mode
  useEffect(() => {
    if (!isEditMode || !productId) return;
    
    setLoading(true);
    fetch(`/api/admin/products/${productId}`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load product");
        return res.json();
      })
      .then((data) => {
        const p = data.product;
        setName(p.name);
        setDescription(p.description);
        setBulletTitle(p.bulletTitle || "");
        setBulletPoints(p.bulletPoints || []);
        setCategoryId(p.categoryId);
        setSku(p.sku);
        setBasePrice(p.basePrice?.toString() || "");
        setComparePrice(p.comparePrice?.toString() || "");
        setMemberPrice(p.memberPrice?.toString() || "");
        setStock(p.stock?.toString() || "");
        setMaterial(p.material || "");
        setRoomType(p.roomType || "");
        setIsActive(p.isActive);
        setIsPreOrder(p.isPreOrder ?? false);
        setIsLargeItem(p.isLargeItem ?? false);
        const freeDelivery = Boolean(p.memberFreeDelivery);
        const fixedCharge =
          typeof p.memberDeliveryCharge === "number" && Number.isFinite(p.memberDeliveryCharge)
            ? p.memberDeliveryCharge
            : null;
        setMemberFreeDelivery(freeDelivery);
        setMemberFixedDeliveryEnabled(!freeDelivery && fixedCharge !== null);
        setMemberDeliveryCharge(!freeDelivery && fixedCharge !== null ? String(fixedCharge) : "");
        const nonMemberCharge =
          typeof p.nonMemberDeliveryCharge === "number" && Number.isFinite(p.nonMemberDeliveryCharge)
            ? p.nonMemberDeliveryCharge
            : null;
        setNonMemberFixedDeliveryEnabled(nonMemberCharge !== null);
        setNonMemberDeliveryCharge(nonMemberCharge !== null ? String(nonMemberCharge) : "");
        setHasVariants(p.hasVariants);
        setImages(p.images || []);
        setProductLength(p.productLength?.toString() || "");
        setProductWidth(p.productWidth?.toString() || "");
        setProductHeight(p.productHeight?.toString() || "");
        setWeight(p.weight?.toString() || "");
        setLength(p.length?.toString() || "");
        setWidth(p.width?.toString() || "");
        setHeight(p.height?.toString() || "");
        setExtraPackages(
          Array.isArray(p.extraPackages)
            ? p.extraPackages.map((box: { weight?: number | string; length?: number | string; width?: number | string; height?: number | string }) => ({
                weight: box?.weight ?? "",
                length: box?.length ?? "",
                width: box?.width ?? "",
                height: box?.height ?? "",
              }))
            : []
        );
        
        // Load variant attributes if present
        if (p.variantAttributes) {
          interface ApiVariantValue {
            id: string;
            value: string;
            hexCode?: string | null;
            images?: string[];
          }
          interface ApiVariantAttr {
            id: string;
            name: string;
            displayOrder: number;
            isPrimary?: boolean;
            variantValues?: ApiVariantValue[];
          }
          const attrs = (p.variantAttributes as ApiVariantAttr[]).map((attr) => ({
            id: attr.id,
            name: attr.name,
            displayOrder: attr.displayOrder,
            isPrimary: attr.isPrimary ?? false,
            values: (attr.variantValues || []).map((v) => ({
              id: v.id,
              value: v.value,
              hexCode: v.hexCode ?? undefined,
              images: v.images || [],
            })),
          }));
          setVariantAttributes(attrs);
          const primary = attrs.find((a) => a.isPrimary);
          if (primary) setPrimaryAttributeId(primary.id);
        }
        
        // Load product variants if present
        if (p.productVariants) {
          interface ApiProductVariant {
            sku: string;
            price?: number | string | null;
            comparePrice?: number | string | null;
            memberPrice?: number | string | null;
            stock?: number | string | null;
            isActive: boolean;
            values?: Array<{ variantValueId: string }>;
            images?: Array<{ url: string }>;
            description?: string | null;
            bulletTitle?: string | null;
            bulletPoints?: string[] | null;
            productLength?: number | string | null;
            productWidth?: number | string | null;
            productHeight?: number | string | null;
            weight?: number | string | null;
            length?: number | string | null;
            width?: number | string | null;
            height?: number | string | null;
            extraPackages?: Array<{ weight?: number | string; length?: number | string; width?: number | string; height?: number | string }>;
          }
          setProductVariants((p.productVariants as ApiProductVariant[]).map((v) => {
            const valueIds: string[] = v.values?.map((val) => val.variantValueId) || [];
            // Normalize ID to match makeVariantId() so isVariantActive() works correctly
            const normalizedId = `var-${[...valueIds].sort().join("-")}`;
            return {
              id: normalizedId,
              sku: v.sku,
              price: v.price ?? "",
              comparePrice: v.comparePrice ?? "",
              memberPrice: v.memberPrice ?? "",
              stock: v.stock ?? "",
              isActive: v.isActive,
              valueIds,
              images: v.images?.map((img) => img.url) || [],
              description: v.description || "",
              bulletTitle: v.bulletTitle || "",
              bulletPoints: v.bulletPoints || [],
              productLength: v.productLength ?? "",
              productWidth: v.productWidth ?? "",
              productHeight: v.productHeight ?? "",
              weight: v.weight ?? "",
              length: v.length ?? "",
              width: v.width ?? "",
              height: v.height ?? "",
              extraPackages: Array.isArray(v.extraPackages)
                ? v.extraPackages.map((box) => ({
                    weight: box?.weight ?? "",
                    length: box?.length ?? "",
                    width: box?.width ?? "",
                    height: box?.height ?? "",
                  }))
                : [],
            };
          }));
        }
      })
      .catch((err) => {
        console.error("[Edit Product] Error loading product:", err);
        toast.error("Failed to load product");
      })
      .finally(() => setLoading(false));
    
    // Cleanup function to handle component unmount
    return () => {
      setLoading(false);
    };
  }, [isEditMode, productId]);

  // When attributes change, clean up orphan variants that reference removed values
  useEffect(() => {
    if (!hasVariants || variantAttributes.length === 0) {
      setProductVariants([]);
      return;
    }
    const allValueIds = new Set(variantAttributes.flatMap((a) => a.values.map((v) => v.id)));
    setProductVariants((prev) =>
      prev.filter(
        (variant) =>
          variant.valueIds.length > 0 &&
          variant.valueIds.every((id) => allValueIds.has(id))
      )
    );
  }, [variantAttributes, hasVariants]);

  const makeVariantId = (valueIds: string[]) => `var-${[...valueIds].sort().join("-")}`;

  const isVariantActive = (valueIds: string[]) => {
    const id = makeVariantId(valueIds);
    return productVariants.some((v) => v.id === id);
  };

  const toggleVariant = (valueIds: string[]) => {
    const id = makeVariantId(valueIds);
    setProductVariants((prev) => {
      const exists = prev.find((v) => v.id === id);
      if (exists) {
        return prev.filter((v) => v.id !== id);
      }
      const suffix = valueIds
        .map((vid) => {
          for (const attr of variantAttributes) {
            const val = attr.values.find((v) => v.id === vid);
            if (val) return val.value.substring(0, 3).toUpperCase();
          }
          return "";
        })
        .join("-");
      const ts = Date.now().toString(36).slice(-4).toUpperCase();
      const variantSku = sku.trim() ? `${sku}-${suffix}-${ts}` : `VAR-${suffix}-${ts}`;
      const newVariant: ProductVariant = {
        id,
        sku: variantSku,
        price: basePrice || "",
        stock: "",
        isActive: true,
        valueIds,
        images: [],
      };
      return [...prev, newVariant];
    });
  };

  const updateAttributeValueImages = (attrId: string, valueId: string, imgs: string[]) => {
    setVariantAttributes((prev) =>
      prev.map((attr) =>
        attr.id !== attrId ? attr : {
          ...attr,
          values: attr.values.map((v) =>
            v.id !== valueId ? v : { ...v, images: imgs }
          ),
        }
      )
    );
  };

  const addVariantAttribute = () => {
    const trimmed = newAttributeName.trim();
    if (!trimmed) return;
    if (variantAttributes.some((a) => a.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`Option "${trimmed}" already exists`);
      return;
    }
    if (variantAttributes.length >= 3) {
      toast.error("Maximum 3 option types allowed");
      return;
    }
    const newAttr: VariantAttribute = {
      id: `attr-${Date.now()}`,
      name: trimmed,
      displayOrder: variantAttributes.length,
      values: [],
    };
    setVariantAttributes((prev) => [...prev, newAttr]);
    setNewAttributeName("");
    setSelectedAttributeId(newAttr.id);
  };

  const removeVariantAttribute = (id: string) => {
    setVariantAttributes((prev) => prev.filter((a) => a.id !== id));
    if (selectedAttributeId === id) setSelectedAttributeId(null);
    if (primaryAttributeId === id) setPrimaryAttributeId(null);
  };

  const addVariantValue = () => {
    const trimmed = newValueName.trim();
    if (!selectedAttributeId || !trimmed) return;
    const targetAttr = variantAttributes.find((a) => a.id === selectedAttributeId);
    if (targetAttr?.values.some((v) => v.value.trim().toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`Value "${trimmed}" already exists in ${targetAttr.name}`);
      return;
    }

    setVariantAttributes((prev) =>
      prev.map((attr) =>
        attr.id === selectedAttributeId
          ? {
              ...attr,
              values: [
                ...attr.values,
                {
                  id: `val-${Date.now()}`,
                  value: trimmed,
                  hexCode: newValueHex || undefined,
                  images: [],
                },
              ],
            }
          : attr
      )
    );
    setNewValueName("");
    setNewValueHex("");
  };

  const removeVariantValue = (attrId: string, valueId: string) => {
    setVariantAttributes((prev) =>
      prev.map((attr) =>
        attr.id === attrId
          ? { ...attr, values: attr.values.filter((v) => v.id !== valueId) }
          : attr
      )
    );
  };

  const updateVariant = (id: string, updates: Partial<ProductVariant>) => {
    setProductVariants((prev) =>
      prev.map((v) => (v.id === id ? { ...v, ...updates } : v))
    );
  };

  const getVariantLabel = (variant: ProductVariant) => {
    return variant.valueIds
      .map((id) => {
        for (const attr of variantAttributes) {
          const val = attr.values.find((v) => v.id === id);
          if (val) return `${attr.name}: ${val.value}`;
        }
        return "";
      })
      .filter(Boolean)
      .join(", ");
  };

  // Security constants
  const MAX_NAME_LENGTH = 200;
  const MAX_DESCRIPTION_LENGTH = 5000;

  // Sanitize string inputs to prevent XSS
  const sanitizeInput = (input: string): string => {
    return input
      .replace(/[<>]/g, '') // Remove < and > to prevent HTML injection
      .trim();
  };

  // Validate input lengths
  const validateInputLength = (input: string, fieldName: string, maxLength: number): boolean => {
    if (input.length > maxLength) {
      toast.error(`${fieldName} must not exceed ${maxLength} characters`);
      return false;
    }
    return true;
  };

  const handleSubmit = async () => {
    // Validation
    if (!name.trim() || !categoryId || !sku.trim()) {
      toast.error("Please fill in required fields: Name, Category, SKU");
      return;
    }

    // Validate input lengths
    if (!validateInputLength(name, "Product name", MAX_NAME_LENGTH)) return;
    if (!validateInputLength(description, "Description", MAX_DESCRIPTION_LENGTH)) return;
    if (!validateInputLength(sku, "SKU", 50)) return;

    // Validate SKU format (alphanumeric, hyphens, underscores only)
    const skuRegex = /^[a-zA-Z0-9-_]+$/;
    if (!skuRegex.test(sku)) {
      toast.error("SKU can only contain letters, numbers, hyphens, and underscores");
      return;
    }

    // Validate prices are not negative
    const basePriceNum = parseFloat(basePrice);
    if (!isPreOrder && basePrice && basePriceNum < 0) {
      toast.error("Selling price cannot be negative");
      return;
    }

    // Validate variants if enabled
    if (hasVariants) {
      if (productVariants.length === 0) {
        toast.error("Please add and select at least one variant combination, or turn off variants");
        setActiveTab("variants");
        return;
      }
      for (const v of productVariants) {
        if (!v.sku || !v.sku.trim()) {
          toast.error("All variants must have a valid SKU");
          setActiveTab("variants");
          return;
        }
        if (!skuRegex.test(v.sku.trim())) {
          toast.error(`Variant SKU "${v.sku}" can only contain letters, numbers, hyphens, and underscores`);
          setActiveTab("variants");
          return;
        }
        const priceNum = parseFloat(String(v.price));
        if (!isNaN(priceNum) && priceNum < 0) {
          toast.error(`Variant price for "${v.sku}" cannot be negative`);
          setActiveTab("variants");
          return;
        }
        const stockNum = parseInt(String(v.stock));
        if (!isNaN(stockNum) && stockNum < 0) {
          toast.error(`Variant stock for "${v.sku}" cannot be negative`);
          setActiveTab("variants");
          return;
        }
        for (const [label, raw] of [
          ["product length", v.productLength],
          ["product width", v.productWidth],
          ["product height", v.productHeight],
        ] as const) {
          if (raw !== undefined && raw !== "") {
            const num = parseFloat(String(raw));
            if (isNaN(num) || num <= 0) {
              toast.error(`Variant ${label} for "${v.sku}" must be greater than 0`);
              setActiveTab("variants");
              return;
            }
          }
        }
        for (const [label, raw] of [
          ["courier weight", v.weight],
          ["parcel length", v.length],
          ["parcel width", v.width],
          ["parcel height", v.height],
        ] as const) {
          if (raw !== undefined && raw !== "") {
            const num = parseFloat(String(raw));
            if (isNaN(num) || num < 0) {
              toast.error(`Variant ${label} for "${v.sku}" cannot be negative`);
              setActiveTab("variants");
              return;
            }
          }
        }
        const parsedVariantExtra = parseExtraPackagesForSubmit(
          v.extraPackages,
          { weight: v.weight, length: v.length, width: v.width, height: v.height },
          `for "${v.sku}"`
        );
        if ("error" in parsedVariantExtra) {
          toast.error(parsedVariantExtra.error);
          setActiveTab("variants");
          return;
        }
      }
      const variantSkus = productVariants.map((v) => v.sku.trim().toUpperCase());
      const uniqueSkus = new Set(variantSkus);
      if (uniqueSkus.size !== variantSkus.length) {
        toast.error("All variant SKUs must be unique. Please resolve duplicate variant SKUs.");
        setActiveTab("variants");
        return;
      }
      if (variantSkus.includes(sku.trim().toUpperCase())) {
        toast.error("Variant SKU cannot be identical to the base product SKU");
        setActiveTab("variants");
        return;
      }
    }

    let resolvedBaseExtraPackages: { weight: number; length: number; width: number; height: number }[] = [];
    if (!hasVariants) {
      for (const [label, raw] of [
        ["courier weight", weight],
        ["parcel length", length],
        ["parcel width", width],
        ["parcel height", height],
      ] as const) {
        if (raw !== undefined && raw !== "") {
          const num = parseFloat(String(raw));
          if (isNaN(num) || num < 0) {
            toast.error(`Product ${label} cannot be negative`);
            setActiveTab("shipping");
            return;
          }
        }
      }
      const parsedBaseExtra = parseExtraPackagesForSubmit(
        extraPackages,
        { weight, length, width, height },
        "for this product"
      );
      if ("error" in parsedBaseExtra) {
        toast.error(parsedBaseExtra.error);
        setActiveTab("shipping");
        return;
      }
      resolvedBaseExtraPackages = parsedBaseExtra.extraPackages;
    }
    if (nonMemberFixedDeliveryEnabled) {
      const nonMemberCharge = parseFloat(nonMemberDeliveryCharge);
      if (nonMemberDeliveryCharge.trim() === "" || !Number.isFinite(nonMemberCharge) || nonMemberCharge < 0) {
        toast.error("Enter a valid non-member fixed delivery charge (0 or more).");
        return;
      }
    }

    setLoading(true);
    try {
      const productData = {
        name: sanitizeInput(name),
        description: description ? sanitizeInput(description) : undefined,
        bulletTitle: bulletTitle ? sanitizeInput(bulletTitle) : undefined,
        bulletPoints: bulletPoints.map(p => sanitizeInput(p)).filter(Boolean),
        basePrice: parseFloat(basePrice) || 0,
        comparePrice: comparePrice ? parseFloat(comparePrice) : undefined,
        memberPrice: memberPrice ? parseFloat(memberPrice) : undefined,
        stock: isPreOrder ? 0 : (parseInt(stock) || 0),
        sku,
        categoryId,
        material: material || undefined,
        roomType: roomType || undefined,
        isActive,
        isPreOrder,
        isLargeItem,
        memberFreeDelivery,
        memberDeliveryCharge:
          !memberFreeDelivery && memberFixedDeliveryEnabled && memberDeliveryCharge.trim() !== ""
            ? parseFloat(memberDeliveryCharge)
            : (isEditMode ? null : undefined),
        nonMemberDeliveryCharge:
          nonMemberFixedDeliveryEnabled && nonMemberDeliveryCharge.trim() !== ""
            ? parseFloat(nonMemberDeliveryCharge)
            : (isEditMode ? null : undefined),
        requiresPackaging: false,
        hasVariants,
        images,
        productLength: productLength ? parseFloat(productLength) : (isEditMode ? null : undefined),
        productWidth: productWidth ? parseFloat(productWidth) : (isEditMode ? null : undefined),
        productHeight: productHeight ? parseFloat(productHeight) : (isEditMode ? null : undefined),
        weight: weight ? parseFloat(weight) : (isEditMode ? null : undefined),
        length: length ? parseFloat(length) : (isEditMode ? null : undefined),
        width: width ? parseFloat(width) : (isEditMode ? null : undefined),
        height: height ? parseFloat(height) : (isEditMode ? null : undefined),
        extraPackages: hasVariants ? [] : resolvedBaseExtraPackages,
        // Always send variant arrays in edit mode so the API can clean up deleted variants.
        // In create mode, omit when not needed to keep payload minimal.
        variantAttributes: (hasVariants || isEditMode)
          ? variantAttributes.map((attr) => ({
              id: attr.id,
              name: attr.name,
              displayOrder: attr.displayOrder,
              isPrimary: attr.id === primaryAttributeId,
              values: attr.values.map((v) => ({
                id: v.id,
                value: v.value,
                hexCode: v.hexCode,
                images: v.images ?? [],
              })),
            }))
          : undefined,
        productVariants: (hasVariants || isEditMode)
          ? productVariants.map((v) => {
              // Custom images for this variant take precedence; otherwise inherit from primary value
              const primaryAttr = primaryAttributeId
                ? variantAttributes.find((a) => a.id === primaryAttributeId)
                : null;
              const primaryVal = primaryAttr
                ? primaryAttr.values.find((pv) => v.valueIds.includes(pv.id))
                : null;
              const resolvedImages = (v.images && v.images.length > 0)
                ? v.images
                : (primaryVal?.images && primaryVal.images.length > 0 ? primaryVal.images : []);
              const parsedVariantExtra = parseExtraPackagesForSubmit(
                v.extraPackages,
                { weight: v.weight, length: v.length, width: v.width, height: v.height },
                `for "${v.sku}"`
              );
              return {
                sku: v.sku.trim(),
                price: parseFloat(String(v.price)) || 0,
                comparePrice: v.comparePrice !== undefined && v.comparePrice !== "" ? parseFloat(String(v.comparePrice)) : undefined,
                memberPrice: v.memberPrice !== undefined && v.memberPrice !== "" ? parseFloat(String(v.memberPrice)) : undefined,
                stock: parseInt(String(v.stock)) || 0,
                isActive: v.isActive,
                valueIds: v.valueIds,
                images: resolvedImages,
                description: v.description ? sanitizeInput(v.description) : undefined,
                bulletTitle: v.bulletTitle ? sanitizeInput(v.bulletTitle) : undefined,
                bulletPoints: (v.bulletPoints || []).map((p) => sanitizeInput(p)).filter(Boolean),
                productLength: v.productLength !== undefined && v.productLength !== "" ? parseFloat(String(v.productLength)) : null,
                productWidth: v.productWidth !== undefined && v.productWidth !== "" ? parseFloat(String(v.productWidth)) : null,
                productHeight: v.productHeight !== undefined && v.productHeight !== "" ? parseFloat(String(v.productHeight)) : null,
                weight: v.weight !== undefined && v.weight !== "" ? parseFloat(String(v.weight)) : null,
                length: v.length !== undefined && v.length !== "" ? parseFloat(String(v.length)) : null,
                width: v.width !== undefined && v.width !== "" ? parseFloat(String(v.width)) : null,
                height: v.height !== undefined && v.height !== "" ? parseFloat(String(v.height)) : null,
                extraPackages:
                  "extraPackages" in parsedVariantExtra ? parsedVariantExtra.extraPackages : [],
                requiresPackaging: false,
              };
            })
          : undefined,
      };

      const url = isEditMode ? `/api/admin/products/${productId}` : "/api/admin/products";
      const method = isEditMode ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(productData),
      });

      if (!res.ok) {
        let errorData;
        try {
          errorData = await res.json();
        } catch {
          errorData = {};
        }
        console.error("API Error:", errorData);
        let errorMessage = errorData.error || errorData.message || `Failed to ${isEditMode ? "update" : "create"} product (status: ${res.status})`;
        if (errorData.details && Array.isArray(errorData.details)) {
          const details = errorData.details
            .map((d: { path?: Array<string | number>; message?: string }) => `${d.path?.join('.')}: ${d.message}`)
            .join(', ');
          errorMessage += ` - ${details}`;
        }
        throw new Error(errorMessage);
      }

      toast.success(`Product ${isEditMode ? "updated" : "created"} successfully`);
      router.push("/admin/products");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create product");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/admin/products">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{isEditMode ? "Edit Product" : "Create Product"}</h1>
            <p className="text-sm text-slate-500">{isEditMode ? "Update product details" : "Add a new product to your catalog"}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/admin/products">
            <Button variant="outline">Cancel</Button>
          </Link>
          <Button onClick={handleSubmit} disabled={loading} className="bg-primary">
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="mr-2 h-4 w-4" />
                {isEditMode ? "Update Product" : "Create Product"}
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        {[
          { id: "basic", label: "Basic Info", icon: Package },
          { id: "variants", label: "Variants", icon: Layers },
          { id: "shipping", label: "Shipping", icon: Ruler },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={cn(
              "flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors",
              activeTab === tab.id
                ? "border-primary text-primary"
                : "border-transparent text-slate-500 hover:text-slate-700"
            )}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Basic Info Tab */}
      {activeTab === "basic" && (
        <div className="space-y-6">
          {/* Product Status & Options */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Product Status & Options</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Active Product</Label>
                  <p className="text-sm text-slate-500">
                    This product will be visible in your store
                  </p>
                </div>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </div>

              <div className="border-t border-slate-100 pt-3 flex items-center justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Label className="font-semibold text-slate-900">Pre-Order only</Label>
                    <Badge variant="secondary" className="bg-amber-100 text-amber-800 border-amber-200 text-[10px]">
                      Call & Customize
                    </Badge>
                  </div>
                  <p className="text-sm text-slate-500">
                    When enabled, shows "Call & Customize" button instead of "Add to Cart". Stock tracking is disabled.
                  </p>
                </div>
                <Switch checked={isPreOrder} onCheckedChange={setIsPreOrder} />
              </div>

              <div className="border-t border-slate-100 pt-3 flex items-center justify-between">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Label className="font-semibold text-slate-900">Large Item (Bulky Goods)</Label>
                    <Badge variant="secondary" className="bg-indigo-100 text-indigo-800 border-indigo-200 text-[10px]">
                      Manual Delivery / Pickup Only
                    </Badge>
                  </div>
                  <p className="text-sm text-slate-500">
                    Bypasses CouriersPlease parcel delivery. Dispatched exclusively via Store Admin Manual Delivery (for covered postcodes) or Store Pickup.
                  </p>
                </div>
                <Switch checked={isLargeItem} onCheckedChange={setIsLargeItem} />
              </div>

              {/* Member Delivery Perks */}
              <div className="border-t border-slate-100 pt-3 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Label className="font-semibold text-slate-900">Free Delivery for Members</Label>
                      <Badge variant="secondary" className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                        Members Only
                      </Badge>
                    </div>
                    <p className="text-sm text-slate-500">
                      When enabled, club members receive 100% free delivery ($0 shipping) for this product.
                    </p>
                  </div>
                  <Switch
                    checked={memberFreeDelivery}
                    onCheckedChange={(checked) => {
                      setMemberFreeDelivery(checked);
                      if (checked) {
                        setMemberFixedDeliveryEnabled(false);
                        setMemberDeliveryCharge("");
                      }
                    }}
                  />
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Label className="font-semibold text-slate-900">Standard Fixed Delivery Charge for Members</Label>
                        <Badge variant="secondary" className="bg-blue-100 text-blue-800 border-blue-200 text-[10px]">
                          Members Only
                        </Badge>
                      </div>
                      <p className="text-sm text-slate-500">
                        When enabled, club members pay a fixed standard delivery fee instead of live courier calculations.
                      </p>
                    </div>
                    <Switch
                      checked={memberFixedDeliveryEnabled}
                      onCheckedChange={(checked) => {
                        setMemberFixedDeliveryEnabled(checked);
                        if (checked) {
                          setMemberFreeDelivery(false);
                        } else {
                          setMemberDeliveryCharge("");
                        }
                      }}
                    />
                  </div>

                  {memberFixedDeliveryEnabled ? (
                    <div className="pt-2 pl-1 flex items-center gap-3">
                      <Label htmlFor="memberDeliveryCharge" className="text-xs font-semibold text-slate-700 shrink-0">
                        Fixed Delivery Charge ($ AUD) <span className="text-red-500">*</span>
                      </Label>
                      <div className="relative max-w-[180px]">
                        <span className="absolute left-3 top-2 text-sm text-slate-400 font-medium">$</span>
                        <Input
                          id="memberDeliveryCharge"
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="15.00"
                          value={memberDeliveryCharge}
                          onChange={(e) => setMemberDeliveryCharge(e.target.value)}
                          className="pl-7 bg-white h-9 text-sm"
                        />
                      </div>
                      <span className="text-xs text-slate-400">AUD charged to members at checkout</span>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 pl-0.5">
                      Toggle ON to set a fixed standard delivery price for members alone.
                    </p>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Label className="font-semibold text-slate-900">Standard Fixed Delivery Charge for Non-Members</Label>
                        <Badge variant="secondary" className="bg-amber-100 text-amber-800 border-amber-200 text-[10px]">
                          Non-Members Only
                        </Badge>
                      </div>
                      <p className="text-sm text-slate-500">
                        When enabled, customers who are not members pay a fixed standard delivery fee instead of live courier calculations.
                      </p>
                    </div>
                    <Switch
                      checked={nonMemberFixedDeliveryEnabled}
                      onCheckedChange={(checked) => {
                        setNonMemberFixedDeliveryEnabled(checked);
                        if (!checked) setNonMemberDeliveryCharge("");
                      }}
                    />
                  </div>

                  {nonMemberFixedDeliveryEnabled ? (
                    <div className="pt-2 pl-1 flex items-center gap-3">
                      <Label htmlFor="nonMemberDeliveryCharge" className="text-xs font-semibold text-slate-700 shrink-0">
                        Fixed Delivery Charge ($ AUD) <span className="text-red-500">*</span>
                      </Label>
                      <div className="relative max-w-[180px]">
                        <span className="absolute left-3 top-2 text-sm text-slate-400 font-medium">$</span>
                        <Input
                          id="nonMemberDeliveryCharge"
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="25.00"
                          value={nonMemberDeliveryCharge}
                          onChange={(e) => setNonMemberDeliveryCharge(e.target.value)}
                          className="pl-7 bg-white h-9 text-sm"
                        />
                      </div>
                      <span className="text-xs text-slate-400">AUD charged to non-members at checkout</span>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 pl-0.5">
                      Toggle ON to set a fixed standard delivery price for non-members.
                    </p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Product Info */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Product Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">
                    Product Name <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. King Size Platform Bed"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="sku">
                    SKU <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="sku"
                    value={sku}
                    onChange={(e) => {
                      setSku(e.target.value.toUpperCase());
                      setSkuManuallyEdited(true);
                    }}
                    placeholder="e.g. BD-KING-001"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="category">
                    Category <span className="text-red-500">*</span>
                  </Label>
                  <Select value={categoryId} onValueChange={setCategoryId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a category" />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((cat) => (
                        <SelectItem key={cat.id} value={cat.id}>
                          {cat.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea
                    id="description"
                    value={description}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value)}
                    placeholder="Describe your product..."
                    rows={5}
                  />
                </div>

                {/* Key Features / Bullet Points Section */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                      <List className="h-4 w-4 text-slate-500" />
                      Key Features / Bullet Points (Optional)
                    </Label>
                    <span className="text-xs text-slate-400">Shown as styled bullet points on the product page</span>
                  </div>

                  {/* Section Title Input */}
                  <div className="space-y-1.5">
                    <Label htmlFor="bulletTitle" className="text-xs text-slate-500 font-normal">
                      Section Title
                    </Label>
                    <Input
                      id="bulletTitle"
                      value={bulletTitle}
                      onChange={(e) => setBulletTitle(e.target.value)}
                      placeholder='e.g., Special Features, Key Highlights (defaults to "Key Features")'
                      className="h-9 text-sm"
                    />
                  </div>

                  {/* Bullet Points List & Adder */}
                  <div className="space-y-2">
                    <Label className="text-xs text-slate-500 font-normal">Bullet Points</Label>

                    {bulletPoints.length > 0 && (
                      <div className="space-y-1.5 mb-2">
                        {bulletPoints.map((point, index) => (
                          <div key={index} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 text-sm">
                            <span className="text-primary font-bold">•</span>
                            <span className="flex-1 text-slate-700">{point}</span>
                            <button
                              type="button"
                              onClick={() => setBulletPoints((prev) => prev.filter((_, i) => i !== index))}
                              className="text-slate-400 hover:text-red-500 transition-colors"
                              title="Remove point"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <Input
                        placeholder="Add a bullet point (press Enter to add)..."
                        value={newBulletPoint}
                        onChange={(e) => setNewBulletPoint(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (newBulletPoint.trim()) {
                              setBulletPoints((prev) => [...prev, newBulletPoint.trim()]);
                              setNewBulletPoint("");
                            }
                          }
                        }}
                        className="h-9 text-sm"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          if (newBulletPoint.trim()) {
                            setBulletPoints((prev) => [...prev, newBulletPoint.trim()]);
                            setNewBulletPoint("");
                          }
                        }}
                        className="h-9 shrink-0"
                      >
                        <Plus className="h-4 w-4 mr-1" />
                        Add Point
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Pricing */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <DollarSign className="h-4 w-4" />
                  Pricing
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="basePrice">Selling Price ($)</Label>
                    <Input
                      id="basePrice"
                      type="number"
                      min="0"
                      step="0.01"
                      value={basePrice}
                      onChange={(e) => setBasePrice(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="comparePrice">Compare Price ($)</Label>
                    <Input
                      id="comparePrice"
                      type="number"
                      min="0"
                      step="0.01"
                      value={comparePrice}
                      onChange={(e) => setComparePrice(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="memberPrice">Member Price ($)</Label>
                  <Input
                    id="memberPrice"
                    type="number"
                    min="0"
                    step="0.01"
                    value={memberPrice}
                    onChange={(e) => setMemberPrice(e.target.value)}
                    placeholder="Special price for members"
                  />
                  <p className="text-xs text-slate-500">
                    Leave empty to use selling price for members
                  </p>
                </div>

                {!hasVariants && (
                  isPreOrder ? (
                    <div className="rounded-lg bg-amber-50 border border-amber-200/80 p-3 text-xs text-amber-800">
                      <p className="font-semibold text-amber-900">Pre-Order Product</p>
                      <p className="mt-0.5 text-amber-700">Stock tracking and inventory limits are disabled. Customers will see "Call & Customize".</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="stock">Stock Quantity</Label>
                      <Input
                        id="stock"
                        type="number"
                        min="0"
                        value={stock}
                        onChange={(e) => setStock(e.target.value)}
                        placeholder="0"
                      />
                    </div>
                  )
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="material">Material</Label>
                    <Input
                      id="material"
                      value={material}
                      onChange={(e) => setMaterial(e.target.value)}
                      placeholder="e.g. Solid Pine"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="roomType">Room Type</Label>
                    <Input
                      id="roomType"
                      value={roomType}
                      onChange={(e) => setRoomType(e.target.value)}
                      placeholder="e.g. Bedroom"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Images */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Product Images</CardTitle>
            </CardHeader>
            <CardContent>
              <ImageUploader
                images={images}
                onChange={setImages}
                maxImages={10}
                folder="products"
              />
            </CardContent>
          </Card>

          {/* Variants Toggle */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Layers className="h-4 w-4" />
                Product Variants
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>This product has variants</Label>
                  <p className="text-sm text-slate-500">
                    e.g. different sizes, colors, or materials
                  </p>
                </div>
                <Switch checked={hasVariants} onCheckedChange={setHasVariants} />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Variants Tab */}
      {activeTab === "variants" && !hasVariants && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center p-12 text-center space-y-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Layers className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="font-semibold text-slate-800">Variants are not enabled for this product</h3>
              <p className="text-sm text-slate-500 max-w-md">
                Enable variants to offer multiple options such as sizes, colours, or materials with independent stock and prices.
              </p>
            </div>
            <Button onClick={() => setHasVariants(true)} type="button" className="bg-primary">
              Enable Variants
            </Button>
          </CardContent>
        </Card>
      )}

      {activeTab === "variants" && hasVariants && (
        <div className="space-y-6">

          {/* Step 1 — Define option types */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Palette className="h-4 w-4" />
                Step 1 — Define Option Types
              </CardTitle>
              <p className="text-sm text-slate-500">Add the kinds of options your product has (e.g. Color, Size).</p>
            </CardHeader>
            <CardContent className="space-y-3">
              {variantAttributes.length < 3 ? (
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g. Color, Size, Material"
                    value={newAttributeName}
                    onChange={(e) => setNewAttributeName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addVariantAttribute(); } }}
                  />
                  <Button onClick={addVariantAttribute} type="button">
                    <Plus className="mr-2 h-4 w-4" />
                    Add Option
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg px-4 py-2.5">
                  Maximum of 3 option types added. Remove one to add a different type.
                </p>
              )}
              {variantAttributes.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs text-slate-500">Select which option is <strong>Primary</strong> — its values will share images (e.g. all Black variants use one image set).</p>
                  <div className="flex flex-wrap gap-2">
                    {variantAttributes.map((attr) => {
                      const isPrimary = primaryAttributeId === attr.id;
                      return (
                        <div
                          key={attr.id}
                          className={cn(
                            "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium cursor-pointer transition-all",
                            isPrimary
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                          )}
                          onClick={() => setPrimaryAttributeId(isPrimary ? null : attr.id)}
                        >
                          {isPrimary && <Check className="h-3.5 w-3.5 shrink-0" />}
                          {attr.name}
                          {isPrimary && <span className="text-[10px] font-semibold bg-primary text-white rounded px-1 ml-0.5">PRIMARY</span>}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); removeVariantAttribute(attr.id); }}
                            className="ml-1 text-slate-400 hover:text-red-500"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Step 2 — Add values and pick combinations */}
          {variantAttributes.length > 0 && (() => {
            return (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Layers className="h-4 w-4" />
                    Step 2 — Add Values &amp; Select Combinations
                  </CardTitle>
                  <p className="text-sm text-slate-500">
                    Add values for each option type, then tick which combinations exist for this product.
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">

                  {/* Value input panels for each attribute */}
                  {variantAttributes.map((attr) => {
                    const isThisPrimary = primaryAttributeId === attr.id;
                    return (
                    <div key={attr.id} className={cn("rounded-lg border border-dashed p-3 space-y-2", isThisPrimary ? "border-primary/40 bg-primary/5" : "border-slate-300")}>
                      <div className="flex items-center justify-between">
                        <p className={cn("text-xs font-semibold uppercase tracking-wide", isThisPrimary ? "text-primary" : "text-slate-500")}>
                          {attr.name} Values
                          {isThisPrimary && <span className="ml-2 normal-case font-normal text-primary/70">— images set per value below</span>}
                        </p>
                        {variantAttributes.indexOf(attr) > 0 && (
                          <button type="button" onClick={() => removeVariantAttribute(attr.id)} className="text-slate-400 hover:text-red-500">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* If primary: show each value as a card with its own image uploader */}
                      {isThisPrimary && attr.values.length > 0 ? (
                        <div className="space-y-3">
                          {attr.values.map((val) => (
                            <div key={val.id} className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                                  {val.hexCode && <span className="h-4 w-4 rounded-full border border-slate-200 shrink-0" style={{ background: val.hexCode }} />}
                                  {val.value}
                                </div>
                                <button type="button" onClick={() => removeVariantValue(attr.id, val.id)} className="text-slate-400 hover:text-red-500">
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <ImageUploader
                                images={val.images ?? []}
                                onChange={(imgs) => updateAttributeValueImages(attr.id, val.id, imgs)}
                                maxImages={5}
                                folder="products/variants"
                                compact
                              />
                            </div>
                          ))}
                        </div>
                      ) : !isThisPrimary ? (
                        <div className="flex flex-wrap gap-2">
                          {attr.values.map((val) => (
                            <Badge key={val.id} variant="secondary" className="gap-1.5 pr-1">
                              {val.hexCode && <span className="inline-block h-3 w-3 rounded-full border border-white/50" style={{ background: val.hexCode }} />}
                              {val.value}
                              <button type="button" onClick={() => removeVariantValue(attr.id, val.id)} className="ml-0.5 hover:text-red-500">
                                <X className="h-3 w-3" />
                              </button>
                            </Badge>
                          ))}
                        </div>
                      ) : null}

                      <div className="flex gap-2">
                        <Input
                          placeholder={`Add ${attr.name} value…`}
                          value={selectedAttributeId === attr.id ? newValueName : ""}
                          onFocus={() => setSelectedAttributeId(attr.id)}
                          onChange={(e) => setNewValueName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setSelectedAttributeId(attr.id); addVariantValue(); } }}
                          className="h-8 text-sm"
                        />
                        {attr.name.toLowerCase().includes("color") && (
                          <input type="color" value={newValueHex} onChange={(e) => setNewValueHex(e.target.value)} className="h-8 w-10 rounded border" />
                        )}
                        <Button type="button" size="sm" onClick={() => { setSelectedAttributeId(attr.id); addVariantValue(); }}>
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    );
                  })}

                  {/* Combination selector — single flat table of all cartesian combos */}
                  {(() => {
                    // Build all cartesian combinations across ALL attributes
                    const getCombos = (attrs: VariantAttribute[]): string[][] => {
                      if (attrs.length === 0) return [[]];
                      const [first, ...rest] = attrs;
                      return first.values.flatMap((v) => getCombos(rest).map((c) => [v.id, ...c]));
                    };
                    const allCombos = getCombos(variantAttributes);
                    if (allCombos.length === 0 || allCombos[0].length === 0) return null;

                    const allSelected = allCombos.every((ids) => isVariantActive(ids));
                    const someSelected = allCombos.some((ids) => isVariantActive(ids));

                    const toggleAll = () => {
                      if (allSelected) {
                        // deselect all
                        allCombos.forEach((ids) => { if (isVariantActive(ids)) toggleVariant(ids); });
                      } else {
                        // select all
                        allCombos.forEach((ids) => { if (!isVariantActive(ids)) toggleVariant(ids); });
                      }
                    };

                    return (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                            Available Combinations — tick what you sell
                          </p>
                          <button
                            type="button"
                            onClick={toggleAll}
                            className="text-xs text-primary hover:underline font-medium"
                          >
                            {allSelected ? "Deselect All" : "Select All"}
                          </button>
                        </div>
                        <div className="rounded-lg border border-slate-200 overflow-hidden">
                          <table className="w-full text-sm">
                            <thead className="bg-slate-50 border-b border-slate-200">
                              <tr>
                                <th className="py-2.5 px-3 w-10">
                                  <span className={cn(
                                    "inline-flex h-5 w-5 items-center justify-center rounded border transition-all cursor-pointer",
                                    allSelected ? "border-primary bg-primary text-white" :
                                    someSelected ? "border-primary bg-primary/20 text-primary" :
                                    "border-slate-300 bg-white"
                                  )} onClick={toggleAll}>
                                    {(allSelected || someSelected) && <Check className="h-3 w-3" />}
                                  </span>
                                </th>
                                {variantAttributes.map((attr) => (
                                  <th key={attr.id} className="py-2.5 px-4 text-left text-xs font-semibold text-slate-500">
                                    {attr.name}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {allCombos.map((ids) => {
                                const active = isVariantActive(ids);
                                const label = ids.map((id) => {
                                  for (const attr of variantAttributes) {
                                    const v = attr.values.find((v) => v.id === id);
                                    if (v) return v;
                                  }
                                  return null;
                                });
                                return (
                                  <tr
                                    key={ids.join("-")}
                                    onClick={() => toggleVariant(ids)}
                                    className={cn(
                                      "cursor-pointer transition-colors",
                                      active ? "bg-primary/5 hover:bg-primary/10" : "hover:bg-slate-50"
                                    )}
                                  >
                                    <td className="py-2.5 px-3">
                                      <span className={cn(
                                        "inline-flex h-5 w-5 items-center justify-center rounded border transition-all",
                                        active ? "border-primary bg-primary text-white" : "border-slate-300 bg-white"
                                      )}>
                                        {active && <Check className="h-3 w-3" />}
                                      </span>
                                    </td>
                                    {label.map((val, i) => (
                                      <td key={i} className="py-2.5 px-4 text-slate-700">
                                        <div className="flex items-center gap-2">
                                          {val?.hexCode && (
                                            <span className="h-4 w-4 rounded-full border border-slate-200 shrink-0" style={{ background: val.hexCode }} />
                                          )}
                                          <span className={active ? "font-medium" : ""}>{val?.value ?? "—"}</span>
                                        </div>
                                      </td>
                                    ))}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>
            );
          })()}

          {/* Step 3 — Configure each selected variant */}
          {productVariants.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Package className="h-4 w-4" />
                  Step 3 — Configure Variants ({productVariants.length})
                </CardTitle>
                <p className="text-sm text-slate-500">Click a variant to set price, stock, images, and dimensions.</p>
              </CardHeader>
              <CardContent className="space-y-3">
                {productVariants.map((variant) => {
                  // Look up the primary attribute value this variant belongs to
                  const primaryAttr = primaryAttributeId
                    ? variantAttributes.find((a) => a.id === primaryAttributeId)
                    : null;
                  const primaryVal = primaryAttr
                    ? primaryAttr.values.find((v) => variant.valueIds.includes(v.id))
                    : null;
                  const primImgs = primaryVal?.images && primaryVal.images.length > 0
                    ? primaryVal.images
                    : undefined;
                  return (
                    <VariantCard
                      key={variant.id}
                      variant={variant}
                      label={getVariantLabel(variant)}
                      onUpdate={(updates) => updateVariant(variant.id, updates)}
                      primaryImages={primImgs}
                      primaryLabel={primaryVal?.value}
                    />
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {activeTab === "variants" && !hasVariants && (
        <Card>
          <CardContent className="py-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-slate-300" />
            <p className="mt-2 font-medium text-slate-600">Enable Variants First</p>
            <p className="text-sm text-slate-500">
              Go to the Basic Info tab and enable "Product Variants" to configure options
            </p>
          </CardContent>
        </Card>
      )}

      {/* Shipping Tab */}
      {activeTab === "shipping" && (
        <div className="space-y-6">
          {hasVariants && productVariants.length > 0 ? (
            /* Variant product — dimensions live inside each VariantCard on the Variants tab */
            <Card>
              <CardContent className="py-10 text-center">
                <Ruler className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-2 font-medium text-slate-600">Dimensions are set per variant</p>
                <p className="text-sm text-slate-400 mt-1">
                  Open each variant card on the <strong>Variants</strong> tab to set its product dimensions and courier parcel dimensions &amp; weight.
                </p>
              </CardContent>
            </Card>
          ) : (
            /* Simple product — product dimensions (customer visible) + courier parcel dimensions (shipping) */
            <>
              {/* Product Dimensions (Customer Visible) */}
              <Card className="border-emerald-200/80 bg-emerald-50/20">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base flex items-center gap-2 text-emerald-950">
                      <Ruler className="h-4 w-4 text-emerald-600" />
                      Product Dimensions (Customer Visible)
                    </CardTitle>
                    <Badge variant="outline" className="text-emerald-700 bg-white border-emerald-300 text-[11px]">
                      Shown on Product Page
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    Enter the actual assembled item size to display to customers on the product page.
                  </p>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="productLength" className="text-slate-700">Product Length (cm)</Label>
                      <Input
                        id="productLength"
                        type="number"
                        min="0"
                        step="any"
                        value={productLength}
                        onChange={(e) => setProductLength(e.target.value)}
                        placeholder="cm"
                        className="bg-white"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="productWidth" className="text-slate-700">Product Width (cm)</Label>
                      <Input
                        id="productWidth"
                        type="number"
                        min="0"
                        step="any"
                        value={productWidth}
                        onChange={(e) => setProductWidth(e.target.value)}
                        placeholder="cm"
                        className="bg-white"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="productHeight" className="text-slate-700">Product Height (cm)</Label>
                      <Input
                        id="productHeight"
                        type="number"
                        min="0"
                        step="any"
                        value={productHeight}
                        onChange={(e) => setProductHeight(e.target.value)}
                        placeholder="cm"
                        className="bg-white"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Courier Parcel Dimensions & Weight (Box Size) */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Package className="h-4 w-4 text-slate-600" />
                      Courier Parcel Dimensions &amp; Weight (Box Size)
                    </CardTitle>
                    <Badge variant="outline" className="text-slate-600 bg-slate-50 border-slate-200 text-[11px]">
                      Shipping Calculation &amp; Labels Only
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    Packed carton/parcel dimensions and weight used strictly for courier quotes, packaging, and labels. Hidden from customers.
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-2">
                      <Label htmlFor="weight">Courier Weight (kg)</Label>
                      <Input
                        id="weight" type="number" min="0" step="any"
                        value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="kg"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="length">Parcel Length (cm)</Label>
                      <Input
                        id="length" type="number" min="0" step="any"
                        value={length} onChange={(e) => setLength(e.target.value)} placeholder="cm"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="width">Parcel Width (cm)</Label>
                      <Input
                        id="width" type="number" min="0" step="any"
                        value={width} onChange={(e) => setWidth(e.target.value)} placeholder="cm"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="height">Parcel Height (cm)</Label>
                      <Input
                        id="height" type="number" min="0" step="any"
                        value={height} onChange={(e) => setHeight(e.target.value)} placeholder="cm"
                      />
                    </div>
                  </div>

                  <CourierExtraPackagesSection
                    extraPackages={extraPackages}
                    onChange={setExtraPackages}
                  />
                </CardContent>
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}

