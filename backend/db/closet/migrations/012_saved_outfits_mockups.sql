-- Apply after 011. Existing saved outfits have no mockup snapshot to backfill.
BEGIN;
ALTER TABLE public.saved_outfits ADD COLUMN mockups jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
