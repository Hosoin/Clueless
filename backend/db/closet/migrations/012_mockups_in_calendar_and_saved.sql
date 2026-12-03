-- Apply after 010 (011은 가상 피팅). 캘린더·저장 코디에 기본 옷(목업) id. 사용자 옷은 지금처럼 *_items 표에만.
-- 예: ["mock:bottom/denim_black"]. 추천에서 고른 코디의 목업(outfit_recs.mockups)이 캘린더로, 캘린더에서 저장하면 저장 코디로 복사된다.
BEGIN;
ALTER TABLE public.outfit_calendar ADD COLUMN mockups jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.saved_outfits ADD COLUMN mockups jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
