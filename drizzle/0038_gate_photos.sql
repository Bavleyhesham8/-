-- صور بوابة الدخول والخروج وإعدادات مدة الاحتفاظ.
CREATE TABLE IF NOT EXISTS "gate_photo_settings" (
  "id" integer PRIMARY KEY DEFAULT 1,
  "default_retention_days" integer NOT NULL DEFAULT 10,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  CONSTRAINT "gate_photo_settings_singleton_check" CHECK ("id" = 1),
  CONSTRAINT "gate_photo_settings_retention_days_check" CHECK ("default_retention_days" BETWEEN 1 AND 3650)
);

INSERT INTO "gate_photo_settings" ("id", "default_retention_days")
VALUES (1, 10)
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "gate_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "pathname" text NOT NULL,
  "content_type" text NOT NULL DEFAULT 'image/jpeg',
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone NOT NULL,
  "visit_id" uuid REFERENCES "gate_visits"("id") ON DELETE SET NULL,
  "linked_at" timestamp with time zone,
  "uploaded_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "gate_photos_visit_id_idx"
  ON "gate_photos" ("visit_id");
CREATE INDEX IF NOT EXISTS "gate_photos_pending_idx"
  ON "gate_photos" ("linked_at", "visit_id");
CREATE INDEX IF NOT EXISTS "gate_photos_expires_at_idx"
  ON "gate_photos" ("expires_at");
CREATE INDEX IF NOT EXISTS "gate_photos_captured_at_idx"
  ON "gate_photos" ("captured_at");
CREATE INDEX IF NOT EXISTS "gate_photos_uploaded_by_idx"
  ON "gate_photos" ("uploaded_by");
