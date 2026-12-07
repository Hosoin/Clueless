-- Fresh installations only. Existing databases use the migrations in order.
BEGIN;

CREATE TABLE public.user_info (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_name text,
    nick_name text,
    email text,
    friend_tag text CONSTRAINT user_info_friend_tag_key UNIQUE
        CONSTRAINT user_info_friend_tag_chk CHECK (friend_tag ~ '[^[:space:]]'),
    auth_provider text NOT NULL,
    provider_user_id text NOT NULL,
    preferred_styles text[] NOT NULL DEFAULT '{}',
    sex text CONSTRAINT user_info_sex_chk CHECK (sex IN ('MALE', 'FEMALE')),
    status text NOT NULL DEFAULT 'ACTIVE',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (auth_provider, provider_user_id)
);

CREATE TABLE public.closet_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    name varchar(50),
    category text NOT NULL,
    subcategory text,
    color text NOT NULL,
    color_hex varchar(7) CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    material text,
    styles text[] NOT NULL DEFAULT '{}',
    tags text[] NOT NULL DEFAULT '{}',
    memo text,
    meta_json jsonb,
    image_blob text,
    status text NOT NULL,
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    recommend_yn char(1) NOT NULL DEFAULT 'Y',
    share_yn char(1) NOT NULL DEFAULT 'N',
    tidy_status text NOT NULL DEFAULT 'NONE',
    tidy_attempts integer NOT NULL DEFAULT 0,
    tidy_blob text,
    avatar_blob text,
    tidy_at timestamptz,
    tidy_token uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT closet_items_status_chk CHECK (status IN ('DRAFT', 'CONFIRMED')),
    CONSTRAINT closet_items_disp_yn_chk CHECK (disp_yn IN ('Y', 'N')),
    CONSTRAINT closet_items_share_yn_chk CHECK (share_yn IN ('Y', 'N')),
    CONSTRAINT closet_items_recommend_yn_chk CHECK (recommend_yn IN ('Y', 'N')),
    CONSTRAINT closet_items_tidy_status_chk CHECK (tidy_status IN ('NONE', 'PENDING', 'RUNNING', 'DONE', 'FAILED'))
);

CREATE INDEX closet_items_user_id_idx ON public.closet_items (user_id);
CREATE INDEX closet_items_tidy_queue_idx ON public.closet_items (tidy_at NULLS FIRST, id)
    WHERE tidy_status IN ('PENDING', 'RUNNING');

CREATE TABLE public.outfit_recs (
    request_id uuid PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    style text,
    recommended_at timestamptz NOT NULL DEFAULT now(),
    selected_yn char(1) NOT NULL DEFAULT 'N'
        CONSTRAINT outfit_recs_selected_yn_chk CHECK (selected_yn IN ('Y', 'N')),
    mockups jsonb NOT NULL DEFAULT '[]'::jsonb,  -- 코디에 섞인 기본 옷(목업) id (010)
    history_details jsonb  -- 아이템 순서·목업 표시 정보·추천 이유 (011)
);

CREATE TABLE public.outfit_recs_items (
    request_id uuid NOT NULL REFERENCES public.outfit_recs(request_id),
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id),
    PRIMARY KEY (request_id, closet_item_id)
);

CREATE TABLE public.saved_outfits (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    saved_at timestamptz NOT NULL DEFAULT now(),
    outfit_id BIGSERIAL NOT NULL UNIQUE
        CONSTRAINT saved_outfits_outfit_id_positive_chk CHECK (outfit_id > 0),
    mockups jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE public.saved_outfit_items (
    saved_outfit_id bigint NOT NULL REFERENCES public.saved_outfits(outfit_id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id) ON DELETE RESTRICT,
    PRIMARY KEY (saved_outfit_id, closet_item_id)
);

CREATE TABLE public.outfit_calendar (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    outfit_date date NOT NULL,
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    CONSTRAINT outfit_calendar_disp_yn_chk CHECK (disp_yn IN ('Y', 'N')),
    mockups jsonb NOT NULL DEFAULT '[]'::jsonb  -- 기본 옷(목업) id 목록 (015)
);

CREATE UNIQUE INDEX outfit_calendar_user_date_visible_uidx
    ON public.outfit_calendar (user_id, outfit_date) WHERE disp_yn = 'Y';

CREATE TABLE public.outfit_calendar_items (
    calendar_id bigint NOT NULL REFERENCES public.outfit_calendar(id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id) ON DELETE RESTRICT,
    PRIMARY KEY (calendar_id, closet_item_id)
);

CREATE TABLE public.friend_relations (
    relation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requester_id bigint NOT NULL REFERENCES public.user_info(id),
    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
    status text NOT NULL DEFAULT 'SEND',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT friend_relations_status_chk CHECK (status IN ('SEND', 'MADE', 'REJECT')),
    CONSTRAINT friend_relations_distinct_users_chk CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX friend_relations_pair_uidx ON public.friend_relations
    (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id));

CREATE TABLE public.ootd_posts (
    post_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES public.user_info(id),
    photo_blob text NOT NULL CHECK (photo_blob ~ '[^[:space:]]'),
    caption text NOT NULL CHECK (caption ~ '[^[:space:]]'),
    disp_yn char(1) NOT NULL DEFAULT 'Y',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ootd_posts_disp_yn_chk CHECK (disp_yn IN ('Y', 'N'))
);

CREATE TABLE public.ootd_post_likes (
    post_id bigint NOT NULL REFERENCES public.ootd_posts(post_id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE public.outfit_requests (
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

CREATE TABLE public.outfit_request_items (
    request_item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id bigint NOT NULL REFERENCES public.outfit_requests(request_id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id),
    position integer NOT NULL CHECK (position > 0),
    UNIQUE (request_id, closet_item_id),
    UNIQUE (request_id, position),
    UNIQUE (request_id, request_item_id)
);

-- A candidate must be eligible when linked; later closet soft-deletes must still work.
CREATE FUNCTION public.validate_outfit_request_item() RETURNS trigger
LANGUAGE plpgsql AS $$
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
$$;

CREATE TRIGGER outfit_request_items_validate_candidate
    BEFORE INSERT OR UPDATE OF request_id, closet_item_id ON public.outfit_request_items
    FOR EACH ROW EXECUTE FUNCTION public.validate_outfit_request_item();

CREATE TABLE public.outfit_proposals (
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

CREATE UNIQUE INDEX outfit_proposals_one_selection_uidx
    ON public.outfit_proposals (request_id) WHERE selected_at IS NOT NULL;

CREATE TABLE public.outfit_proposal_items (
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

CREATE TABLE public.community_comments (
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

CREATE TABLE public.outfit_fittings (
    job_id uuid PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    avatar text NOT NULL,
    items jsonb NOT NULL,                       -- [{"id":42,"slot":"top"}, …] 요청한 옷과 칸
    cache_key text NOT NULL,                    -- 마네킹 + 옷·칸·사진 경로. 같으면 같은 사진
    cached boolean NOT NULL DEFAULT false,      -- 저장한 사진을 다시 씀 (하루 한도에 세지 않음)
    status text NOT NULL DEFAULT 'PENDING',
    error_code text,
    attempts integer NOT NULL DEFAULT 0,
    token uuid,                                 -- 지금 처리 중인 시도 (멈춘 작업을 다시 가져가면 바뀜)
    image_blob text,                            -- closet-images 안 경로 (fittings/{user}/{job}-{token}.webp)
    passed boolean,                             -- ML 색 검사 통과 (통과한 사진만 다시 씀)
    prompt_version text,                        -- 만들 때 ML 피팅 프롬프트 버전 (가장 최근 버전과 같을 때만 다시 씀)
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    CONSTRAINT outfit_fittings_avatar_chk CHECK (avatar IN ('female', 'male')),
    CONSTRAINT outfit_fittings_status_chk CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'FAILED'))
);

CREATE INDEX outfit_fittings_queue_idx ON public.outfit_fittings (created_at) WHERE status IN ('PENDING', 'RUNNING');
CREATE INDEX outfit_fittings_user_idx ON public.outfit_fittings (user_id, created_at DESC);
CREATE INDEX outfit_fittings_cache_idx ON public.outfit_fittings (user_id, cache_key) WHERE status = 'DONE' AND passed;

COMMIT;
