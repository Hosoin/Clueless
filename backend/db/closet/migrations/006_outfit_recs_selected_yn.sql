-- Apply once after #76 (or migration 005). Existing recommendations remain unselected.
BEGIN;
ALTER TABLE public.outfit_recs
    ADD COLUMN selected_yn char(1) NOT NULL DEFAULT 'N'
    CONSTRAINT outfit_recs_selected_yn_chk CHECK (selected_yn IN ('Y', 'N'));
COMMIT;
