-- Apply after 009. 추천 코디에 섞인 기본 옷(목업) id. 사용자 옷은 지금처럼 outfit_recs_items에만.
-- 예: ["mock:bottom/denim_black"]. 오늘 이미 보여 준 코디를 건너뛸 때 사용자 옷 + 목업 조합으로 비교한다.
BEGIN;
ALTER TABLE public.outfit_recs ADD COLUMN mockups jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
