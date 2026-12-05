-- Add per-product fixed delivery charge for non-members
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "nonMemberDeliveryCharge" DOUBLE PRECISION;
