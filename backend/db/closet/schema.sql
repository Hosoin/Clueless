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

COMMIT;
