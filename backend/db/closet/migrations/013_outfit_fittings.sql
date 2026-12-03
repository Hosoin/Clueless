-- Apply after 012. 가상 피팅 작업 (recommendation-service, POST /api/outfits/fitting).
-- 요청하면 PENDING → 작업자가 RUNNING → DONE(사진)/FAILED(error_code). 같은 코디는 저장한 사진을 다시 씀(cached).
BEGIN;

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
