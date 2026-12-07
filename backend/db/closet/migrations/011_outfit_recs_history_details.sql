-- Apply after 010. Legacy recommendations have no original order or display data for mockups.
BEGIN;
ALTER TABLE public.outfit_recs ADD COLUMN history_details jsonb;
COMMIT;
