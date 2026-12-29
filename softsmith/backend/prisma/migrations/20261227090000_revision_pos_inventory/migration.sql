-- AlterTable products: default satuan PCS, nullable min_stock (falls back to store global setting)
ALTER TABLE "products" ALTER COLUMN "satuan" SET DEFAULT 'PCS';
ALTER TABLE "products" ALTER COLUMN "min_stock" DROP NOT NULL;
ALTER TABLE "products" ALTER COLUMN "min_stock" DROP DEFAULT;

-- Allow reusing barcode after a product is archived (partial unique index on active products)
DROP INDEX IF EXISTS "products_store_id_barcode_key";
CREATE UNIQUE INDEX IF NOT EXISTS "products_store_id_barcode_active_key"
  ON "products"("store_id", "barcode")
  WHERE "archived_at" IS NULL AND "barcode" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "products_store_id_barcode_idx" ON "products"("store_id", "barcode");

-- AlterTable batches: add restock_date DATE (keep existing kode_batch intact for legacy records)
ALTER TABLE "batches" ADD COLUMN IF NOT EXISTS "restock_date" DATE;
CREATE INDEX IF NOT EXISTS "batches_restock_date_idx" ON "batches"("restock_date");

-- AlterTable alert_settings: default low_stock_threshold 10 + max_discount_percent
ALTER TABLE "alert_settings" ALTER COLUMN "low_stock_threshold" SET DEFAULT 10;
UPDATE "alert_settings" SET "low_stock_threshold" = 10 WHERE "low_stock_threshold" = 5;
ALTER TABLE "alert_settings" ADD COLUMN IF NOT EXISTS "max_discount_percent" INTEGER NOT NULL DEFAULT 100;

-- AlterTable sales: subtotal before discount and total discount
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "subtotal_before_discount" INTEGER;
ALTER TABLE "sales" ADD COLUMN IF NOT EXISTS "total_discount" INTEGER NOT NULL DEFAULT 0;
UPDATE "sales" SET "subtotal_before_discount" = "total" WHERE "subtotal_before_discount" IS NULL;

-- AlterTable sale_items: price override and discount history
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "original_price" INTEGER;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "discount_type" TEXT;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "discount_value" INTEGER;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "discount_amount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "price_override_reason" TEXT;
UPDATE "sale_items" SET "original_price" = "price" WHERE "original_price" IS NULL;

-- CreateTable sale_price_audits
CREATE TABLE IF NOT EXISTS "sale_price_audits" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "sale_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "user_id" TEXT,
    "original_price" INTEGER NOT NULL,
    "final_price" INTEGER NOT NULL,
    "discount_type" TEXT,
    "discount_value" INTEGER,
    "discount_amount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_price_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "sale_price_audits_store_id_idx" ON "sale_price_audits"("store_id");
CREATE INDEX IF NOT EXISTS "sale_price_audits_sale_id_idx" ON "sale_price_audits"("sale_id");
CREATE INDEX IF NOT EXISTS "sale_price_audits_product_id_idx" ON "sale_price_audits"("product_id");

DO $$ BEGIN
  ALTER TABLE "sale_price_audits" ADD CONSTRAINT "sale_price_audits_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "sale_price_audits" ADD CONSTRAINT "sale_price_audits_sale_id_fkey"
    FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "sale_price_audits" ADD CONSTRAINT "sale_price_audits_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "sale_price_audits" ADD CONSTRAINT "sale_price_audits_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
