package com.clueless.closet.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import com.clueless.closet.repository.SavedOutfitRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Opt in only against the disposable loopback database with schema.sql already applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=",
        "spring.datasource.hikari.data-source-properties.sslmode=disable",
        "spring.datasource.hikari.data-source-properties.sslrootcert=", "spring.sql.init.mode=never",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=",
        "ML_API_URL=", "ML_API_KEY=", "KMA_SERVICE_KEY="
})
@Transactional
class SavedOutfitPostgresIntegrationTest {

    private static final String SAVED = "/api/saved-outfits";
    private static final String CALENDAR = "/api/calendar";
    private static final String LEAP_DAY = "2024-02-29";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final String NEWER = "2026-11-21T09:08:07.123456+09:00";
    private static final String OLDER = "2026-11-20T00:00:00Z";
    private static final String DENIM = "mock:bottom/denim_black";
    private static final String KNIT = "mock:top/knit_black";

    @Autowired
    private JdbcTemplate db;

    @Autowired
    private JsonMapper json;

    @MockitoSpyBean
    private SavedOutfitRepository outfits;

    @MockitoBean
    private MockupCatalog mockups;

    @Autowired
    private com.clueless.closet.repository.CalendarRepository calendarRows;

    private MockMvc mvc;
    private long owner;
    private MockHttpSession member;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        int port = Integer.parseInt(System.getenv("OUTFIT_TEMP_POSTGRES_PORT"));
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:" + port + "/be78_fresh");
    }

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        // 목업 목록은 가짜: 따로 정하지 않은 기본 옷은 실제와 같은 기본값(id로 만든 종류·사진 경로)으로
        org.mockito.Mockito.when(mockups.describe(org.mockito.ArgumentMatchers.anyString()))
                .thenAnswer(i -> new MockupCatalog(null, json).describe(i.getArgument(0)));
        owner = user();
        member = memberSession(owner);
    }

    @Test
    void listsSavedIdsInOrderAndExposesOnlyConfirmedOwnedComposition() throws Exception {
        long other = user();
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", other + "/items/1.webp");
        long coat = item(owner, 1, "코트", "아우터", "CONFIRMED", "Y", owner + "/items/1.webp");
        long hiddenBottom = item(owner, 2, "숨긴 바지", "하의", "CONFIRMED", "N", owner + "/items/2.webp");
        long broken = item(owner, 3, "유효하지 않은 키", "원피스", "CONFIRMED", "Y", owner + "/items/a.webp?sig=raw");
        long top = item(owner, 4, "셔츠", "상의", "CONFIRMED", "Y", "closet-drafts/12345678abcd40128000567890abcdef.webp");
        long blank = item(owner, 5, "이미지 없음", "상의", "CONFIRMED", "Y", " \t");
        long draft = item(owner, 6, "미확정 셔츠", "상의", "DRAFT", "Y", owner + "/drafts/6.webp");
        long wrongOwnerKey = item(owner, 7, "다른 소유자 키", "원피스", "CONFIRMED", "Y", other + "/items/1.webp");
        long first = saved(owner, NEWER, draft, wrongOwnerKey, top, broken, hiddenBottom, coat, foreign, blank);
        long sameTime = saved(owner, NEWER, coat);
        long noVisibleLinks = saved(owner, OLDER, foreign, draft);
        long empty = saved(owner, OLDER);
        saved(other, NEWER, foreign);
        assertThat(first).isGreaterThan(sameTime);
        assertThat(internalId(first)).isLessThan(internalId(sameTime));

        mvc.perform(get(SAVED).session(member).param("user_id", Long.toString(other)))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(content().json("""
                        {"outfits":[
                          {"savedOutfitId":"%d","savedAt":"2026-11-21T00:08:07.123456Z","items":[
                            {"id":"%d","name":"숨긴 바지","category":"하의","previewUrl":null,"mock":false},
                            {"id":"%d","name":"셔츠","category":"상의","previewUrl":"/api/closet/preview?id=%d","mock":false},
                            {"id":"%d","name":"이미지 없음","category":"상의","previewUrl":null,"mock":false},
                            {"id":"%d","name":"코트","category":"아우터","previewUrl":"/api/closet/preview?id=%d","mock":false},
                            {"id":"%d","name":"유효하지 않은 키","category":"원피스","previewUrl":null,"mock":false},
                            {"id":"%d","name":"다른 소유자 키","category":"원피스","previewUrl":null,"mock":false}
                          ]},
                          {"savedOutfitId":"%d","savedAt":"2026-11-21T00:08:07.123456Z","items":[
                            {"id":"%d","name":"코트","category":"아우터","previewUrl":"/api/closet/preview?id=%d","mock":false}
                          ]},
                          {"savedOutfitId":"%d","savedAt":"2026-11-20T00:00:00Z","items":[]},
                          {"savedOutfitId":"%d","savedAt":"2026-11-20T00:00:00Z","items":[]}
                        ]}
                        """.formatted(first, hiddenBottom, top, top, blank, coat, coat, broken, wrongOwnerKey,
                        sameTime, coat, coat, noVisibleLinks, empty), JsonCompareMode.STRICT));
    }

    @Test
    void handlesEmptyListAndRequiresABoundMemberSession() throws Exception {
        long other = user();
        saved(other, NEWER);
        mvc.perform(get(SAVED).session(member).param("user_id", Long.toString(other)))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(content().json("{\"outfits\":[]}", JsonCompareMode.STRICT));
        mvc.perform(get(SAVED).param("user_id", Long.toString(other))).andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")));
        mvc.perform(get(SAVED).session(session("authenticated non-closet principal")))
                .andExpect(status().isUnauthorized()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        mvc.perform(get(SAVED).session(memberSession(0))).andExpect(status().isUnauthorized());
    }

    @Test
    void returnsNoStoreServiceUnavailableWhenReadFails() throws Exception {
        doThrow(new DataAccessResourceFailureException("synthetic")).when(outfits).findAll(owner);
        mvc.perform(get(SAVED).session(member)).andExpect(status().isServiceUnavailable())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andExpect(content().string(""));
    }

    @Test
    void calendarDateWithOnlyDefaultClothesCannotBecomeASavedOutfit() throws Exception {
        // 의도된 동작 (12/3 결정): 캘린더에는 기본 옷만 둘 수 있지만, 내 옷이 한 벌도 없는 날짜는 저장 코디로 못 옮김 → 409
        org.mockito.Mockito.when(mockups.exists(DENIM)).thenReturn(true);
        String token = csrf(member);
        String date = CALENDAR + "/" + LEAP_DAY;
        write(jsonRequest(put(date), "{\"closetItemIds\":[\"%s\"]}".formatted(DENIM)), token).andExpect(status().isNoContent());
        write(jsonRequest(post(SAVED), "{\"calendarDate\":\"%s\"}".formatted(LEAP_DAY)), token).andExpect(status().isConflict());
        assertThat(db.queryForObject("SELECT count(*) FROM public.saved_outfits WHERE user_id = ?", Integer.class, owner)).isZero();
    }

    @Test
    void defaultClothesTravelThroughCalendarAndSavedOutfitsLikeOwnClothes() throws Exception {
        String mock = "mock:bottom/denim_black";
        org.mockito.Mockito.when(mockups.exists(mock)).thenReturn(true);
        org.mockito.Mockito.when(mockups.describe(mock)).thenReturn(
                new MockupCatalog.Mockup(mock, "mockups/v1/bottom/denim_black.webp", "블랙 데님", "하의"));
        long shirt = item(owner, 1, "흰 셔츠", "상의", "CONFIRMED", "Y", null);
        String token = csrf(member);
        String date = CALENDAR + "/" + LEAP_DAY;
        String mockJson = "{\"id\":\"%s\",\"name\":\"블랙 데님\",\"category\":\"하의\",\"previewUrl\":\"/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp\",\"mock\":true}".formatted(mock);

        // 캘린더에 내 옷 + 기본 옷
        write(jsonRequest(put(date), "{\"closetItemIds\":[\"%d\",\"%s\"]}".formatted(shirt, mock)), token).andExpect(status().isNoContent());
        mvc.perform(get(date).session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[
                  {"id":"%d","name":"흰 셔츠","category":"상의","previewUrl":null}, %s ]}
                """.formatted(shirt, mockJson), JsonCompareMode.STRICT));
        // 한 달 보기: 내 옷 사진이 없으면 기본 옷 사진
        mvc.perform(get(CALENDAR).param("month", "2024-02").session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.days[0].previewUrl").value("/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp"));

        // 캘린더 → 저장 코디로 복사
        String created = write(jsonRequest(post(SAVED), "{\"calendarDate\":\"2024-02-29\"}"), token)
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String savedId = json.readTree(created).get("savedOutfitId").stringValue();
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"outfits":[{"savedOutfitId":"%s","items":[
                  {"id":"%d","name":"흰 셔츠","category":"상의","previewUrl":null}, %s ]}]}
                """.formatted(savedId, shirt, mockJson), JsonCompareMode.LENIENT));

        // 저장 코디(내 옷 + 기본 옷 스냅샷)를 다른 날에 배정 → 그 날 캘린더에도 기본 옷이 같이
        write(jsonRequest(put(CALENDAR + "/2024-03-01"), "{\"savedOutfitId\":\"%s\"}".formatted(savedId)), token).andExpect(status().isNoContent());
        mvc.perform(get(CALENDAR + "/2024-03-01").session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-03-01","items":[{"id":"%d","name":"흰 셔츠","category":"상의","previewUrl":null}, %s ]}
                """.formatted(shirt, mockJson), JsonCompareMode.LENIENT));
        // 저장 코디 바꾸기는 #207대로 내 옷만 (기본 옷 id는 400), 기본 옷은 그대로
        write(jsonRequest(put(SAVED + "/" + savedId), "{\"closetItemIds\":[\"%s\"]}".formatted(mock)), token).andExpect(status().isBadRequest());

        // 목록에 없는 기본 옷·같은 기본 옷 두 번은 거절, 아무것도 안 바뀜
        write(jsonRequest(put(date), "{\"closetItemIds\":[\"mock:bottom/skirt_black\"]}"), token).andExpect(status().isNotFound());
        write(jsonRequest(put(date), "{\"closetItemIds\":[\"%s\",\"%s\"]}".formatted(mock, mock)), token).andExpect(status().isBadRequest());
        // 없는 기본 옷을 두 번: 중복(400)이 없는 옷(404)보다 먼저
        String twice = "{\"closetItemIds\":[\"mock:bottom/skirt_black\",\"mock:bottom/skirt_black\"]}";
        write(jsonRequest(put(date), twice), token).andExpect(status().isBadRequest());
        // 날짜 상세는 내 옷과 기본 옷을 한 번의 조회로 읽는다 (모든 행에 같은 구성)
        assertThat(calendarRows.findDate(owner, LocalDate.parse(LEAP_DAY))).isNotEmpty()
                .allSatisfy(row -> assertThat(row.mockups()).containsExactly(mock));
        assertThat(db.queryForObject("SELECT mockups::text FROM public.outfit_calendar WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'Y'",
                String.class, owner, LocalDate.parse(LEAP_DAY))).isEqualTo("[\"" + mock + "\"]");
    }

    @Test
    void returnedSavedOutfitIdCanBeUsedInCalendarPut() throws Exception {
        long item = item(owner, 1, "이미지 없는 셔츠", "상의", "CONFIRMED", "Y", null);
        long saved = saved(owner, NEWER, item);
        String response = mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(response).get("outfits").get(0).get("savedOutfitId").stringValue();
        assertThat(id).isEqualTo(Long.toString(saved));
        long internalId = internalId(saved);
        assertThat(internalId).isNotEqualTo(saved);

        String token = csrf(member);
        String date = CALENDAR + "/" + LEAP_DAY;
        write(jsonRequest(put(date), "{\"savedOutfitId\":\"%d\"}".formatted(internalId)), token)
                .andExpect(status().isNotFound());
        mvc.perform(get(date).session(member)).andExpect(status().isNotFound());
        write(jsonRequest(put(date), json.writeValueAsString(Map.of("savedOutfitId", id))), token)
                .andExpect(status().isNoContent());
        mvc.perform(get(date).session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[
                  {"id":"%d","name":"이미지 없는 셔츠","category":"상의","previewUrl":null}
                ]}
                """.formatted(item), JsonCompareMode.STRICT));
    }

    @Test
    void postCopiesTheEntireActiveOwnedCompositionAndRejectsAnIdenticalSnapshot() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long hidden = item(owner, 2, "숨긴 바지", "하의", "CONFIRMED", "N", owner + "/items/2.webp");
        long coat = item(owner, 3, "코트", "아우터", "CONFIRMED", "Y", null);
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        long active = calendar(owner, LEAP_DAY, "Y", coat, hidden, top);
        calendar(owner, LEAP_DAY, "N", top);
        calendar(other, LEAP_DAY, "Y", foreign);
        String token = csrf(member);

        // Use a range disjoint from fixtures in other tests; RESTART rolls back with this test.
        db.execute("ALTER SEQUENCE public.saved_outfits_outfit_id_seq RESTART WITH 36028797018963968");
        long first = create(LEAP_DAY, token);
        write(postRequest(dateBody(LEAP_DAY)), token).andExpect(status().isConflict()).andExpect(content().string(""));
        assertThat(first).isEqualTo(36_028_797_018_963_968L);
        assertThat(savedIds()).containsExactly(first);
        assertThat(savedItems(first)).containsExactlyInAnyOrder(top, hidden, coat);
        assertThat(calendarItems(active)).containsExactlyInAnyOrder(top, hidden, coat);

        mvc.perform(jsonRequest(put(CALENDAR + "/" + LEAP_DAY), itemIds(Long.toString(coat)))
                .session(member).header(CSRF, token)).andExpect(status().isNoContent());
        assertThat(calendarItems(active)).containsExactly(coat);
        long second = create(LEAP_DAY, token);
        assertThat(second).isEqualTo(first + 1);
        assertThat(savedIds()).containsExactlyInAnyOrder(first, second);
        assertThat(savedItems(second)).containsExactly(coat);
        for (long id : List.of(first, second)) {
            long internalId = internalId(id);
            assertThat(internalId).isNotIn(first, second);
            assertThat(savedItems(internalId)).isEmpty();
        }
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.outfits.length()").value(2))
                .andExpect(jsonPath("$.outfits[0].savedOutfitId").value(Long.toString(second)))
                .andExpect(jsonPath("$.outfits[1].savedOutfitId").value(Long.toString(first)))
                .andExpect(jsonPath("$.outfits[0].items.length()").value(1))
                .andExpect(jsonPath("$.outfits[0].items[0].id").value(Long.toString(coat)))
                .andExpect(jsonPath("$.outfits[1].items.length()").value(3))
                .andExpect(jsonPath("$.outfits[1].items[0].id").value(Long.toString(top)))
                .andExpect(jsonPath("$.outfits[1].items[1].id").value(Long.toString(hidden)))
                .andExpect(jsonPath("$.outfits[1].items[2].id").value(Long.toString(coat)))
                .andExpect(jsonPath("$.outfits[1].items[1].previewUrl").value(nullValue()));
    }

    @Test
    void postFromRecommendationSavesOnlyVisibleOwnedClothesWithoutSelectingOrChangingCalendar() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long coat = item(owner, 2, "코트", "아우터", "CONFIRMED", "Y", null);
        long hidden = item(owner, 3, "삭제한 바지", "하의", "CONFIRMED", "Y", null);
        long draft = item(owner, 4, "미확정 옷", "상의", "DRAFT", "Y", null);
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        db.update("UPDATE public.closet_items SET recommend_yn = 'N' WHERE id = ?", coat);
        var start = kstDayStart();
        var requestId = recommendation(owner, start, "N", coat, foreign, hidden, top, draft);
        recommendation(owner, start, "Y", hidden);
        assertThat(db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", hidden)).isEqualTo(1);
        long active = calendar(owner, start.atZoneSameInstant(ZoneId.of("Asia/Seoul")).toLocalDate().toString(), "Y", hidden);
        long savedWithHidden = saved(owner, OLDER, top, coat, hidden);
        var calendarBefore = db.queryForList("SELECT * FROM public.outfit_calendar WHERE user_id = ?", owner);
        var recsBefore = db.queryForList("SELECT * FROM public.outfit_recs WHERE user_id = ? ORDER BY request_id", owner);
        String token = csrf(member);

        long first = createFromBody(requestBody(requestId), token);
        write(postRequest(requestBody(requestId)), token).andExpect(status().isConflict());
        assertThat(savedIds()).containsExactlyInAnyOrder(first, savedWithHidden);
        assertThat(savedItems(first)).containsExactlyInAnyOrder(top, coat);
        assertThat(savedMockups(first)).isEqualTo("[]");
        assertThat(savedItems(savedWithHidden)).containsExactlyInAnyOrder(top, coat, hidden);
        assertThat(savedMockups(savedWithHidden)).isEqualTo("[]");
        assertThat(db.queryForList("SELECT * FROM public.outfit_recs WHERE user_id = ? ORDER BY request_id", owner))
                .isEqualTo(recsBefore);
        assertThat(db.queryForList("SELECT * FROM public.outfit_calendar WHERE user_id = ?", owner)).isEqualTo(calendarBefore);
        assertThat(calendarItems(active)).containsExactly(hidden);
    }

    @Test
    void legacyRecommendationMockupsRoundTripAndMatchSnapshotDuplicates() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        var legacy = recommendation(owner, start, "N", top);
        db.update("UPDATE public.outfit_recs SET mockups = CAST(? AS jsonb) WHERE request_id = ?",
                json.writeValueAsString(List.of(KNIT)), legacy);
        String token = csrf(member);

        long saved = createFromBody(requestBody(legacy), token);
        assertThat(savedItems(saved)).containsExactly(top);
        assertThat(json.readTree(savedMockups(saved))).isEqualTo(json.readTree("""
                [{"id":"mock:top/knit_black","key":"mockups/v1/top/knit_black.webp","name":"블랙 knit","category":"상의"}]
                """));
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.outfits[0].savedOutfitId").value(Long.toString(saved)))
                .andExpect(content().json("""
                        {"outfits":[{"items":[{"id":"%d","mock":false},
                          {"id":"mock:top/knit_black","name":"블랙 knit","category":"상의","mock":true,
                           "previewUrl":"/api/closet/mockup?key=mockups/v1/top/knit_black.webp"}]}]}
                        """.formatted(top)));
        write(postRequest(requestBody(legacy)), token).andExpect(status().isConflict());
        var sameComposition = recommendationWithMockups(start, "v27", List.of(KNIT), top);
        write(postRequest(requestBody(sameComposition)), token).andExpect(status().isConflict());
        long realOnly = createFromBody(requestBody(recommendation(owner, start, "N", top)), token);
        assertThat(savedMockups(realOnly)).isEqualTo("[]");
        assertThat(savedIds()).containsExactlyInAnyOrder(saved, realOnly);
    }

    @Test
    void recommendationMockupsRoundTripAndDuplicatesCompareOnlyIdSets() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long coat = item(owner, 2, "코트", "아우터", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        var both = recommendationWithMockups(start, "v27", List.of(DENIM, KNIT), top, coat);
        // Recommendation persistence writes mock IDs from a map, not from history order.
        db.update("UPDATE public.outfit_recs SET mockups = CAST(? AS jsonb) WHERE request_id = ?",
                json.writeValueAsString(List.of(KNIT, DENIM)), both);
        var sameIds = recommendationWithMockups(start, "v1", List.of(KNIT, DENIM), coat, top);
        var subset = recommendationWithMockups(start, "v27", List.of(DENIM), top, coat);
        String token = csrf(member);

        long withBoth = createFromBody(requestBody(both), token);
        write(postRequest(requestBody(sameIds)), token).andExpect(status().isConflict());
        long withOne = createFromBody(requestBody(subset), token);
        assertThat(savedItems(withBoth)).containsExactlyInAnyOrder(top, coat);
        assertThat(savedItems(withOne)).containsExactlyInAnyOrder(top, coat);
        assertThat(json.readTree(savedMockups(withBoth))).isEqualTo(json.readTree("""
                [{"id":"mock:bottom/denim_black","key":"mockups/v27/bottom/denim_black.webp","name":"블랙 데님","category":"하의"},
                 {"id":"mock:top/knit_black","key":"mockups/v27/top/knit_black.webp","name":"블랙 니트","category":"상의"}]
                """));
        // Saved composition must no longer depend on the source recommendation.
        db.update("UPDATE public.outfit_recs SET history_details = NULL WHERE request_id = ?", both);
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andExpect(content().json("""
                        {"outfits":[
                         {"savedOutfitId":"%d","items":[{"id":"%d","mock":false},{"id":"%d","mock":false},
                          {"id":"mock:bottom/denim_black","mock":true}]},
                         {"savedOutfitId":"%d","items":[{"id":"%d","mock":false},{"id":"%d","mock":false},
                          {"id":"mock:bottom/denim_black","name":"블랙 데님","category":"하의","mock":true,
                           "previewUrl":"/api/closet/mockup?key=mockups/v27/bottom/denim_black.webp"},
                          {"id":"mock:top/knit_black","mock":true}]}]}
                        """.formatted(withOne, top, coat, withBoth, top, coat)));
    }

    @Test
    void putKeepsMockupsAndCalendarCarriesThemBothWays() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long coat = item(owner, 2, "코트", "아우터", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        String token = csrf(member);
        long target = createFromBody(requestBody(recommendationWithMockups(start, "v27", List.of(DENIM), top)), token);
        long differentMock = createFromBody(requestBody(recommendationWithMockups(start, "v1", List.of(KNIT), coat)), token);
        long sameMock = createFromBody(requestBody(recommendationWithMockups(start, "v1", List.of(DENIM), top, coat)), token);
        String snapshot = savedMockups(target);
        write(putRequest(target, itemIds(Long.toString(coat))), token).andExpect(status().isNoContent());
        write(putRequest(target, itemIds("%d,%d".formatted(coat, top))), token).andExpect(status().isConflict());
        assertThat(savedItems(target)).containsExactly(coat);
        assertThat(savedMockups(target)).isEqualTo(snapshot);
        assertThat(savedItems(differentMock)).containsExactly(coat);
        assertThat(savedItems(sameMock)).containsExactlyInAnyOrder(top, coat);

        // #186: 저장 코디를 캘린더에 배정하면 기본 옷도 같이, 그 캘린더를 다시 저장하면 기본 옷도 스냅샷으로
        org.mockito.Mockito.when(mockups.describe(DENIM)).thenReturn(
                new MockupCatalog.Mockup(DENIM, "mockups/v1/bottom/denim_black.webp", "블랙 데님", "하의"));
        String date = CALENDAR + "/" + LEAP_DAY;
        write(jsonRequest(put(date), "{\"savedOutfitId\":\"%d\"}".formatted(target)), token).andExpect(status().isNoContent());
        mvc.perform(get(date).session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[{"id":"%d","name":"코트","category":"아우터","previewUrl":null},
                  {"id":"%s","name":"블랙 데님","category":"하의","previewUrl":"/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp","mock":true}]}
                """.formatted(coat, DENIM), JsonCompareMode.STRICT));
        // 그 캘린더는 기본 옷까지 target과 같은 구성(코트 + 데님)이라 다시 저장하면 중복 409 (캘린더 → 저장의 기본 옷 스냅샷은 defaultClothesTravel… 테스트)
        write(postRequest(dateBody(LEAP_DAY)), token).andExpect(status().isConflict());
    }

    @Test
    void rejectsAnInvalidSnapshotAndStillRequiresAtLeastOneRealItem() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        var mockOnly = recommendationWithMockups(start, "v27", List.of(DENIM));
        var legacyMockOnly = recommendation(owner, start, "N");
        var unsafeLegacy = recommendation(owner, start, "N", top);
        db.update("UPDATE public.outfit_recs SET mockups = CAST(? AS jsonb) WHERE request_id = ?",
                json.writeValueAsString(List.of(DENIM)), legacyMockOnly);
        db.update("UPDATE public.outfit_recs SET mockups = CAST(? AS jsonb) WHERE request_id = ?",
                json.writeValueAsString(List.of("mock:top/knit_black.webp&sig=synthetic")), unsafeLegacy);
        var unsafe = recommendationWithMockups(start, "v27", List.of(DENIM), top);
        db.update("""
                UPDATE public.outfit_recs SET history_details = jsonb_set(history_details,
                    ARRAY['mocks', ?, 'preview_url'], to_jsonb(CAST(? AS text))) WHERE request_id = ?
                """, DENIM, "/api/closet/mockup?key=mockups/v27/bottom/denim_black.webp&sig=synthetic", unsafe);
        String token = csrf(member);
        write(postRequest(requestBody(mockOnly)), token).andExpect(status().isConflict());
        write(postRequest(requestBody(legacyMockOnly)), token).andExpect(status().isConflict());
        write(postRequest(requestBody(unsafe)), token).andExpect(status().isServiceUnavailable());
        write(postRequest(requestBody(unsafeLegacy)), token).andExpect(status().isServiceUnavailable());
        assertThat(savedIds()).isEmpty();
    }

    @Test
    void rejectsInconsistentRecommendationMockupIdsInsteadOfSavingAnIncompleteOutfit() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        var missingDetail = recommendationWithMockups(start, "v27", List.of(), top);
        db.update("UPDATE public.outfit_recs SET mockups = '[\"mock:top/knit_black\"]'::jsonb WHERE request_id = ?", missingDetail);
        var extraDetail = recommendationWithMockups(start, "v27", List.of(KNIT), top);
        db.update("UPDATE public.outfit_recs SET mockups = '[]'::jsonb WHERE request_id = ?", extraDetail);
        var missingMockInOrder = recommendationWithMockups(start, "v27", List.of(), top);
        db.update("""
                UPDATE public.outfit_recs SET history_details = jsonb_set(history_details,
                    '{order,1}', to_jsonb(CAST(? AS text))) WHERE request_id = ?
                """, KNIT, missingMockInOrder);
        String token = csrf(member);

        for (var requestId : List.of(missingDetail, extraDetail, missingMockInOrder)) {
            write(postRequest(requestBody(requestId)), token).andExpect(status().isServiceUnavailable());
        }
        assertThat(savedIds()).isEmpty();
    }

    @Test
    void postComparesExactSetsAcrossBothSourcesAndOnlyWithinTheMember() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long bottom = item(owner, 2, "바지", "하의", "CONFIRMED", "Y", null);
        long coat = item(owner, 3, "코트", "아우터", "CONFIRMED", "Y", null);
        long hidden = item(owner, 4, "숨긴 옷", "상의", "CONFIRMED", "N", null);
        // Legacy links can refer to another member's items; the parent determines the duplicate scope.
        long foreignSaved = saved(user(), NEWER, bottom, top);
        calendar(owner, LEAP_DAY, "Y", top, bottom);
        calendar(owner, "2024-03-01", "Y", coat, top);
        calendar(owner, "2024-03-02", "Y", coat, bottom, top);
        var start = kstDayStart();
        var sameAfterFiltering = recommendation(owner, start, "N", hidden, bottom, top);
        var subset = recommendation(owner, start, "N", hidden, top);
        var overlap = recommendation(owner, start, "N", top, coat);
        String token = csrf(member);

        long first = create(LEAP_DAY, token);
        write(postRequest(requestBody(sameAfterFiltering)), token).andExpect(status().isConflict());
        long justTop = createFromBody(requestBody(subset), token);
        long topAndCoat = createFromBody(requestBody(overlap), token);
        write(postRequest(dateBody("2024-03-01")), token).andExpect(status().isConflict());
        long allThree = create("2024-03-02", token);
        assertThat(savedIds()).containsExactlyInAnyOrder(first, justTop, topAndCoat, allThree);
        assertThat(savedItems(justTop)).containsExactly(top);
        assertThat(savedItems(allThree)).containsExactlyInAnyOrder(top, bottom, coat);
        assertThat(savedItems(foreignSaved)).containsExactlyInAnyOrder(top, bottom);
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void concurrentPostsFromDifferentSourcesCreateOnlyOneSnapshot() throws Exception {
        try {
            long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
            long bottom = item(owner, 2, "바지", "하의", "CONFIRMED", "Y", null);
            calendar(owner, LEAP_DAY, "Y", top, bottom);
            var requestId = recommendation(owner, kstDayStart(), "N", bottom, top);
            var otherSession = memberSession(owner);
            String calendarToken = csrf(member);
            String recommendationToken = csrf(otherSession);
            var start = new CyclicBarrier(2);
            try (var workers = Executors.newFixedThreadPool(2)) {
                var calendarSave = workers.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return write(postRequest(dateBody(LEAP_DAY)), calendarToken).andReturn().getResponse().getStatus();
                });
                var recommendationSave = workers.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return mvc.perform(postRequest(requestBody(requestId)).session(otherSession).header(CSRF, recommendationToken))
                            .andReturn().getResponse().getStatus();
                });
                assertThat(List.of(calendarSave.get(10, TimeUnit.SECONDS), recommendationSave.get(10, TimeUnit.SECONDS)))
                        .containsExactlyInAnyOrder(201, 409);
            }
            assertThat(savedIds()).singleElement().satisfies(id -> assertThat(savedItems(id)).containsExactlyInAnyOrder(top, bottom));
        } finally {
            deleteCommittedFixtures();
        }
    }

    @Test
    void postFromRecommendationRejectsMissingForeignNonTodayAndUnsaveableRecommendations() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long hidden = item(owner, 2, "숨긴 바지", "하의", "CONFIRMED", "N", null);
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        var start = kstDayStart();
        var lastKstDay = start.minusNanos(1_000);
        String token = csrf(member);
        for (var missing : List.of(UUID.randomUUID(), recommendation(other, start, "N", foreign),
                recommendation(other, lastKstDay, "N", foreign))) {
            write(postRequest(requestBody(missing)), token).andExpect(status().isNotFound());
        }
        for (var conflict : List.of(recommendation(owner, lastKstDay, "N", top),
                recommendation(owner, start.plusDays(1), "N", top), recommendation(owner, start, "N"),
                recommendation(owner, start, "N", hidden, foreign))) {
            write(postRequest(requestBody(conflict)), token).andExpect(status().isConflict());
        }
        assertThat(savedIds()).isEmpty();
    }

    @Test
    void postRejectsUnavailableDatesAndIncompleteCompositionsWithoutSavingAnything() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long draft = item(owner, 2, "미확정 옷", "상의", "DRAFT", "Y", null);
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        calendar(owner, "2024-02-02", "N", top);
        calendar(other, "2024-02-03", "Y", foreign);
        calendar(owner, "2024-02-04", "Y");
        calendar(owner, "2024-02-05", "Y", top, foreign);
        calendar(owner, "2024-02-06", "Y", top, draft);
        String token = csrf(member);

        for (String unavailable : List.of("2024-02-01", "2024-02-02", "2024-02-03")) {
            write(postRequest(dateBody(unavailable)), token).andExpect(status().isNotFound());
        }
        for (String incomplete : List.of("2024-02-04", "2024-02-05", "2024-02-06")) {
            write(postRequest(dateBody(incomplete)), token).andExpect(status().isConflict());
        }
        assertThat(savedIds()).isEmpty();
    }

    @Test
    void putAndDeleteAffectOnlyTheTargetAndDoNotChangeCalendarOrRecommendationQuota() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long hidden = item(owner, 2, "숨긴 바지", "하의", "CONFIRMED", "N", null);
        long coat = itemWithId(owner, Long.MAX_VALUE, "코트", "아우터", "CONFIRMED", "Y", null);
        var recommendation = UUID.randomUUID();
        db.update("INSERT INTO public.outfit_recs (request_id, user_id, selected_yn) VALUES (?, ?, 'Y')", recommendation, owner);
        db.update("INSERT INTO public.outfit_recs_items (request_id, closet_item_id) VALUES (?, ?)", recommendation, top);
        // The daily limit counts today's rows in outfit_recs, regardless of selection or saved-outfit count.
        for (int i = 1; i < 5; i++) {
            db.update("INSERT INTO public.outfit_recs (request_id, user_id) VALUES (?, ?)", UUID.randomUUID(), owner);
        }
        var recommendations = db.queryForList("SELECT * FROM public.outfit_recs WHERE user_id = ? ORDER BY request_id", owner);
        long target = saved(owner, NEWER, top, hidden);
        long original = saved(owner, OLDER, top, hidden);
        long other = user();
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        long foreignSaved = saved(other, NEWER, foreign);
        long targetInternalId = internalId(target);
        assertThat(targetInternalId).isNotIn(target, original, foreignSaved);
        String token = csrf(member);
        write(putRequest(targetInternalId, itemIds(Long.toString(coat))), token).andExpect(status().isNotFound());
        write(delete(SAVED + "/{id}", targetInternalId), token).andExpect(status().isNotFound());
        assertThat(savedItems(target)).containsExactlyInAnyOrder(top, hidden);
        mvc.perform(jsonRequest(put(CALENDAR + "/" + LEAP_DAY), "{\"savedOutfitId\":\"%d\"}".formatted(target))
                .session(member).header(CSRF, token)).andExpect(status().isNoContent());
        String calendarBefore = mvc.perform(get(CALENDAR + "/" + LEAP_DAY).session(member)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        write(putRequest(target, itemIds("%d,\"%d\"".formatted(hidden, coat))), token)
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(savedIds()).containsExactlyInAnyOrder(target, original);
        assertThat(savedItems(target)).containsExactlyInAnyOrder(hidden, coat);
        assertThat(internalId(target)).isEqualTo(targetInternalId);
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.outfits[0].savedOutfitId").value(Long.toString(target)))
                .andExpect(jsonPath("$.outfits[0].savedAt").value("2026-11-21T00:08:07.123456Z"))
                .andExpect(jsonPath("$.outfits.length()").value(2))
                .andExpect(jsonPath("$.outfits[0].items.length()").value(2))
                .andExpect(jsonPath("$.outfits[0].items[0].id").value(Long.toString(hidden)))
                .andExpect(jsonPath("$.outfits[0].items[1].id").value(Long.toString(coat)));
        mvc.perform(get(CALENDAR + "/" + LEAP_DAY).session(member)).andExpect(status().isOk())
                .andExpect(content().json(calendarBefore, JsonCompareMode.STRICT));

        write(delete(SAVED + "/{id}", target), token).andExpect(status().isNoContent()).andExpect(content().string(""));
        write(delete(SAVED + "/{id}", target), token).andExpect(status().isNotFound());
        mvc.perform(get(SAVED).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.outfits.length()").value(1))
                .andExpect(jsonPath("$.outfits[0].savedOutfitId").value(Long.toString(original)))
                .andExpect(jsonPath("$.outfits[0].items.length()").value(2))
                .andExpect(jsonPath("$.outfits[0].items[0].id").value(Long.toString(top)))
                .andExpect(jsonPath("$.outfits[0].items[1].id").value(Long.toString(hidden)));
        mvc.perform(get(CALENDAR + "/" + LEAP_DAY).session(member)).andExpect(status().isOk())
                .andExpect(content().json(calendarBefore, JsonCompareMode.STRICT));
        assertThat(savedIds()).containsExactly(original);
        assertThat(savedItems(target)).isEmpty();
        assertThat(savedItems(original)).containsExactlyInAnyOrder(top, hidden);
        assertThat(savedItems(foreignSaved)).containsExactly(foreign);
        assertThat(db.queryForList("SELECT closet_item_id FROM public.outfit_recs_items WHERE request_id = ?",
                Long.class, recommendation)).containsExactly(top);
        assertThat(db.queryForList("SELECT * FROM public.outfit_recs WHERE user_id = ? ORDER BY request_id", owner))
                .isEqualTo(recommendations);
        assertThat(db.queryForList("SELECT id FROM public.closet_items WHERE user_id = ?", Long.class, owner))
                .containsExactlyInAnyOrder(top, hidden, coat);
    }

    @Test
    void deletingAParentRowCascadesOnlyItsOutfitIdLinks() {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long target = saved(owner, NEWER, top);
        long sibling = saved(owner, OLDER, top);
        assertThat(savedItems(target)).containsExactly(top);

        assertThat(db.update("DELETE FROM public.saved_outfits WHERE outfit_id = ?", target)).isEqualTo(1);

        assertThat(savedItems(target)).isEmpty();
        assertThat(savedItems(sibling)).containsExactly(top);
    }

    @Test
    void putRejectsADuplicateChangeButAllowsAnUnchangedLegacyDuplicate() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long bottom = item(owner, 2, "바지", "하의", "CONFIRMED", "Y", null);
        long coat = item(owner, 3, "코트", "아우터", "CONFIRMED", "Y", null);
        long target = saved(owner, NEWER, top, bottom);
        long legacyDuplicate = saved(owner, OLDER, bottom, top);
        long candidate = saved(owner, OLDER, coat);
        long foreignSaved = saved(user(), NEWER, top, coat);
        String token = csrf(member);
        var sameIds = itemIds("%d,%d".formatted(bottom, top));

        write(putRequest(target, sameIds), token).andExpect(status().isNoContent());
        write(putRequest(candidate, sameIds), token).andExpect(status().isConflict());
        assertThat(savedItems(target)).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedItems(legacyDuplicate)).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedItems(candidate)).containsExactly(coat);

        write(putRequest(candidate, itemIds("%d,%d".formatted(coat, top))), token).andExpect(status().isNoContent());
        assertThat(savedItems(candidate)).containsExactlyInAnyOrder(top, coat);
        assertThat(savedItems(foreignSaved)).containsExactlyInAnyOrder(top, coat);
        assertThat(savedIds()).containsExactlyInAnyOrder(target, legacyDuplicate, candidate);
    }

    @Test
    void putRejectsUnavailableItemsWithoutChangingTheSnapshotAndWritesCannotTargetForeignIds() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long hidden = item(owner, 2, "숨긴 바지", "하의", "CONFIRMED", "N", null);
        long draft = item(owner, 3, "미확정 옷", "상의", "DRAFT", "Y", null);
        long newlyHidden = item(owner, 4, "다른 저장의 숨긴 옷", "상의", "CONFIRMED", "N", null);
        long foreign = item(other, 1, "타인 옷", "상의", "CONFIRMED", "Y", null);
        long target = saved(owner, NEWER, top, hidden);
        long sibling = saved(owner, OLDER, newlyHidden);
        long foreignSaved = saved(other, NEWER, foreign);
        String token = csrf(member);

        for (long rejected : List.of(foreign, draft, newlyHidden, Long.MAX_VALUE)) {
            write(putRequest(target, itemIds("%d,%d".formatted(top, rejected))), token).andExpect(status().isNotFound());
            assertThat(savedItems(target)).containsExactlyInAnyOrder(top, hidden);
        }
        for (long unavailable : List.of(foreignSaved, Long.MAX_VALUE)) {
            write(putRequest(unavailable, itemIds(Long.toString(top))), token).andExpect(status().isNotFound());
            write(delete(SAVED + "/{id}", unavailable), token).andExpect(status().isNotFound());
        }
        write(putRequest(target, itemIds(Long.toString(top))), token).andExpect(status().isNoContent());
        write(putRequest(target, itemIds(Long.toString(hidden))), token).andExpect(status().isNotFound());
        assertThat(savedItems(target)).containsExactly(top);
        assertThat(savedItems(sibling)).containsExactly(newlyHidden);
        assertThat(savedItems(foreignSaved)).containsExactly(foreign);
        assertThat(savedIds()).containsExactlyInAnyOrder(target, sibling);
    }

    @Test
    void writesRequireAMemberSessionAndItsCsrfToken() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        long replacement = item(owner, 2, "바지", "하의", "CONFIRMED", "Y", null);
        calendar(owner, LEAP_DAY, "Y", top);
        long target = saved(owner, NEWER, top);
        var otherSession = memberSession(user());
        String otherToken = csrf(otherSession);
        String memberToken = csrf(member);
        var nonMember = memberSession(owner);
        String nonMemberToken = csrf(nonMember);
        nonMember.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,
                session("authenticated non-closet principal").getAttribute(
                        HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY));
        var signedOut = memberSession(owner);
        String signedOutToken = csrf(signedOut);
        signedOut.removeAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);

        var requestId = recommendation(owner, kstDayStart(), "N", top);
        List<Supplier<MockHttpServletRequestBuilder>> requests = List.of(
                () -> postRequest(dateBody(LEAP_DAY)),
                () -> postRequest(requestBody(requestId)),
                () -> putRequest(target, itemIds(Long.toString(replacement))),
                () -> delete(SAVED + "/{id}", target));
        for (var request : requests) {
            mvc.perform(request.get().session(member)).andExpect(status().isForbidden());
            write(request.get(), otherToken).andExpect(status().isForbidden());
            mvc.perform(request.get().session(nonMember).header(CSRF, nonMemberToken)).andExpect(status().isUnauthorized());
            mvc.perform(request.get().session(signedOut).header(CSRF, signedOutToken)).andExpect(status().isUnauthorized());
        }
        assertThat(memberToken).isNotEqualTo(otherToken);
        assertThat(savedIds()).containsExactly(target);
        assertThat(savedItems(target)).containsExactly(top);
    }

    @Test
    void writesRejectInvalidDatesBodiesAndBigintIdsWithoutChanges() throws Exception {
        long top = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
        calendar(owner, LEAP_DAY, "Y", top);
        long target = saved(owner, NEWER, top);
        String token = csrf(member);
        for (String date : List.of("2024-2-29", "2023-02-29", "2024-02-30", "0000-02-29", "2024-02-29 ")) {
            write(postRequest(dateBody(date)), token).andExpect(status().isBadRequest());
        }
        for (String invalid : List.of("", "[]", "{}", "{\"calendarDate\":null}", "{\"calendarDate\":20240229}",
                "{\"calendarDate\":\"2024-02-29\",\"user_id\":1}",
                "{\"calendarDate\":\"2024-02-29\",\"calendarDate\":\"2024-02-29\"}", dateBody(LEAP_DAY) + "{}")) {
            write(postRequest(invalid), token).andExpect(status().isBadRequest());
        }
        String uuid = UUID.randomUUID().toString();
        for (String invalid : List.of("{\"requestId\":null}", "{\"requestId\":123}", "{\"requestId\":\"1-2-3-4-5\"}",
                "{\"requestId\":\" %s\"}".formatted(uuid), "{\"requestId\":\"%s\",\"requestId\":\"%s\"}".formatted(uuid, uuid),
                "{\"calendarDate\":\"%s\",\"requestId\":\"%s\"}".formatted(LEAP_DAY, uuid),
                "{\"calendarDate\":null,\"requestId\":\"%s\"}".formatted(uuid),
                "{\"requestId\":\"%s\",\"user_id\":1}".formatted(uuid))) {
            write(postRequest(invalid), token).andExpect(status().isBadRequest());
        }
        String valid = itemIds(Long.toString(top));
        for (String invalid : List.of("", "null", "{}", "{\"closetItemIds\":null}", "{\"closetItemIds\":1}", itemIds(""),
                itemIds("%d,\"%d\"".formatted(top, top)), valid.replace("}", ",\"savedAt\":null}"),
                "{\"closetItemIds\":[%d],\"closetItemIds\":[%d]}".formatted(top, top), valid + "{}")) {
            write(putRequest(target, invalid), token).andExpect(status().isBadRequest());
        }
        for (String invalidId : List.of("0", "-1", "1.0", "1e0", "true", "null", "\"0\"", "\"01\"", "\" 1 \"",
                "9223372036854775808", "\"9223372036854775808\"")) {
            write(putRequest(target, itemIds(invalidId)), token).andExpect(status().isBadRequest());
        }
        for (String invalidId : List.of("0", "-1", "+1", "01", "1.0", "9223372036854775808")) {
            write(jsonRequest(put(SAVED + "/{id}", invalidId), valid), token).andExpect(status().isBadRequest());
            write(delete(SAVED + "/{id}", invalidId), token).andExpect(status().isBadRequest());
        }
        assertThat(savedIds()).containsExactly(target);
        assertThat(savedItems(target)).containsExactly(top);
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void linkInsertionFailureRollsBackCreationAndFullReplacement() throws Exception {
        try {
            long old = item(owner, 1, "셔츠", "상의", "CONFIRMED", "Y", null);
            long next = item(owner, 2, "바지", "하의", "CONFIRMED", "Y", null);
            long rejected = item(owner, 3, "코트", "아우터", "CONFIRMED", "Y", null);
            long active = calendar(owner, LEAP_DAY, "Y", next, rejected);
            long target = saved(owner, NEWER, old);
            var requestId = recommendationWithMockups(kstDayStart(), "v27", List.of(DENIM), next, rejected);
            String token = csrf(member);
            // Force a real link-write failure while the application owns the transaction.
            String constraint = "saved_test_reject_" + rejected;
            db.execute("ALTER TABLE public.saved_outfit_items ADD CONSTRAINT " + constraint
                    + " CHECK (closet_item_id <> " + rejected + ") NOT VALID");
            try {
                write(postRequest(dateBody(LEAP_DAY)), token).andExpect(status().isServiceUnavailable());
                assertThat(savedIds()).containsExactly(target);
                write(postRequest(requestBody(requestId)), token).andExpect(status().isServiceUnavailable());
                assertThat(savedIds()).containsExactly(target);
                write(putRequest(target, itemIds("%d,%d".formatted(next, rejected))), token)
                        .andExpect(status().isServiceUnavailable());
                assertThat(savedIds()).containsExactly(target);
                assertThat(savedItems(target)).containsExactly(old);
                assertThat(calendarItems(active)).containsExactlyInAnyOrder(next, rejected);
            } finally {
                db.execute("ALTER TABLE public.saved_outfit_items DROP CONSTRAINT " + constraint);
            }
        } finally {
            deleteCommittedFixtures();
        }
    }

    private void deleteCommittedFixtures() {
        db.update("DELETE FROM public.saved_outfits WHERE user_id = ?", owner);
        db.update("DELETE FROM public.outfit_calendar WHERE user_id = ?", owner);
        db.update("DELETE FROM public.outfit_recs_items WHERE request_id IN (SELECT request_id FROM public.outfit_recs WHERE user_id = ?)", owner);
        db.update("DELETE FROM public.outfit_recs WHERE user_id = ?", owner);
        db.update("DELETE FROM public.closet_items WHERE user_id = ?", owner);
        db.update("DELETE FROM public.user_info WHERE id = ?", owner);
    }

    private String csrf(MockHttpSession session) throws Exception {
        String token = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
        assertThat(token).isNotBlank();
        return token;
    }

    private ResultActions write(MockHttpServletRequestBuilder request, String token) throws Exception {
        return mvc.perform(request.session(member).header(CSRF, token));
    }

    private long create(String date, String token) throws Exception {
        return createFromBody(dateBody(date), token);
    }

    private long createFromBody(String request, String token) throws Exception {
        String body = write(postRequest(request), token).andExpect(status().isCreated())
                .andExpect(jsonPath("$.savedOutfitId").isString()).andReturn().getResponse().getContentAsString();
        var result = json.readTree(body);
        assertThat(result.size()).isEqualTo(1);
        long id = Long.parseLong(result.get("savedOutfitId").stringValue());
        assertThat(id).isPositive();
        return id;
    }

    private static MockHttpServletRequestBuilder postRequest(String body) {
        return jsonRequest(post(SAVED), body);
    }

    private static MockHttpServletRequestBuilder putRequest(long id, String body) {
        return jsonRequest(put(SAVED + "/{id}", id), body);
    }

    private static MockHttpServletRequestBuilder jsonRequest(MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static String dateBody(String date) {
        return "{\"calendarDate\":\"%s\"}".formatted(date);
    }

    private static String requestBody(UUID requestId) {
        return "{\"requestId\":\"%s\"}".formatted(requestId);
    }

    private OffsetDateTime kstDayStart() {
        return db.queryForObject("SELECT date_trunc('day', clock_timestamp(), 'Asia/Seoul')", OffsetDateTime.class);
    }

    private UUID recommendation(long userId, OffsetDateTime time, String selected, long... items) {
        var requestId = UUID.randomUUID();
        db.update("""
                INSERT INTO public.outfit_recs (request_id, user_id, recommended_at, selected_yn)
                VALUES (?, ?, ?, ?)
                """, requestId, userId, time, selected);
        for (long item : items) {
            db.update("INSERT INTO public.outfit_recs_items (request_id, closet_item_id) VALUES (?, ?)", requestId, item);
        }
        return requestId;
    }

    private UUID recommendationWithMockups(OffsetDateTime time, String version, List<String> mockIds, long... items) {
        var requestId = recommendation(owner, time, "N", items);
        var details = json.createObjectNode();
        var order = details.putArray("order");
        for (long item : items) {
            order.add(Long.toString(item));
        }
        details.putArray("reasons").add("추천 이유");
        var mocks = details.putObject("mocks");
        for (String id : mockIds) {
            order.add(id);
            boolean denim = DENIM.equals(id);
            String subCategory = denim ? "데님" : "니트";
            mocks.putObject(id).put("id", id).put("name", "블랙 " + subCategory).put("category", denim ? "하의" : "상의")
                    .put("sub_category", subCategory).put("color", "블랙").put("color_hex", "#222222")
                    .put("preview_url", "/api/closet/mockup?key=mockups/" + version + "/" + id.substring(5) + ".webp")
                    .put("mock", true);
        }
        db.update("UPDATE public.outfit_recs SET history_details = CAST(? AS jsonb), mockups = CAST(? AS jsonb) WHERE request_id = ?",
                json.writeValueAsString(details), json.writeValueAsString(mockIds), requestId);
        return requestId;
    }

    private static String itemIds(String entries) {
        return "{\"closetItemIds\":[%s]}".formatted(entries);
    }

    private List<Long> savedIds() {
        return db.queryForList("SELECT outfit_id FROM public.saved_outfits WHERE user_id = ?", Long.class, owner);
    }

    private long internalId(long outfitId) {
        return db.queryForObject("SELECT id FROM public.saved_outfits WHERE outfit_id = ?", Long.class, outfitId);
    }

    private List<Long> savedItems(long outfitId) {
        return db.queryForList("SELECT closet_item_id FROM public.saved_outfit_items WHERE saved_outfit_id = ?",
                Long.class, outfitId);
    }

    private String savedMockups(long outfitId) {
        return db.queryForObject("SELECT mockups FROM public.saved_outfits WHERE outfit_id = ?", String.class, outfitId);
    }

    private List<Long> calendarItems(long id) {
        return db.queryForList("SELECT closet_item_id FROM public.outfit_calendar_items WHERE calendar_id = ?", Long.class, id);
    }

    private long calendar(long user, String date, String visible, long... items) {
        long id = db.queryForObject("""
                INSERT INTO public.outfit_calendar (user_id, outfit_date, disp_yn) VALUES (?, ?, ?) RETURNING id
                """, Long.class, user, LocalDate.parse(date), visible);
        for (long item : items) {
            db.update("INSERT INTO public.outfit_calendar_items (calendar_id, closet_item_id) VALUES (?, ?)", id, item);
        }
        return id;
    }

    private long user() {
        return db.queryForObject("INSERT INTO public.user_info (auth_provider, provider_user_id) VALUES ('TEST', ?) RETURNING id",
                Long.class, UUID.randomUUID().toString());
    }

    private long item(long user, int ordinal, String name, String category, String status, String visible, String key) {
        return itemWithId(user, 9_007_199_254_740_993L + user * 100 + ordinal, name, category, status, visible, key);
    }

    private long itemWithId(long user, long id, String name, String category, String status, String visible, String key) {
        db.update("""
                INSERT INTO public.closet_items (id, user_id, name, category, color, status, disp_yn, image_blob)
                OVERRIDING SYSTEM VALUE VALUES (?, ?, ?, ?, '검정', ?, ?, ?)
                """, id, user, name, category, status, visible, key);
        return id;
    }

    private long saved(long user, String savedAt, long... items) {
        // Reverse the internal id order to make the public tie-break visible; keep public ids above 2^53.
        long outfitId = db.queryForObject("""
                INSERT INTO public.saved_outfits (user_id, saved_at, outfit_id)
                VALUES (?, ?, 18014398509481984 - nextval(pg_get_serial_sequence('public.saved_outfits', 'outfit_id')))
                RETURNING outfit_id
                """, Long.class, user, OffsetDateTime.parse(savedAt));
        for (long item : items) {
            db.update("INSERT INTO public.saved_outfit_items (saved_outfit_id, closet_item_id) VALUES (?, ?)", outfitId, item);
        }
        return outfitId;
    }

    private static MockHttpSession memberSession(long user) {
        var now = Instant.now();
        var token = new OidcIdToken("synthetic", now, now.plusSeconds(60), Map.of("sub", "saved-outfit-" + user));
        return session(new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, token), user, false));
    }

    private static MockHttpSession session(Object principal) {
        var session = new MockHttpSession();
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, new SecurityContextImpl(
                UsernamePasswordAuthenticationToken.authenticated(principal, null, AuthorityUtils.NO_AUTHORITIES)));
        return session;
    }
}
