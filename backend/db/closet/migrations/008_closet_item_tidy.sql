-- Apply after 007 (outfit_recs·saved_outfits·calendar), before deploying code that writes tidy columns.
-- AI 정리 사진(옷장 화면용·아바타용) 비동기 생성 상태. 확정(confirm) 때 PENDING, 작업자가 RUNNING → DONE/FAILED.
BEGIN;

ALTER TABLE public.closet_items
    ADD COLUMN tidy_status text NOT NULL DEFAULT 'NONE',
    ADD COLUMN tidy_attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN tidy_blob text,
    ADD COLUMN avatar_blob text,
    ADD COLUMN tidy_at timestamptz,
    ADD CONSTRAINT closet_items_tidy_status_chk CHECK (tidy_status IN ('NONE', 'PENDING', 'RUNNING', 'DONE', 'FAILED'));

-- 작업자가 30초마다 대기 중인 행만 찾는다.
CREATE INDEX closet_items_tidy_queue_idx ON public.closet_items (tidy_at NULLS FIRST, id)
    WHERE tidy_status IN ('PENDING', 'RUNNING');

COMMIT;
