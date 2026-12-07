-- Apply after 006. If these objects were created manually, verify their
-- definitions match before applying; IF NOT EXISTS does not validate them.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saved_outfits (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    source_request_id uuid REFERENCES public.outfit_recs(request_id),
    saved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saved_outfit_items (
    saved_outfit_id bigint NOT NULL REFERENCES public.saved_outfits(id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id) ON DELETE RESTRICT,
    PRIMARY KEY (saved_outfit_id, closet_item_id)
);

CREATE TABLE IF NOT EXISTS public.outfit_calendar (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    outfit_date date NOT NULL,
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    CONSTRAINT outfit_calendar_disp_yn_chk CHECK (disp_yn IN ('Y', 'N'))
);

CREATE UNIQUE INDEX IF NOT EXISTS outfit_calendar_user_date_visible_uidx
    ON public.outfit_calendar (user_id, outfit_date) WHERE disp_yn = 'Y';

CREATE TABLE IF NOT EXISTS public.outfit_calendar_items (
    calendar_id bigint NOT NULL REFERENCES public.outfit_calendar(id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id) ON DELETE RESTRICT,
    PRIMARY KEY (calendar_id, closet_item_id)
);

COMMIT;
