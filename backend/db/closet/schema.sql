-- Fresh installations only. Existing databases use the migrations in order.
BEGIN;

CREATE TABLE public.user_info (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_name text,
    nick_name text,
    email text,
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
    CONSTRAINT outfit_calendar_disp_yn_chk CHECK (disp_yn IN ('Y', 'N'))
);

CREATE UNIQUE INDEX outfit_calendar_user_date_visible_uidx
    ON public.outfit_calendar (user_id, outfit_date) WHERE disp_yn = 'Y';

CREATE TABLE public.outfit_calendar_items (
    calendar_id bigint NOT NULL REFERENCES public.outfit_calendar(id) ON DELETE CASCADE,
    closet_item_id bigint NOT NULL REFERENCES public.closet_items(id) ON DELETE RESTRICT,
    PRIMARY KEY (calendar_id, closet_item_id)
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
