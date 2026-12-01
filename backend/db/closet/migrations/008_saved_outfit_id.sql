-- Apply after 007, before any saved outfits are written.
BEGIN;

LOCK TABLE public.saved_outfits, public.saved_outfit_items IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.saved_outfits)
        OR EXISTS (SELECT 1 FROM public.saved_outfit_items) THEN
        RAISE EXCEPTION 'Migration 008 requires saved_outfits and saved_outfit_items to be empty';
    END IF;
END;
$$;

ALTER TABLE public.saved_outfits
    ADD COLUMN outfit_id BIGSERIAL NOT NULL UNIQUE
        CONSTRAINT saved_outfits_outfit_id_positive_chk CHECK (outfit_id > 0),
    DROP COLUMN source_request_id;

ALTER TABLE public.saved_outfit_items
    DROP CONSTRAINT saved_outfit_items_saved_outfit_id_fkey,
    ADD CONSTRAINT saved_outfit_items_saved_outfit_id_fkey
        FOREIGN KEY (saved_outfit_id) REFERENCES public.saved_outfits(outfit_id) ON DELETE CASCADE;

COMMIT;
