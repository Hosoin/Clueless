-- Apply after 012, before deploying the outfit-request API. Existing community data stays in place.
BEGIN;

ALTER TABLE public.user_info ADD COLUMN IF NOT EXISTS friend_tag text;
ALTER TABLE public.closet_items ADD COLUMN IF NOT EXISTS share_yn char(1) NOT NULL DEFAULT 'N';

-- Install only missing constraints; the earlier community baseline may already be deployed.
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.user_info'::regclass
                   AND conname = 'user_info_friend_tag_key') THEN
        ALTER TABLE public.user_info ADD CONSTRAINT user_info_friend_tag_key UNIQUE (friend_tag);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.user_info'::regclass
                   AND conname = 'user_info_friend_tag_chk') THEN
        ALTER TABLE public.user_info ADD CONSTRAINT user_info_friend_tag_chk CHECK (friend_tag ~ '[^[:space:]]');
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.closet_items'::regclass
                   AND conname = 'closet_items_share_yn_chk') THEN
        ALTER TABLE public.closet_items ADD CONSTRAINT closet_items_share_yn_chk CHECK (share_yn IN ('Y', 'N'));
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.friend_relations (
    relation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requester_id bigint NOT NULL REFERENCES public.user_info(id),
    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
    status text NOT NULL DEFAULT 'SEND',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT friend_relations_status_chk CHECK (status IN ('SEND', 'MADE', 'REJECT')),
    CONSTRAINT friend_relations_distinct_users_chk CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS friend_relations_pair_uidx ON public.friend_relations
    (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id));

CREATE TABLE IF NOT EXISTS public.ootd_posts (
    post_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES public.user_info(id),
    photo_blob text NOT NULL CHECK (photo_blob ~ '[^[:space:]]'),
    caption text NOT NULL CHECK (caption ~ '[^[:space:]]'),
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ootd_posts_disp_yn_chk CHECK (disp_yn IN ('Y', 'N'))
);

CREATE TABLE IF NOT EXISTS public.ootd_post_likes (
    post_id bigint NOT NULL REFERENCES public.ootd_posts(post_id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.outfit_requests (
    request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requester_id bigint NOT NULL REFERENCES public.user_info(id),
    title text NOT NULL CHECK (title ~ '[^[:space:]]'),
    target_date date,
    occasion text CHECK (occasion ~ '[^[:space:]]'),
    note text,
    cancelled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- The API requires a date for new requests; stored legacy dates and occasions may be NULL.
ALTER TABLE public.outfit_requests
    ALTER COLUMN target_date DROP NOT NULL,
    ALTER COLUMN occasion DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

CREATE TABLE IF NOT EXISTS public.outfit_request_items (
    request_item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id bigint NOT NULL REFERENCES public.outfit_requests(request_id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id),
    position integer NOT NULL CHECK (position > 0),
    UNIQUE (request_id, closet_item_id),
    UNIQUE (request_id, position),
    UNIQUE (request_id, request_item_id)
);

-- Keep the installed candidate guard, or install the baseline guard when missing.
DO $$
BEGIN
    IF to_regprocedure('public.validate_outfit_request_item()') IS NULL THEN
        CREATE FUNCTION public.validate_outfit_request_item() RETURNS trigger
        LANGUAGE plpgsql AS $candidate$
        BEGIN
            PERFORM 1
            FROM public.outfit_requests AS req
            JOIN public.closet_items AS item ON item.user_id = req.requester_id
            WHERE req.request_id = NEW.request_id AND item.id = NEW.closet_item_id
                AND item.status = 'CONFIRMED' AND item.disp_yn = 'Y'
            FOR SHARE OF req, item;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'A candidate must be a confirmed, visible closet item owned by the requester'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'outfit_request_items_eligible_chk';
            END IF;
            RETURN NEW;
        END;
        $candidate$;
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid = 'public.outfit_request_items'::regclass
          AND tgname = 'outfit_request_items_validate_candidate'
    ) THEN
        CREATE TRIGGER outfit_request_items_validate_candidate
            BEFORE INSERT OR UPDATE OF request_id, closet_item_id ON public.outfit_request_items
            FOR EACH ROW EXECUTE FUNCTION public.validate_outfit_request_item();
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.outfit_proposals (
    proposal_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id bigint NOT NULL REFERENCES public.outfit_requests(request_id) ON DELETE CASCADE,
    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    submitted_at timestamptz,
    selected_at timestamptz,
    UNIQUE (request_id, recipient_id),
    UNIQUE (request_id, proposal_id),
    CONSTRAINT outfit_proposals_submission_time_chk CHECK (submitted_at >= created_at),
    CONSTRAINT outfit_proposals_selection_time_chk CHECK (
        selected_at IS NULL OR (submitted_at IS NOT NULL AND selected_at >= submitted_at)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS outfit_proposals_one_selection_uidx
    ON public.outfit_proposals (request_id) WHERE selected_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.outfit_proposal_items (
    proposal_id bigint NOT NULL,
    request_item_id bigint NOT NULL,
    request_id bigint NOT NULL,
    position integer NOT NULL CHECK (position > 0),
    PRIMARY KEY (proposal_id, request_item_id),
    UNIQUE (proposal_id, position),
    -- Both foreign keys must agree on the request, including on updates.
    FOREIGN KEY (request_id, proposal_id)
        REFERENCES public.outfit_proposals(request_id, proposal_id) ON DELETE CASCADE,
    -- Wait for both request-level cascades, but reject deleting a referenced candidate alone.
    FOREIGN KEY (request_id, request_item_id)
        REFERENCES public.outfit_request_items(request_id, request_item_id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS public.community_comments (
    comment_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES public.user_info(id),
    post_id bigint REFERENCES public.ootd_posts(post_id) ON DELETE CASCADE,
    proposal_id bigint REFERENCES public.outfit_proposals(proposal_id) ON DELETE CASCADE,
    body text NOT NULL CHECK (body ~ '[^[:space:]]'),
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT community_comments_one_parent_chk CHECK (num_nonnulls(post_id, proposal_id) = 1),
    CONSTRAINT community_comments_disp_yn_chk CHECK (disp_yn IN ('Y', 'N'))
);

COMMIT;
