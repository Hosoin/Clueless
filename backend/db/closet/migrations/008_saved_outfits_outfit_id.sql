-- Apply after 007. 개발 DB에는 12/1 15:09에 수동으로 반영됨 (공지: 저장 코디 ID와 FK 참조 대상 변경) → 개발 DB에는 다시 적용하지 않는다.
-- saved_outfits.id는 내부 PK로 두고, 저장 코디를 밖에서 가리키는 outfit_id를 따로 발급한다. 추천 출처(source_request_id)는 기록하지 않는다.
BEGIN;

ALTER TABLE public.saved_outfits
    ADD COLUMN outfit_id bigserial NOT NULL,
    ADD CONSTRAINT saved_outfits_outfit_id_key UNIQUE (outfit_id),
    ADD CONSTRAINT saved_outfits_outfit_id_positive_chk CHECK (outfit_id > 0);

-- 구성 의류가 가리키는 값을 id → outfit_id로 옮긴 뒤 FK 대상을 바꾼다
ALTER TABLE public.saved_outfit_items DROP CONSTRAINT saved_outfit_items_saved_outfit_id_fkey;
UPDATE public.saved_outfit_items i SET saved_outfit_id = s.outfit_id FROM public.saved_outfits s WHERE s.id = i.saved_outfit_id;
ALTER TABLE public.saved_outfit_items
    ADD CONSTRAINT saved_outfit_items_saved_outfit_id_fkey
        FOREIGN KEY (saved_outfit_id) REFERENCES public.saved_outfits(outfit_id) ON DELETE CASCADE;

ALTER TABLE public.saved_outfits DROP COLUMN source_request_id;

COMMIT;
