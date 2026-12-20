-- Fotka zákazníka v účtu. Databáze převzatá z Medusy ji nemá (migrace Medusy z 1. 12. 2026
-- na ni nikdy neběžela); nová databáze ji už má z 0001. Proto všude IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS "customer_photo" (
  "id" text NOT NULL,
  "customer_id" text NOT NULL,
  "file_id" text NOT NULL,
  "url" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "customer_photo_pkey" PRIMARY KEY (id)
);
CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_photo_customer_id_unique" ON public.customer_photo USING btree (customer_id) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS "IDX_customer_photo_deleted_at" ON public.customer_photo USING btree (deleted_at) WHERE (deleted_at IS NULL);
