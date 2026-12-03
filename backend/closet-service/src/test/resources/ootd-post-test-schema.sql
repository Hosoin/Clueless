-- Test-only subset of the community DDL; the base closet schema supplies public.user_info.
ALTER TABLE public.user_info ADD COLUMN IF NOT EXISTS friend_tag text UNIQUE CHECK (friend_tag ~ '^[A-Za-z0-9]{8}$');

CREATE TABLE IF NOT EXISTS public.friend_relations (
    relation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requester_id bigint NOT NULL REFERENCES public.user_info(id),
    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
    status text NOT NULL DEFAULT 'SEND' CHECK (status IN ('SEND', 'MADE', 'REJECT')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS friend_relations_pair_uidx ON public.friend_relations
    (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id));

CREATE TABLE IF NOT EXISTS public.ootd_posts (
    post_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES public.user_info(id),
    photo_blob text NOT NULL CHECK (photo_blob ~ '[^[:space:]]'),
    caption text NOT NULL CHECK (caption ~ '[^[:space:]]'),
    disp_yn char(1) NOT NULL DEFAULT 'Y' CHECK (disp_yn IN ('Y', 'N')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ootd_post_likes (
    post_id bigint NOT NULL REFERENCES public.ootd_posts(post_id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES public.user_info(id),
    PRIMARY KEY (post_id, user_id)
);

-- Only the keys/columns needed to seed a proposal comment for domain isolation checks.
CREATE TABLE IF NOT EXISTS public.outfit_requests (
    request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    requester_id bigint NOT NULL REFERENCES public.user_info(id),
    title text NOT NULL,
    target_date date NOT NULL
);

CREATE TABLE IF NOT EXISTS public.outfit_proposals (
    proposal_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id bigint NOT NULL REFERENCES public.outfit_requests(request_id),
    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
    UNIQUE (request_id, recipient_id)
);

CREATE TABLE IF NOT EXISTS public.community_comments (
    comment_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES public.user_info(id),
    post_id bigint REFERENCES public.ootd_posts(post_id) ON DELETE CASCADE,
    proposal_id bigint REFERENCES public.outfit_proposals(proposal_id),
    body text NOT NULL CHECK (body ~ '[^[:space:]]'),
    disp_yn char(1) NOT NULL DEFAULT 'Y' CHECK (disp_yn IN ('Y', 'N')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(post_id, proposal_id) = 1)
);

CREATE INDEX IF NOT EXISTS ootd_test_active_comments_idx ON public.community_comments
    (post_id, created_at, comment_id) WHERE disp_yn = 'Y' AND post_id IS NOT NULL;
