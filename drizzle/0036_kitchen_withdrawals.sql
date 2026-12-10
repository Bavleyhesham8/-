-- سحب المطبخ: صلاحية مستقلة ودفتر أصناف/حركات منفصل عن مخزن الأغذية.
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS "can_manage_kitchen_withdrawals" boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "kitchen_withdrawal_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'وحدة',
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "kitchen_withdrawal_items_name_unique"
  ON "kitchen_withdrawal_items" ("name");
CREATE INDEX IF NOT EXISTS "kitchen_withdrawal_items_active_idx"
  ON "kitchen_withdrawal_items" ("active");

CREATE TABLE IF NOT EXISTS "kitchen_withdrawal_movements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "item_id" uuid NOT NULL REFERENCES "kitchen_withdrawal_items"("id") ON DELETE RESTRICT,
  "direction" "inventory_direction" NOT NULL,
  "movement_date" date NOT NULL,
  "quantity" double precision NOT NULL,
  "unit_price" double precision NOT NULL DEFAULT 0,
  "recipient" text NOT NULL DEFAULT '',
  "note" text NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "kitchen_withdrawal_movements_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "kitchen_withdrawal_movements_unit_price_check" CHECK ("unit_price" >= 0)
);

CREATE INDEX IF NOT EXISTS "kitchen_withdrawal_movements_item_date_idx"
  ON "kitchen_withdrawal_movements" ("item_id", "movement_date");
CREATE INDEX IF NOT EXISTS "kitchen_withdrawal_movements_date_idx"
  ON "kitchen_withdrawal_movements" ("movement_date");
CREATE INDEX IF NOT EXISTS "kitchen_withdrawal_movements_created_by_idx"
  ON "kitchen_withdrawal_movements" ("created_by");
