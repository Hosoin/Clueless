-- Baseline for databases without the two recommendation tables. On the dev DB
-- these tables already exist (#76): verify their schema and start with 006.
BEGIN;

CREATE TABLE public.outfit_recs (
    request_id uuid PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    style text,
    recommended_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.outfit_recs_items (
    request_id uuid NOT NULL REFERENCES public.outfit_recs(request_id),
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id),
    PRIMARY KEY (request_id, closet_item_id)
);

COMMIT;
