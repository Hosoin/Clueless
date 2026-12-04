-- Apply after 014 (014는 가상 피팅 #179). 캘린더에 기본 옷(목업) id 목록 (예: ["mock:bottom/denim_black"]). 사용자 옷은 지금처럼 outfit_calendar_items에만.
-- 추천에서 고른 코디의 목업(outfit_recs.mockups)이 캘린더로, 캘린더↔저장 코디 복사 때 같이 옮겨진다. 저장 코디 쪽 칸(saved_outfits.mockups)은 012.
BEGIN;
ALTER TABLE public.outfit_calendar ADD COLUMN mockups jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
