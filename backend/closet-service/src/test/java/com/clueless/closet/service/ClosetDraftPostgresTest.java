package com.clueless.closet.service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.IntUnaryOperator;
import java.util.stream.IntStream;

import com.clueless.closet.repository.ClosetItemRepository;
import com.clueless.closet.service.impl.ClosetItemServiceImpl;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.Mockito.*;

// Opt in only with two empty databases in a fresh loopback cluster, never a development database.
@EnabledIfEnvironmentVariable(named = "CLOSET_DRAFT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class ClosetDraftPostgresTest {

    private static final Path SQL = Path.of("../db/closet");
    private static final String BLOB = "closet-drafts/12345678abcd40128000567890abcdef.webp";
    private static final String LEGACY_KEY = "items/1/legacy.webp";

    @Test
    void freshSchemaAndDraftStoreUseOneUnicodeLimitedNameAndProtectVisibility() throws Exception {
        var db = sql("closet_draft_fresh_test");
        db.execute(Files.readString(SQL.resolve("schema.sql")));
        long owner = createUser(db, "owner");
        long other = createUser(db, "other");
        db.execute("ALTER TABLE public.closet_items ALTER COLUMN id RESTART WITH 9007199254740993");
        var items = new ClosetItemRepository(JdbcClient.create(db));
        try (var ml = mock(GarmentAnalysisClient.class)) {
            var json = new JsonMapper();
            var blobs = mock(ClosetPreviewBlobClient.class);
            when(blobs.draftPreviewUrl(BLOB)).thenReturn("https://blob.invalid/" + BLOB + "?sig=synthetic");
            var service = new ClosetDraftService(ml, blobs, items);
            for (int length : List.of(49, 50, 51)) {
                String unicode = "옷" + "🧥".repeat(length - 1);
                var metadata = (ObjectNode) json.readTree("""
                        {"retake":false,"category":{"name":"아우터"},"style":{"tags":["캐주얼"]},
                         "color_name":null,"embedding":[0.25],"crop_blob":"%s"}
                        """.formatted(BLOB));
                metadata.putObject("subcategory").put("name", unicode);
                when(ml.analyze(any(), eq("png"))).thenReturn(new GarmentAnalysisClient.Result(HttpStatus.OK, metadata, null));
                var response = (ClosetDraftService.Draft) service.analyze(owner, new byte[] {1}, "png");
                long id = Long.parseLong(response.id());
                assertThat(id).isGreaterThanOrEqualTo(9_007_199_254_740_993L);
                String expected = "옷" + "🧥".repeat(Math.min(50, length) - 1);
                assertThat(response.name()).isEqualTo(expected);
                assertThat(response.hex()).isNull();
                var row = db.queryForMap("""
                        SELECT user_id, name, char_length(name) AS chars, color, color_hex, status, disp_yn, recommend_yn, image_blob,
                               styles[1] AS first_style, meta_json->'embedding' AS embedding,
                               meta_json->'crop_blob' AS crop, meta_json->'subcategory'->>'name' AS model_name
                        FROM public.closet_items WHERE id = ?
                        """, id);
                assertThat(row).containsEntry("name", response.name()).containsEntry("chars", Math.min(length, 50))
                        .containsEntry("status", "DRAFT").containsEntry("disp_yn", "Y").containsEntry("user_id", owner)
                        .containsEntry("recommend_yn", "Y").containsEntry("color", "").containsEntry("color_hex", null)
                        .containsEntry("image_blob", BLOB).containsEntry("first_style", "캐주얼")
                        .containsEntry("crop", null).containsEntry("model_name", unicode);
                assertThat(row.get("embedding").toString()).isEqualTo("[0.25]");
                assertThat(items.findImageBlob(owner, id)).isEmpty();
            }

            var metadata = (ObjectNode) json.readTree("""
                    {"retake":false,"category":{"name":"상의"},"color_name":{"name":"블루"},
                     "colors":[{"name":"데님","rgb":[51,70,122]},{"name":"블루","rgb":[15,42,177]}],"crop_blob":"%s"}
                    """.formatted(BLOB));
            when(ml.analyze(any(), eq("png"))).thenReturn(new GarmentAnalysisClient.Result(HttpStatus.OK, metadata, null));
            var response = (ClosetDraftService.Draft) service.analyze(owner, new byte[] {1}, "png");
            assertThat(response.color()).isEqualTo("데님");
            assertThat(response.hex()).isEqualTo("#0F2AB1");
            assertThat(db.queryForMap("SELECT status, color, color_hex FROM public.closet_items WHERE id = ?",
                    Long.parseLong(response.id()))).containsEntry("status", "DRAFT")
                    .containsEntry("color", "데님").containsEntry("color_hex", "#0F2AB1");

            var unknown = (ObjectNode) json.readTree("""
                    {"retake":false,"category":{"name":"상의"},"color_name":{"name":"미등록색"},
                     "colors":[{"name":"미등록색","rgb":[15,42,177]}],"crop_blob":"%s"}
                    """.formatted(BLOB));
            when(ml.analyze(any(), eq("png"))).thenReturn(new GarmentAnalysisClient.Result(HttpStatus.OK, unknown, null));
            var unselected = (ClosetDraftService.Draft) service.analyze(owner, new byte[] {1}, "png");
            assertThat(unselected.color()).isNull();
            assertThat(unselected.name()).isEqualTo("상의");
            long unknownId = Long.parseLong(unselected.id());
            var tx = new TransactionTemplate(new DataSourceTransactionManager(db.getDataSource()));
            var edits = new ClosetItemServiceImpl(items, blobs());
            assertThat(status(() -> tx.executeWithoutResult(s -> edits.confirm(owner, unknownId, json.readTree("{}")))))
                    .isEqualTo(400);
            assertThat(db.queryForMap("SELECT status, color, color_hex FROM public.closet_items WHERE id = ?", unknownId))
                    .containsEntry("status", "DRAFT").containsEntry("color", "").containsEntry("color_hex", "#0F2AB1");
        }
        long visible = db.queryForObject("""
                INSERT INTO public.closet_items (user_id, category, color, image_blob, status)
                VALUES (?, '상의', '네이비', ?, 'CONFIRMED') RETURNING id
                """, Long.class, owner, LEGACY_KEY);
        assertStatusRequired(db, owner);
        assertThat(items.findImageBlob(owner, visible)).contains(LEGACY_KEY);
        assertThat(items.findImageBlob(other, visible)).isEmpty();
        long imageless = db.queryForObject("""
                INSERT INTO public.closet_items (user_id, category, color, status)
                VALUES (?, '상의', '네이비', 'CONFIRMED') RETURNING id
                """, Long.class, owner);
        assertThat(new ClosetItemServiceImpl(items, blobs()).detail(owner, imageless).previewUrl()).isNull();
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", visible);
        assertThat(items.findImageBlob(owner, visible)).isEmpty();
        assertThat(db.queryForObject("SELECT status FROM public.closet_items WHERE id = ?", String.class, visible))
                .isEqualTo("CONFIRMED");
        assertConstraints(db, visible);
        checkItemWrites(db, items, owner, other);
        checkItemList(db, items, createUser(db, "list-owner"), other);
    }

    private static void checkItemList(JdbcTemplate db, ClosetItemRepository items, long owner, long other) {
        var service = new ClosetItemServiceImpl(items, blobs());
        long newer = listFixture(db, owner, "상의", "블랙", "Y", "CONFIRMED", "Y", "2026-11-02", LEGACY_KEY);
        long older = listFixture(db, owner, "상의", " 블랙 ", "N", "CONFIRMED", "Y", "2026-11-01", null);
        long alias = listFixture(db, owner, "상의", "검은색", "N", "CONFIRMED", "Y", "2026-11-01", "   ");
        long wrongCategory = listFixture(db, owner, "하의", "검정", "N", "CONFIRMED", "Y", "2026-11-01", null);
        long custom = listFixture(db, owner, "상의", "사용자색", "N", "CONFIRMED", "Y", "2026-11-01", null);
        listFixture(db, owner, "상의", "블랙", "N", "DRAFT", "Y", "2026-11-03", null);
        listFixture(db, owner, "상의", "블랙", "N", "CONFIRMED", "N", "2026-11-03", null);
        long foreign = listFixture(db, other, "상의", "블랙", "N", "CONFIRMED", "Y", "2026-11-03", null);

        var all = service.list(owner, null, null, null, null);
        assertThat(all.totalCount()).isEqualTo(5);
        assertThat(all.items()).extracting(ClosetItemService.ItemSummary::id)
                .containsExactly("" + newer, "" + custom, "" + wrongCategory, "" + alias, "" + older);
        assertThat(all.items().getFirst().previewUrl()).isEqualTo("/api/closet/preview?id=" + newer);
        assertThat(all.items().getLast().previewUrl()).isNull();
        var filtered = service.list(owner, "상의", "블랙", "N", null);
        assertThat(filtered.totalCount()).isEqualTo(2);
        assertThat(filtered.items()).extracting(ClosetItemService.ItemSummary::id).containsExactly("" + alias, "" + older);
        assertThat(filtered.items().getFirst().previewUrl()).isNull();
        assertThat(service.list(owner, null, "블랙", null, null).totalCount()).isEqualTo(4);
        assertThat(service.list(owner, "상의", null, null, null).totalCount()).isEqualTo(4);
        assertThat(service.list(owner, null, null, "Y", null).items()).extracting(ClosetItemService.ItemSummary::id)
                .containsExactly("" + newer);
        assertThat(service.list(owner, null, null, "N", null).totalCount()).isEqualTo(4);
        assertThat(service.list(owner, "아우터", "블랙", "N", null)).isEqualTo(new ClosetItemService.ItemList(0, List.of()));
        assertThat(service.list(other, "상의", "블랙", "N", null).items()).extracting(ClosetItemService.ItemSummary::id)
                .containsExactly("" + foreign);
        assertThat(service.detail(owner, alias).color()).isEqualTo("검은색");
        assertThat(service.detail(owner, alias).colorHex()).isEqualTo("#aBcDeF");
        assertThat(service.detail(owner, custom).color()).isEqualTo("사용자색");
        assertThat(service.detail(owner, custom).colorHex()).isEqualTo("#aBcDeF");
    }

    private static long listFixture(JdbcTemplate db, long userId, String category, String color, String recommendYn,
            String status, String dispYn, String day, String image) {
        return db.queryForObject("""
                INSERT INTO public.closet_items (user_id, category, color, color_hex, recommend_yn, status, disp_yn, created_at, image_blob)
                VALUES (?, ?, ?, '#aBcDeF', ?, ?, ?, CAST(? AS timestamptz), ?) RETURNING id
                """, Long.class, userId, category, color, recommendYn, status, dispYn, day + " UTC", image);
    }

    private static void checkItemWrites(JdbcTemplate db, ClosetItemRepository items, long owner, long other) throws Exception {
        var service = new ClosetItemServiceImpl(items, blobs());
        var tx = new TransactionTemplate(new DataSourceTransactionManager(db.getDataSource()));
        var json = new JsonMapper();
        String ml = "{\"colors\":[{\"name\":\"검정\",\"rgb\":[0,0,0]}],\"embedding\":[0.25,-0.5]}";
        long clean = items.insertDraft(owner, "기본 이름", "상의", null, "검정", "#000000", List.of("캐주얼"), ml, BLOB);
        long missingColor = items.insertDraft(owner, "기본 이름", "상의", "셔츠", "", null, List.of("캐주얼"), ml, BLOB);
        long hidden = items.insertDraft(owner, "숨긴 의류", "상의", null, "검정", "#000000", List.of(), ml, BLOB);
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", hidden);
        db.update("UPDATE public.closet_items SET tags = ARRAY['old'], memo = 'old', updated_at = '2000-01-01 UTC' WHERE id = ?",
                missingColor);
        var before = db.queryForMap("SELECT * FROM public.closet_items WHERE id = ?", missingColor);
        String rowJson = "SELECT to_jsonb(i)::text FROM public.closet_items i WHERE id = ?";
        String beforeJson = db.queryForObject(rowJson, String.class, missingColor);

        assertThat(items.findImageBlob(owner, clean)).isEmpty();
        assertThat(status(() -> service.detail(owner, clean))).isEqualTo(404);
        assertThat(status(() -> service.delete(owner, clean))).isEqualTo(404);
        assertThat(status(() -> service.delete(owner, hidden))).isEqualTo(404);
        assertThat(status(() -> tx.executeWithoutResult(s -> service.confirm(other, clean, json.readTree("{}"))))).isEqualTo(404);
        assertThat(status(() -> tx.executeWithoutResult(s -> service.confirm(owner, hidden, json.readTree("{}"))))).isEqualTo(404);
        assertThat(status(() -> service.update(owner, clean, json.readTree("{}")))).isEqualTo(404);
        var exclude = json.readTree("{\"recommend_yn\":\"N\"}");
        assertThat(status(() -> service.update(owner, clean, exclude))).isEqualTo(404);
        assertThat(status(() -> tx.executeWithoutResult(s -> service.confirm(owner, missingColor, json.readTree("{\"name\":\"미저장\"}")))))
                .isEqualTo(400);
        assertThat(db.queryForObject(rowJson, String.class, missingColor)).isEqualTo(beforeJson);
        tx.executeWithoutResult(s -> service.confirm(owner, clean, json.readTree("{}")));
        assertThat(db.queryForMap("SELECT color, color_hex FROM public.closet_items WHERE id = ?", clean))
                .containsEntry("color", "블랙").containsEntry("color_hex", "#000000");
        service.update(owner, clean, json.readTree("{\"color\":\"검은색\",\"hex\":\"#aBcDeF\"}"));
        service.update(owner, clean, json.readTree("{\"color\":\"빨간색\"}"));
        assertThat(db.queryForMap("SELECT color, color_hex FROM public.closet_items WHERE id = ?", clean))
                .containsEntry("color", "레드").containsEntry("color_hex", "#aBcDeF");
        assertThat(items.findImageBlob(owner, clean)).contains(promoted(owner, clean));
        assertThat(items.findImageBlob(other, clean)).isEmpty();

        String name = "옷" + "🧥".repeat(49);
        tx.executeWithoutResult(s -> service.confirm(owner, missingColor, json.readTree("""
                {"name":"%s","category":"아우터","sub_category":null,"color":"블루","styles":[],"tags":[],"memo":"","hex":"#00bbff"}
                """.formatted(name))));
        var confirmed = db.queryForMap("SELECT * FROM public.closet_items WHERE id = ?", missingColor);
        assertThat(confirmed).containsEntry("status", "CONFIRMED").containsEntry("name", name).containsEntry("category", "아우터")
                .containsEntry("subcategory", null).containsEntry("color", "데님").containsEntry("memo", "")
                .containsEntry("color_hex", "#00bbff").containsEntry("image_blob", promoted(owner, missingColor))
                .containsEntry("tidy_status", "PENDING").containsEntry("tidy_attempts", 0)
                .containsEntry("meta_json", before.get("meta_json")).containsEntry("created_at", before.get("created_at"));
        assertThat(confirmed.get("updated_at")).isNotEqualTo(before.get("updated_at"));
        assertThat(db.queryForMap("SELECT cardinality(styles) AS styles, cardinality(tags) AS tags FROM public.closet_items WHERE id = ?",
                missingColor)).containsEntry("styles", 0).containsEntry("tags", 0);
        assertThat(status(() -> tx.executeWithoutResult(s -> service.confirm(owner, missingColor, json.readTree("{\"name\":\"retry\"}")))))
                .isEqualTo(404);
        assertThat(status(() -> service.update(other, missingColor, exclude))).isEqualTo(404);
        assertThat(status(() -> service.update(owner, Long.MAX_VALUE, json.readTree("{}")))).isEqualTo(404);
        service.update(owner, missingColor, exclude);
        String excludedJson = db.queryForObject(rowJson, String.class, missingColor);
        service.update(owner, missingColor, json.readTree("{}"));
        assertThat(db.queryForObject(rowJson, String.class, missingColor)).isEqualTo(excludedJson);

        assertThat(race(i -> status(() -> service.update(owner, missingColor, json.readTree(i == 0
                ? "{\"memo\":\"edited\",\"hex\":null}" : "{\"tags\":[\"봄\",\"쉼,표\"]}")))))
                .containsExactly(204, 204);
        var updated = db.queryForMap("SELECT *, tags[2] AS second_tag FROM public.closet_items WHERE id = ?", missingColor);
        assertThat(updated).containsEntry("name", name).containsEntry("color", "데님").containsEntry("memo", "edited")
                .containsEntry("recommend_yn", "N").containsEntry("disp_yn", "Y").containsEntry("second_tag", "쉼,표")
                .containsEntry("color_hex", null).containsEntry("meta_json", before.get("meta_json"));
        assertThat(updated.get("updated_at")).isNotEqualTo(confirmed.get("updated_at"));
        var detail = service.detail(owner, missingColor);
        assertThat(detail.id()).isEqualTo(Long.toString(missingColor));
        assertThat(detail.colorHex()).isNull();
        assertThat(detail.styles()).isEmpty();
        assertThat(detail.tags()).containsExactly("봄", "쉼,표");
        assertThat(detail.recommendYn()).isEqualTo("N");
        assertThat(detail.previewUrl()).isEqualTo("/api/closet/preview?id=" + missingColor);
        assertThat(items.findImageBlob(owner, missingColor)).contains(promoted(owner, missingColor));
        checkTidyQueue(db, items, owner, missingColor);
        var include = json.readTree("{\"recommend_yn\":\"Y\"}");
        service.update(owner, missingColor, include);
        assertThat(db.queryForObject("SELECT recommend_yn FROM public.closet_items WHERE id = ?", String.class, missingColor))
                .isEqualTo("Y");
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", missingColor);
        assertThat(status(() -> service.update(owner, missingColor, exclude))).isEqualTo(404);
        assertThat(items.findImageBlob(owner, missingColor)).isEmpty();

        assertThat(status(() -> service.detail(owner, missingColor))).isEqualTo(404);
        assertThat(status(() -> service.detail(other, clean))).isEqualTo(404);
        assertThat(status(() -> service.detail(owner, Long.MAX_VALUE))).isEqualTo(404);
        assertThat(status(() -> service.delete(other, clean))).isEqualTo(404);
        assertThat(status(() -> service.delete(owner, Long.MAX_VALUE))).isEqualTo(404);
        db.update("UPDATE public.closet_items SET updated_at = '2000-01-01 UTC' WHERE id = ?", clean);
        String otherColumns = "SELECT (to_jsonb(i) - 'updated_at' - 'disp_yn')::text FROM public.closet_items i WHERE id = ?";
        String previous = db.queryForObject(otherColumns, String.class, clean);
        assertThat(race(i -> status(() -> service.delete(owner, clean)))).containsExactlyInAnyOrder(204, 404);
        assertThat(db.queryForObject(otherColumns, String.class, clean)).isEqualTo(previous);
        assertThat(db.queryForObject("""
                SELECT disp_yn = 'N' AND updated_at > '2000-01-01 UTC' FROM public.closet_items WHERE id = ?
                """, Boolean.class, clean)).isTrue();
        assertThat(items.findImageBlob(owner, clean)).isEmpty();
        assertThat(status(() -> service.detail(owner, clean))).isEqualTo(404);
        assertThat(status(() -> service.delete(owner, clean))).isEqualTo(404);

        // 정리 대기 중에 지운 옷은 대기 표시가 내려간다 (작업자는 안 보이는 옷을 가져가지 않아, 안 내리면 PENDING이 남는다)
        long queued = items.insertDraft(owner, "대기 중 삭제", "하의", null, "검정", "#000000", List.of(), ml, BLOB);
        db.update("UPDATE public.closet_items SET status = 'CONFIRMED', tidy_status = 'PENDING' WHERE id = ?", queued);
        service.delete(owner, queued);
        assertThat(db.queryForObject("SELECT tidy_status FROM public.closet_items WHERE id = ?", String.class, queued)).isEqualTo("NONE");
        // 작업자가 이미 가져간(RUNNING) 옷을 지우면: 늦게 끝난 작업의 결과·재시도는 버려지고 NONE으로 남는다
        long taken = items.insertDraft(owner, "처리 중 삭제", "하의", null, "검정", "#000000", List.of(), ml, BLOB);
        var token = db.queryForObject("""
                UPDATE public.closet_items SET status = 'CONFIRMED', tidy_status = 'RUNNING', tidy_attempts = 1,
                    tidy_at = clock_timestamp(), tidy_token = gen_random_uuid() WHERE id = ? RETURNING tidy_token
                """, java.util.UUID.class, taken);
        service.delete(owner, taken);
        assertThat(items.finishTidy(taken, token, true, "items/" + owner + "/tidy/late.webp")).isFalse();
        assertThat(items.retryTidy(taken, token, true)).isFalse();
        assertThat(db.queryForMap("SELECT tidy_status, tidy_blob FROM public.closet_items WHERE id = ?", taken))
                .containsEntry("tidy_status", "NONE").containsEntry("tidy_blob", null);

        long contested = items.insertDraft(owner, "경쟁 확정", "하의", null, "검정", "#000000", List.of(), ml, BLOB);
        var confirmedOnce = race(i -> status(() -> tx.executeWithoutResult(s -> service.confirm(owner, contested,
                json.readTree("{\"memo\":\"confirm-" + i + "\"}")))));
        assertThat(confirmedOnce).containsExactlyInAnyOrder(204, 404);
        assertThat(db.queryForObject("SELECT memo FROM public.closet_items WHERE id = ?", String.class, contested))
                .isEqualTo("confirm-" + confirmedOnce.indexOf(204));
    }

    // 확정 때 ML 임시 크롭을 등록 의류 경로로 복사한 것처럼 동작하는 저장소 (실제 Blob은 ClosetPreviewIntegrationTest)
    private static ClosetPreviewBlobClient blobs() {
        var blobs = mock(ClosetPreviewBlobClient.class);
        when(blobs.isDraftKey(anyString())).thenAnswer(i -> i.<String>getArgument(0).startsWith("closet-drafts/"));
        when(blobs.promoteDraft(anyLong(), anyLong(), anyString()))
                .thenAnswer(i -> java.util.Optional.of(promoted(i.getArgument(0), i.getArgument(1))));
        return blobs;
    }

    private static String promoted(long userId, long itemId) {
        return "items/" + userId + "/" + itemId + ".webp";
    }

    // 정리 대기열: 한 번에 한 서버만 가져가고, 429는 횟수를 돌려주고, 끝나면 미리보기가 정리 사진으로 바뀐다
    private static void checkTidyQueue(JdbcTemplate db, ClosetItemRepository items, long owner, long id) throws Exception {
        db.update("UPDATE public.closet_items SET tidy_status = 'NONE' WHERE tidy_status = 'PENDING' AND id <> ?", id);
        assertThat(race(i -> items.claimTidy(3, 600).isPresent() ? 1 : 0)).containsExactlyInAnyOrder(1, 0);
        var first = db.queryForMap("SELECT tidy_status, tidy_attempts, tidy_token FROM public.closet_items WHERE id = ?", id);
        assertThat(first).containsEntry("tidy_status", "RUNNING").containsEntry("tidy_attempts", 1);
        assertThat(listedTidyStatus(items, owner, id)).isEqualTo("RUNNING"); // 화면이 다시 조회하는 목록도 실제 상태를 읽는다
        var firstToken = (java.util.UUID) first.get("tidy_token");
        assertThat(items.retryTidy(id, java.util.UUID.randomUUID(), true)).isFalse(); // 다른 시도의 토큰은 못 바꿈
        assertThat(items.retryTidy(id, firstToken, true)).isTrue();
        var job = items.claimTidy(3, 600).orElseThrow();
        assertThat(job.id()).isEqualTo(id);
        assertThat(job.imageBlob()).isEqualTo(promoted(owner, id));
        assertThat(job.token()).isNotEqualTo(firstToken);
        assertThat(db.queryForObject("SELECT tidy_attempts FROM public.closet_items WHERE id = ?", Integer.class, id)).isEqualTo(1);
        assertThat(items.claimTidy(3, 600)).isEmpty();

        // A가 멈춘 사이 B가 다시 가져가면, 늦게 끝난 A는 성공이든 실패든 아무것도 바꾸지 못한다
        db.update("UPDATE public.closet_items SET tidy_at = clock_timestamp() - interval '11 minutes' WHERE id = ?", id);
        var b = items.claimTidy(3, 600).orElseThrow();
        assertThat(items.finishTidy(id, job.token(), true, "items/" + owner + "/tidy/a.webp")).isFalse();
        assertThat(items.finishTidy(id, job.token(), false, null)).isFalse();
        assertThat(db.queryForMap("SELECT tidy_status, tidy_blob FROM public.closet_items WHERE id = ?", id))
                .containsEntry("tidy_status", "RUNNING").containsEntry("tidy_blob", null);
        String tidy = "items/" + owner + "/tidy/" + id + "-" + b.token() + ".webp";
        assertThat(items.finishTidy(id, b.token(), true, tidy)).isTrue();
        assertThat(items.findImageBlob(owner, id)).contains(tidy);
        assertThat(items.findDetail(owner, id).orElseThrow().tidyStatus()).isEqualTo("DONE"); // 화면이 정리 상태를 볼 수 있게
        assertThat(listedTidyStatus(items, owner, id)).isEqualTo("DONE");
        assertThat(db.queryForObject("SELECT tidy_token FROM public.closet_items WHERE id = ?", Object.class, id)).isNull();

        db.update("UPDATE public.closet_items SET tidy_status = 'PENDING', tidy_attempts = 3 WHERE id = ?", id);
        assertThat(items.failExhaustedTidy(3, 600)).isEqualTo(1);
        assertThat(items.claimTidy(3, 600)).isEmpty();
        assertThat(items.findImageBlob(owner, id)).contains(promoted(owner, id));
        db.update("UPDATE public.closet_items SET tidy_status = 'DONE', tidy_blob = ? WHERE id = ?", tidy, id);

        // 오래된 임시 등록만 지운다: 새 임시 등록·확정한 옷은 오래돼도 남는다
        long fresh = items.insertDraft(owner, "새 임시", "상의", null, "검정", "#000000", List.of(), "{}", BLOB);
        long stale = items.insertDraft(owner, "오래된 임시", "상의", null, "검정", "#000000", List.of(), "{}", BLOB);
        db.update("UPDATE public.closet_items SET created_at = clock_timestamp() - interval '3 days' WHERE id IN (?, ?)", stale, id);
        int before = db.queryForObject("SELECT count(*) FROM public.closet_items WHERE status = 'DRAFT' AND created_at < clock_timestamp() - interval '2 days'", Integer.class);
        assertThat(items.deleteStaleDrafts(2)).isEqualTo(before);
        assertThat(db.queryForList("SELECT id FROM public.closet_items WHERE id IN (?, ?, ?)", Long.class, fresh, stale, id))
                .containsExactlyInAnyOrder(fresh, id);
    }

    private static String listedTidyStatus(ClosetItemRepository items, long owner, long id) {
        return items.findList(owner, null, List.of(), null, ClosetItemRepository.ListOrder.NEWEST).stream()
                .filter(row -> row.id() == id).findFirst().orElseThrow().tidyStatus();
    }

    private static int status(Runnable action) {
        try {
            action.run();
            return 204;
        } catch (ResponseStatusException ex) {
            return ex.getStatusCode().value();
        }
    }

    private static List<Integer> race(IntUnaryOperator action) throws Exception {
        try (var workers = Executors.newFixedThreadPool(2)) {
            var start = new CyclicBarrier(2);
            var both = IntStream.range(0, 2).mapToObj(i -> workers.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return action.applyAsInt(i);
            })).toList();
            return List.of(both.get(0).get(10, TimeUnit.SECONDS), both.get(1).get(10, TimeUnit.SECONDS));
        }
    }

    @Test
    void migrationsKeepLegacyDataAndRequireExplicitStatus() throws Exception {
        var db = sql("closet_draft_migration_test");
        db.execute("""
                CREATE TABLE public.user_info (
                    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, auth_provider text, provider_user_id text
                );
                CREATE TABLE public.closet_items (
                    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                    user_id bigint NOT NULL REFERENCES public.user_info(id), category text NOT NULL, subcategory text,
                    color text NOT NULL, styles text[] NOT NULL DEFAULT '{}', memo text, meta_json jsonb, image_blob text,
                    created_at timestamptz NOT NULL DEFAULT now()
                );
                """);
        long owner = createUser(db, "migration-owner");
        long id = db.queryForObject("""
                INSERT INTO public.closet_items (user_id, category, color, memo, image_blob, meta_json)
                VALUES (?, '상의', '와인', 'keep this', ?, '{"legacy": true}') RETURNING id
                """, Long.class, owner, LEGACY_KEY);
        db.execute(Files.readString(SQL.resolve("migrations/001_closet_drafts.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/002_drop_closet_items_status_default.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/003_closet_item_color_hex.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/004_closet_item_recommend_yn.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/005_outfit_recs.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/006_outfit_recs_selected_yn.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/007_saved_outfits_and_calendar.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/008_saved_outfit_id.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/009_closet_item_tidy.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/010_outfit_recs_mockups.sql")));
        db.execute(Files.readString(SQL.resolve("migrations/011_outfit_recs_history_details.sql")));
        assertSavedMockupMigration(db, owner, id);
        db.execute(Files.readString(SQL.resolve("migrations/013_community_outfit_requests.sql")));
        assertStatusRequired(db, owner);
        assertThat(db.queryForMap("""
                SELECT status, disp_yn, name, memo, meta_json->>'legacy' AS legacy, user_id, color_hex, recommend_yn
                FROM public.closet_items WHERE id = ?
                """, id)).containsEntry("status", "CONFIRMED").containsEntry("disp_yn", "Y").containsEntry("name", null)
                .containsEntry("memo", "keep this").containsEntry("legacy", "true").containsEntry("user_id", owner)
                .containsEntry("color_hex", null).containsEntry("recommend_yn", "Y");
        assertThat(db.queryForObject("SELECT tidy_status FROM public.closet_items WHERE id = ?", String.class, id)).isEqualTo("NONE");
        var items = new ClosetItemRepository(JdbcClient.create(db));
        assertThat(items.findImageBlob(owner, id)).contains(LEGACY_KEY);
        var service = new ClosetItemServiceImpl(items, blobs());
        assertThat(service.list(owner, "상의", "버건디", "Y", null).items()).extracting(ClosetItemService.ItemSummary::id)
                .containsExactly(Long.toString(id));
        assertThat(db.queryForObject("SELECT color FROM public.closet_items WHERE id = ?", String.class, id))
                .isEqualTo("와인");
        assertConstraints(db, id);
    }

    private static void assertSavedMockupMigration(JdbcTemplate db, long owner, long item) throws Exception {
        String insert = "INSERT INTO public.saved_outfits (user_id) VALUES (?) RETURNING outfit_id";
        long existing = db.queryForObject(insert, Long.class, owner);
        db.update("INSERT INTO public.saved_outfit_items (saved_outfit_id, closet_item_id) VALUES (?, ?)", existing, item);
        db.execute(Files.readString(SQL.resolve("migrations/012_saved_outfits_mockups.sql")));
        long added = db.queryForObject(insert, Long.class, owner);
        assertThat(db.queryForList("SELECT mockups::text FROM public.saved_outfits ORDER BY outfit_id", String.class))
                .containsExactly("[]", "[]");
        assertThatExceptionOfType(DataIntegrityViolationException.class)
                .isThrownBy(() -> db.update("UPDATE public.saved_outfits SET mockups = NULL WHERE outfit_id = ?", added))
                .withMessageContaining("\"mockups\"");
        assertThat(db.queryForList("SELECT closet_item_id FROM public.saved_outfit_items WHERE saved_outfit_id = ?",
                Long.class, existing)).containsExactly(item);
        assertThatExceptionOfType(DataIntegrityViolationException.class)
                .isThrownBy(() -> db.update("DELETE FROM public.closet_items WHERE id = ?", item));
        db.update("DELETE FROM public.saved_outfits WHERE outfit_id = ?", existing);
        assertThat(db.queryForList("SELECT closet_item_id FROM public.saved_outfit_items WHERE saved_outfit_id = ?",
                Long.class, existing)).isEmpty();
    }

    private static void assertStatusRequired(JdbcTemplate db, long owner) {
        assertThatExceptionOfType(DataIntegrityViolationException.class)
                .isThrownBy(() -> db.update("""
                        INSERT INTO public.closet_items (user_id, category, color) VALUES (?, '상의', '네이비')
                        """, owner))
                .withMessageContaining("\"status\"");
    }

    private static void assertConstraints(JdbcTemplate db, long id) {
        for (String update : List.of("disp_yn = 'X'", "disp_yn = NULL", "recommend_yn = 'X'", "recommend_yn = NULL",
                "status = 'HIDDEN'", "name = repeat('🧥', 51)", "tidy_status = 'X'")) {
            assertThatExceptionOfType(DataIntegrityViolationException.class)
                    .isThrownBy(() -> db.update("UPDATE public.closet_items SET " + update + " WHERE id = ?", id));
        }
    }

    private static long createUser(JdbcTemplate db, String sub) {
        return db.queryForObject("INSERT INTO public.user_info (auth_provider, provider_user_id) VALUES ('google', ?) RETURNING id",
                Long.class, sub);
    }

    private static JdbcTemplate sql(String database) {
        int port = Integer.parseInt(System.getenv("CLOSET_DRAFT_TEMP_POSTGRES_PORT"));
        return new JdbcTemplate(new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:" + port + "/" + database + "?sslmode=disable", "closet_test", ""));
    }
}
