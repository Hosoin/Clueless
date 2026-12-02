package com.clueless.closet.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Opt in only against a disposable loopback database with schema.sql already applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=",
        "spring.datasource.hikari.data-source-properties.sslmode=disable",
        "spring.datasource.hikari.data-source-properties.sslrootcert=", "spring.sql.init.mode=never",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=",
        "ML_API_URL=", "ML_API_KEY=", "KMA_SERVICE_KEY="
})
@Transactional
class CalendarPostgresIntegrationTest {

    private static final String CALENDAR = "/api/calendar";
    private static final String ITEMS = "/api/closet/items";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final String LEAP_DAY = "2024-02-29";

    @Autowired
    private JdbcTemplate db;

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
        owner = user();
        member = memberSession(owner);
    }

    @Test
    void monthUsesOnlyActiveOwnedRecordsAndRanksEligiblePreviewsAcrossLeapMonth() throws Exception {
        long other = user();
        long bottom = item(owner, 1, "바지", "하의");
        long dress = item(owner, 2, "원피스", "원피스");
        long hidden = item(owner, 3, "숨긴 셔츠", "상의");
        long draft = item(owner, 4, "미확정 셔츠", "상의");
        long blank = item(owner, 5, "사진 없는 셔츠", "상의");
        long secondTop = item(owner, 7, "니트", "상의");
        long top = item(owner, 6, "셔츠", "상의");
        long coat = item(owner, 8, "코트", "아우터");
        long foreign = item(other, 1, "다른 회원 셔츠", "상의");
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", hidden);
        db.update("UPDATE public.closet_items SET status = 'DRAFT' WHERE id = ?", draft);
        db.update("UPDATE public.closet_items SET image_blob = '   ' WHERE id = ?", blank);

        calendar(owner, "2024-03-01", "Y", bottom);
        calendar(owner, "2024-02-29", "Y", hidden, draft, blank, foreign);
        calendar(owner, "2024-02-16", "Y", coat, bottom);
        calendar(owner, "2024-02-12", "Y", bottom, blank, dress, hidden, draft, foreign);
        calendar(owner, "2024-02-01", "Y", secondTop, dress, top, bottom);
        calendar(owner, "2024-01-31", "Y", bottom);
        calendar(owner, "2024-02-02", "N", bottom);
        calendar(other, "2024-02-03", "Y", foreign);

        month("2024-02").andExpect(status().isOk()).andExpect(content().json("""
                {"month":"2024-02","days":[
                  {"date":"2024-02-01","status":"WORN","previewUrl":"/api/closet/preview?id=%d"},
                  {"date":"2024-02-12","status":"WORN","previewUrl":"/api/closet/preview?id=%d"},
                  {"date":"2024-02-16","status":"WORN","previewUrl":"/api/closet/preview?id=%d"},
                  {"date":"2024-02-29","status":"WORN","previewUrl":null}
                ]}
                """.formatted(top, dress, bottom), JsonCompareMode.STRICT));
        month("2024-04").andExpect(status().isOk())
                .andExpect(content().json("{\"month\":\"2024-04\",\"days\":[]}", JsonCompareMode.STRICT));
    }

    @Test
    void detailReturnsAllOwnedItemsWithTopsAndBottomsFirstThenIdAscendingWithinEachGroup() throws Exception {
        long other = user();
        long dress = item(owner, 3, "원피스", "원피스");
        long imageless = item(owner, 5, "사진 없는 옷", "상의");
        long hidden = item(owner, 4, "숨긴 옷", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        long draft = item(owner, 1, "미확정 옷", "아우터");
        long retired = item(owner, 6, "삭제한 기록의 옷", "아우터");
        long foreign = item(other, 1, "다른 회원 셔츠", "상의");
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", hidden);
        db.update("UPDATE public.closet_items SET image_blob = NULL WHERE id = ?", imageless);
        db.update("UPDATE public.closet_items SET status = 'DRAFT' WHERE id = ?", draft);
        calendar(owner, "2024-02-29", "N", retired);
        calendar(owner, "2024-02-29", "Y", draft, imageless, foreign, dress, hidden, bottom);
        calendar(other, "2024-02-29", "Y", foreign);
        calendar(owner, "2024-02-01", "N", bottom);
        calendar(other, "2024-02-02", "Y", foreign);

        day("2024-02-29").andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[
                  {"id":"%d","name":"바지","category":"하의","previewUrl":"/api/closet/preview?id=%d"},
                  {"id":"%d","name":"숨긴 옷","category":"상의","previewUrl":null},
                  {"id":"%d","name":"사진 없는 옷","category":"상의","previewUrl":null},
                  {"id":"%d","name":"미확정 옷","category":"아우터","previewUrl":null},
                  {"id":"%d","name":"원피스","category":"원피스","previewUrl":"/api/closet/preview?id=%d"}
                ]}
                """.formatted(bottom, bottom, hidden, imageless, draft, dress, dress), JsonCompareMode.STRICT));
        day("2024-02-01").andExpect(status().isNotFound());
        day("2024-02-02").andExpect(status().isNotFound());
        day("2024-03-01").andExpect(status().isNotFound());
    }

    @Test
    void futureRecordIsPlannedInBothEndpoints() throws Exception {
        String date = LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(2).toString();
        String month = YearMonth.from(LocalDate.parse(date)).toString();
        long top = item(owner, 1, "셔츠", "상의");
        calendar(owner, date, "Y", top);

        month(month).andExpect(status().isOk()).andExpect(content().json("""
                {"month":"%s","days":[{"date":"%s","status":"PLANNED","previewUrl":"/api/closet/preview?id=%d"}]}
                """.formatted(month, date, top), JsonCompareMode.STRICT));
        day(date).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"%s","status":"PLANNED","items":[
                  {"id":"%d","name":"셔츠","category":"상의","previewUrl":"/api/closet/preview?id=%d"}
                ]}
                """.formatted(date, top, top), JsonCompareMode.STRICT));
    }

    @Test
    void closetSortsOwnedVisibleItemsWithoutCombiningWearAndRecommendationHistory() throws Exception {
        long other = user();
        long shirt = item(owner, 1, "셔츠", "상의");
        long tie = item(owner, 2, "니트", "상의");
        long older = item(owner, 3, "코트", "아우터");
        long unworn = item(owner, 4, "무기록 셔츠", "상의");
        long draft = item(owner, 5, "초안", "상의");
        long hidden = item(owner, 6, "숨김", "상의");
        long foreign = item(other, 1, "타인 옷", "상의");
        db.update("UPDATE public.closet_items SET created_at = TIMESTAMPTZ '2024-02-01 00:00:00Z' WHERE id = ?", unworn);
        db.update("UPDATE public.closet_items SET status = 'DRAFT' WHERE id = ?", draft);
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", hidden);
        db.update("UPDATE public.closet_items SET recommend_yn = 'N' WHERE id IN (?, ?, ?)", tie, older, unworn);
        db.update("UPDATE public.closet_items SET color = '화이트' WHERE id = ?", tie);

        calendar(owner, LEAP_DAY, "Y", tie, foreign);
        calendar(owner, "2024-02-28", "Y", shirt);
        calendar(owner, "2024-02-27", "Y", shirt);
        calendar(owner, "2024-02-26", "Y", older);
        calendar(owner, LEAP_DAY, "N", older, unworn);
        calendar(other, LEAP_DAY, "Y", older, unworn);
        saved(owner, unworn);

        recommendation(owner, "Y", shirt, tie, older, foreign);
        recommendation(owner, "N", shirt, tie, older);
        recommendation(owner, "N", shirt, tie);
        recommendation(other, "Y", older, unworn);
        recommendation(other, "N", older);

        assertClosetOrder(get(ITEMS), older, tie, shirt, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "recently_worn"), tie, shirt, older, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "least_recently_worn"), unworn, older, shirt, tie);
        // The shirt leads by frequency, and the coat ties the knit by count despite a different last-worn date.
        assertClosetOrder(get(ITEMS).param("sort", "most_worn"), shirt, older, tie, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "most_worn").param("category", "상의"), shirt, tie, unworn);
        // Shirt has two wear days but ties at three recommendation requests; both beat the newer coat with two.
        assertClosetOrder(get(ITEMS).param("sort", "most_recommended").param("user_id", Long.toString(other)),
                tie, shirt, older, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "most_recommended").param("category", "상의"), tie, shirt, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "most_recommended").param("color", "블랙"), shirt, older, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "most_recommended").param("recommend_yn", "N"), tie, older, unworn);
        assertClosetOrder(get(ITEMS).param("sort", "most_recommended").param("category", "상의")
                .param("color", "블랙").param("recommend_yn", "N"), unworn);
        assertWearCount(shirt, 2);
        assertWearCount(older, 1);
        assertWearCount(tie, 1);
        assertWearCount(unworn, 0);
        for (long unavailable : List.of(foreign, hidden, draft)) {
            mvc.perform(get(ITEMS + "/{id}", unavailable).session(member)).andExpect(status().isNotFound());
        }
    }

    @Test
    void closetWearCutoffUsesSeoulDateInsteadOfTheDatabaseSessionTimeZone() throws Exception {
        var timestamp = db.queryForObject("SELECT CURRENT_TIMESTAMP", OffsetDateTime.class);
        var today = timestamp.atZoneSameInstant(ZoneId.of("Asia/Seoul")).toLocalDate();
        long todayItem = item(owner, 1, "오늘 착용", "상의");
        long futureItem = item(owner, 2, "미래 계획", "상의");
        calendar(owner, today.toString(), "Y", todayItem);
        calendar(owner, today.plusDays(1).toString(), "Y", futureItem);

        // These session zones are 26 hours apart, so at least one has a different date from Seoul.
        for (String zone : List.of("Etc/GMT+12", "Pacific/Kiritimati")) {
            db.execute("SET LOCAL TIME ZONE '" + zone + "'");
            assertWearCount(todayItem, 1);
            assertWearCount(futureItem, 0);
            assertClosetOrder(get(ITEMS).param("sort", "recently_worn"), todayItem, futureItem);
            assertClosetOrder(get(ITEMS).param("sort", "least_recently_worn"), futureItem, todayItem);
            assertClosetOrder(get(ITEMS).param("sort", "most_worn"), todayItem, futureItem);
        }
    }

    @Test
    void closetWearReflectsSameDayReselectionReplacementAndDeletion() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        db.update("UPDATE public.closet_items SET created_at = TIMESTAMPTZ '2024-02-01 00:00:00Z' WHERE id = ?", bottom);
        calendar(owner, "2024-02-28", "Y", top);
        String token = csrf(member);
        String topOnly = "{\"closetItemIds\":[\"%d\"]}".formatted(top);
        write(LEAP_DAY, token, topOnly).andExpect(status().isNoContent());
        write(LEAP_DAY, token, topOnly).andExpect(status().isNoContent());
        assertWearCount(top, 2);
        assertClosetOrder(get(ITEMS).param("sort", "recently_worn"), top, bottom);
        assertClosetOrder(get(ITEMS).param("sort", "most_worn"), top, bottom);

        write(LEAP_DAY, token, "{\"closetItemIds\":[\"%d\"]}".formatted(bottom)).andExpect(status().isNoContent());
        assertWearCount(top, 1);
        assertWearCount(bottom, 1);
        assertClosetOrder(get(ITEMS).param("sort", "recently_worn"), bottom, top);
        assertClosetOrder(get(ITEMS).param("sort", "most_worn"), top, bottom);

        remove(LEAP_DAY, token).andExpect(status().isNoContent());
        assertWearCount(top, 1);
        assertWearCount(bottom, 0);
        assertClosetOrder(get(ITEMS).param("sort", "recently_worn"), top, bottom);
        assertClosetOrder(get(ITEMS).param("sort", "most_worn"), top, bottom);
    }

    private void assertClosetOrder(MockHttpServletRequestBuilder request, long... ids) throws Exception {
        var result = mvc.perform(request.session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.total_count").value(ids.length))
                .andExpect(jsonPath("$.items.length()").value(ids.length));
        for (int i = 0; i < ids.length; i++) {
            result.andExpect(jsonPath("$.items[" + i + "].id").value(Long.toString(ids[i])));
        }
    }

    private void assertWearCount(long id, int count) throws Exception {
        mvc.perform(get(ITEMS + "/{id}", id).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.wearCount").isNumber()).andExpect(jsonPath("$.wearCount").value(count));
    }

    private void recommendation(long user, String selected, long... items) {
        var requestId = UUID.randomUUID();
        db.update("INSERT INTO public.outfit_recs (request_id, user_id, selected_yn) VALUES (?, ?, ?)", requestId, user, selected);
        for (long item : items) {
            db.update("INSERT INTO public.outfit_recs_items (request_id, closet_item_id) VALUES (?, ?)", requestId, item);
        }
    }

    @Test
    void bothEndpointsRequireAMemberSession() throws Exception {
        mvc.perform(get(CALENDAR).param("month", "2024-02")).andExpect(status().isUnauthorized());
        mvc.perform(get(CALENDAR + "/2024-02-01")).andExpect(status().isUnauthorized());
        var nonMember = session("authenticated non-closet principal");
        mvc.perform(get(CALENDAR).param("month", "2024-02").session(nonMember)).andExpect(status().isUnauthorized());
        mvc.perform(get(CALENDAR + "/2024-02-01").session(nonMember)).andExpect(status().isUnauthorized());
    }

    @Test
    void monthMustAppearExactlyOnce() throws Exception {
        mvc.perform(get(CALENDAR).session(member)).andExpect(status().isBadRequest());
        mvc.perform(get(CALENDAR).param("month", "2024-02", "2024-02").session(member))
                .andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "2024-2", "2024-00", "2024-13", "2024-02-01", "2024-02 ", "+2024-02"})
    void rejectsInvalidMonths(String month) throws Exception {
        month(month).andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"2024-02", "2024-2-01", "2024-02-1", "2024-02-30", "2023-02-29", "2024-02-01T00:00:00", "2024-02-01 "})
    void rejectsInvalidDays(String date) throws Exception {
        day(date).andExpect(status().isBadRequest());
    }

    @Test
    void putCopiesSavedOutfitThenReplacesOnlyTheActiveCalendarComposition() throws Exception {
        String date = LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(2).toString();
        String month = YearMonth.from(LocalDate.parse(date)).toString();
        long top = item(owner, 1, "셔츠", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id = ?", bottom);
        long coat = item(owner, 3, "코트", "아우터");
        long dress = item(owner, 4, "원피스", "원피스", Long.MAX_VALUE);
        long retired = calendar(owner, date, "N", coat);
        long other = user();
        long otherItem = item(other, 1, "다른 회원 셔츠", "상의");
        long otherCalendar = calendar(other, date, "Y", otherItem);
        var recommendation = UUID.randomUUID();
        db.update("INSERT INTO public.outfit_recs (request_id, user_id, selected_yn) VALUES (?, ?, 'Y')", recommendation, owner);
        db.update("INSERT INTO public.outfit_recs_items (request_id, closet_item_id) VALUES (?, ?)", recommendation, top);
        long saved = saved(owner, top, bottom);
        String token = csrf(member);

        day(date).andExpect(status().isNotFound());
        write(date, token, "{\"savedOutfitId\":\"%d\"}".formatted(saved))
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        write(date, token, "{\"savedOutfitId\":%d}".formatted(saved)).andExpect(status().isNoContent());
        day(date).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"%s","status":"PLANNED","items":[
                  {"id":"%d","name":"셔츠","category":"상의","previewUrl":"/api/closet/preview?id=%d"},
                  {"id":"%d","name":"바지","category":"하의","previewUrl":null}
                ]}
                """.formatted(date, top, top, bottom), JsonCompareMode.STRICT));

        // Mixed JSON types must preserve bigint precision; neither id is safe in a JavaScript number.
        String direct = "{\"closetItemIds\":[%d,\"%d\"]}".formatted(coat, dress);
        write(date, token, direct).andExpect(status().isNoContent()).andExpect(content().string(""));
        write(date, token, direct).andExpect(status().isNoContent());
        day(date).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"%s","status":"PLANNED","items":[
                  {"id":"%d","name":"코트","category":"아우터","previewUrl":"/api/closet/preview?id=%d"},
                  {"id":"%d","name":"원피스","category":"원피스","previewUrl":"/api/closet/preview?id=%d"}
                ]}
                """.formatted(date, coat, coat, dress, dress), JsonCompareMode.STRICT));
        month(month).andExpect(status().isOk()).andExpect(content().json("""
                {"month":"%s","days":[{"date":"%s","status":"PLANNED","previewUrl":"/api/closet/preview?id=%d"}]}
                """.formatted(month, date, dress), JsonCompareMode.STRICT));

        assertThat(calendarItems(activeCalendar(date))).containsExactlyInAnyOrder(coat, dress);
        assertThat(db.queryForList("SELECT id FROM public.outfit_calendar WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'N'",
                Long.class, owner, LocalDate.parse(date))).containsExactly(retired);
        assertThat(calendarItems(retired)).containsExactly(coat);
        assertThat(calendarItems(otherCalendar)).containsExactly(otherItem);
        assertThat(db.queryForList("SELECT outfit_id FROM public.saved_outfits WHERE user_id = ?", Long.class, owner))
                .containsExactly(saved);
        assertThat(db.queryForList("SELECT closet_item_id FROM public.saved_outfit_items WHERE saved_outfit_id = ?",
                Long.class, saved)).containsExactlyInAnyOrder(top, bottom);
        assertThat(db.queryForObject("SELECT selected_yn FROM public.outfit_recs WHERE request_id = ?", String.class, recommendation))
                .isEqualTo("Y");
        assertThat(db.queryForList("SELECT closet_item_id FROM public.outfit_recs_items WHERE request_id = ?", Long.class, recommendation))
                .containsExactly(top);
    }

    @Test
    void putRejectsMissingAndOtherSessionCsrfWithoutReplacingTheDate() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        calendar(owner, LEAP_DAY, "Y", top);
        String replacement = "{\"closetItemIds\":[%d]}".formatted(bottom);
        String before = detail(LEAP_DAY);
        String memberToken = csrf(member);
        var otherSession = memberSession(user());
        String otherToken = csrf(otherSession);

        mvc.perform(writeRequest(LEAP_DAY, replacement).session(member)).andExpect(status().isForbidden());
        write(LEAP_DAY, otherToken, replacement).andExpect(status().isForbidden());
        otherSession.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,
                securityContext("authenticated non-closet principal"));
        mvc.perform(writeRequest(LEAP_DAY, replacement).session(otherSession).header(CSRF, otherToken))
                .andExpect(status().isUnauthorized());
        otherSession.removeAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
        mvc.perform(writeRequest(LEAP_DAY, replacement).session(otherSession).header(CSRF, otherToken))
                .andExpect(status().isUnauthorized());
        assertDetailUnchanged(LEAP_DAY, before);
        write(LEAP_DAY, memberToken, replacement).andExpect(status().isNoContent());
        assertThat(calendarItems(activeCalendar(LEAP_DAY))).containsExactly(bottom);
    }

    @Test
    void putRejectsInvalidDatesAndPayloadsWithoutReplacingTheDate() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        calendar(owner, LEAP_DAY, "Y", top);
        long saved = saved(owner, bottom);
        String token = csrf(member);
        String before = detail(LEAP_DAY);
        String valid = "{\"closetItemIds\":[%d]}".formatted(bottom);
        for (String date : List.of("2024-2-29", "2023-02-29", "2024-02-30", "0000-02-29", "2024-02-29 ")) {
            write(date, token, valid).andExpect(status().isBadRequest());
        }
        for (String invalid : List.of("", "{", "null", "[]", "{}", valid + "{}", "{\"savedOutfitId\":null}",
                "{\"savedOutfitId\":%d,\"closetItemIds\":null}".formatted(saved),
                "{\"savedOutfitId\":%d,\"closetItemIds\":[%d]}".formatted(saved, bottom),
                "{\"savedOutfitId\":%d,\"savedOutfitId\":%d}".formatted(saved, saved),
                "{\"closetItemIds\":[%d],\"user_id\":%d}".formatted(bottom, owner),
                "{\"closetItemIds\":[]}", "{\"closetItemIds\":null}", "{\"closetItemIds\":%d}".formatted(bottom),
                "{\"closetItemIds\":[%d,\"%d\"]}".formatted(bottom, bottom))) {
            write(LEAP_DAY, token, invalid).andExpect(status().isBadRequest());
        }
        for (String invalidId : List.of("0", "-1", "1.5", "1e0", "true", "null", "{}", "\"\"", "\"0\"", "\"-1\"",
                "\"+1\"", "\"01\"", "\"1.5\"", "\" 1 \"", "9223372036854775808", "\"9223372036854775808\"")) {
            write(LEAP_DAY, token, "{\"closetItemIds\":[%s]}".formatted(invalidId)).andExpect(status().isBadRequest());
            write(LEAP_DAY, token, "{\"savedOutfitId\":%s}".formatted(invalidId)).andExpect(status().isBadRequest());
        }
        write(LEAP_DAY, token, valid + " ".repeat(64 * 1024)).andExpect(status().is(413));
        mvc.perform(writeRequest(LEAP_DAY, valid).contentType(MediaType.TEXT_PLAIN).session(member).header(CSRF, token))
                .andExpect(status().isUnsupportedMediaType());
        assertDetailUnchanged(LEAP_DAY, before);
        assertThat(calendarItems(activeCalendar(LEAP_DAY))).containsExactly(top);
    }

    @Test
    void putChecksOwnershipAndAcceptsHiddenDirectItemsOnlyFromTheActiveDate() throws Exception {
        long other = user();
        long top = item(owner, 1, "셔츠", "상의");
        long hidden = item(owner, 2, "숨긴 상의", "상의");
        long draft = item(owner, 3, "미확정 코트", "아우터");
        long retiredHidden = item(owner, 4, "삭제한 날의 숨긴 상의", "상의");
        long foreign = item(other, 1, "다른 회원 셔츠", "상의");
        db.update("UPDATE public.closet_items SET disp_yn = 'N' WHERE id IN (?, ?)", hidden, retiredHidden);
        db.update("UPDATE public.closet_items SET status = 'DRAFT' WHERE id = ?", draft);
        calendar(owner, LEAP_DAY, "Y", hidden, draft);
        calendar(owner, LEAP_DAY, "N", retiredHidden);
        long foreignSaved = saved(other, foreign);
        String token = csrf(member);
        String before = detail(LEAP_DAY);

        for (long rejected : List.of(foreign, draft, retiredHidden)) {
            write(LEAP_DAY, token, "{\"closetItemIds\":[%d,%d]}".formatted(top, rejected))
                    .andExpect(status().isNotFound());
            assertDetailUnchanged(LEAP_DAY, before);
        }
        write(LEAP_DAY, token, "{\"savedOutfitId\":%d}".formatted(foreignSaved)).andExpect(status().isNotFound());
        assertDetailUnchanged(LEAP_DAY, before);
        write("2024-02-28", token, "{\"closetItemIds\":[%d]}".formatted(hidden)).andExpect(status().isNotFound());
        day("2024-02-28").andExpect(status().isNotFound());

        write(LEAP_DAY, token, "{\"closetItemIds\":[%d,%d]}".formatted(top, hidden)).andExpect(status().isNoContent());
        day(LEAP_DAY).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[
                  {"id":"%d","name":"셔츠","category":"상의","previewUrl":"/api/closet/preview?id=%d"},
                  {"id":"%d","name":"숨긴 상의","category":"상의","previewUrl":null}
                ]}
                """.formatted(top, top, hidden), JsonCompareMode.STRICT));
        write(LEAP_DAY, token, "{\"closetItemIds\":[%d]}".formatted(top)).andExpect(status().isNoContent());
        write(LEAP_DAY, token, "{\"closetItemIds\":[%d]}".formatted(hidden)).andExpect(status().isNotFound());
        assertThat(calendarItems(activeCalendar(LEAP_DAY))).containsExactly(top);
    }

    @Test
    void putRejectsEmptyAndCorruptOwnedSavedOutfitsWithoutReplacingTheDate() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long foreign = item(user(), 1, "다른 회원 셔츠", "상의");
        long draft = item(owner, 2, "미확정 코트", "아우터");
        db.update("UPDATE public.closet_items SET status = 'DRAFT' WHERE id = ?", draft);
        calendar(owner, LEAP_DAY, "Y", top);
        String token = csrf(member);
        String before = detail(LEAP_DAY);

        for (long invalid : List.of(saved(owner), saved(owner, top, foreign), saved(owner, top, draft))) {
            write(LEAP_DAY, token, "{\"savedOutfitId\":\"%d\"}".formatted(invalid)).andExpect(status().isConflict());
            assertDetailUnchanged(LEAP_DAY, before);
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void putRollsBackTheOldLinksWhenInsertingTheReplacementFails() throws Exception {
        try {
            long old = item(owner, 1, "셔츠", "상의");
            long next = item(owner, 2, "바지", "하의");
            long rejected = item(owner, 3, "코트", "아우터");
            long active = calendar(owner, LEAP_DAY, "Y", old);
            String token = csrf(member);
            String before = detail(LEAP_DAY);
            // Fail on the new link after the old links were deleted; let the service own the transaction.
            String constraint = "calendar_test_reject_" + rejected;
            db.execute("ALTER TABLE public.outfit_calendar_items ADD CONSTRAINT " + constraint
                    + " CHECK (closet_item_id <> " + rejected + ") NOT VALID");
            try {
                write(LEAP_DAY, token, "{\"closetItemIds\":[%d,%d]}".formatted(next, rejected))
                        .andExpect(status().isServiceUnavailable());
                assertDetailUnchanged(LEAP_DAY, before);
                assertThat(activeCalendar(LEAP_DAY)).isEqualTo(active);
                assertThat(calendarItems(active)).containsExactly(old);
            } finally {
                db.execute("ALTER TABLE public.outfit_calendar_items DROP CONSTRAINT " + constraint);
            }
        } finally {
            db.update("DELETE FROM public.outfit_calendar WHERE user_id = ?", owner);
            db.update("DELETE FROM public.closet_items WHERE user_id = ?", owner);
            db.update("DELETE FROM public.user_info WHERE id = ?", owner);
        }
    }

    @Test
    void deleteHidesOnlyTheActiveDateAndPutRegistersNewHistory() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long bottom = item(owner, 2, "바지", "하의");
        long retired = calendar(owner, LEAP_DAY, "N", bottom);
        long otherDate = calendar(owner, "2024-02-28", "Y", top);
        long other = user();
        long foreign = item(other, 1, "다른 회원 셔츠", "상의");
        long otherCalendar = calendar(other, LEAP_DAY, "Y", foreign);
        var recommendation = UUID.randomUUID();
        db.update("""
                INSERT INTO public.outfit_recs (request_id, user_id, selected_yn, recommended_at)
                VALUES (?, ?, 'Y', TIMESTAMPTZ '2024-02-29 10:00:00+09'),
                       (?, ?, 'N', TIMESTAMPTZ '2024-02-29 11:00:00+09')
                """, recommendation, owner, UUID.randomUUID(), owner);
        db.update("INSERT INTO public.outfit_recs_items (request_id, closet_item_id) VALUES (?, ?)", recommendation, top);
        var recommendations = db.queryForList("""
                SELECT request_id, recommended_at, selected_yn FROM public.outfit_recs
                WHERE user_id = ? ORDER BY request_id
                """, owner);
        long saved = saved(owner, top);
        String token = csrf(member);
        write(LEAP_DAY, token, "{\"savedOutfitId\":\"%d\"}".formatted(saved)).andExpect(status().isNoContent());
        long deleted = activeCalendar(LEAP_DAY);
        day(LEAP_DAY).andExpect(status().isOk());

        remove(LEAP_DAY, token).andExpect(status().isNoContent()).andExpect(content().string(""))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        day(LEAP_DAY).andExpect(status().isNotFound());
        month("2024-02").andExpect(status().isOk()).andExpect(content().json("""
                {"month":"2024-02","days":[{"date":"2024-02-28","status":"WORN","previewUrl":"/api/closet/preview?id=%d"}]}
                """.formatted(top), JsonCompareMode.STRICT));
        assertDeleteNotFound(remove(LEAP_DAY, token));
        assertThat(calendarItems(deleted)).containsExactly(top);

        write(LEAP_DAY, token, "{\"closetItemIds\":[\"%d\"]}".formatted(bottom)).andExpect(status().isNoContent());
        day(LEAP_DAY).andExpect(status().isOk()).andExpect(content().json("""
                {"date":"2024-02-29","status":"WORN","items":[
                  {"id":"%d","name":"바지","category":"하의","previewUrl":"/api/closet/preview?id=%d"}
                ]}
                """.formatted(bottom, bottom), JsonCompareMode.STRICT));
        long registered = activeCalendar(LEAP_DAY);
        assertThat(registered).isNotIn(deleted, retired);
        assertThat(calendarItems(registered)).containsExactly(bottom);
        assertThat(db.queryForList("SELECT id FROM public.outfit_calendar WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'N'",
                Long.class, owner, LocalDate.parse(LEAP_DAY))).containsExactlyInAnyOrder(retired, deleted);
        assertThat(calendarItems(deleted)).containsExactly(top);
        assertThat(calendarItems(retired)).containsExactly(bottom);
        assertThat(activeCalendar("2024-02-28")).isEqualTo(otherDate);
        assertThat(calendarItems(otherDate)).containsExactly(top);
        assertThat(db.queryForObject("SELECT disp_yn FROM public.outfit_calendar WHERE id = ?", String.class, otherCalendar))
                .isEqualTo("Y");
        assertThat(calendarItems(otherCalendar)).containsExactly(foreign);
        assertThat(db.queryForList("SELECT outfit_id FROM public.saved_outfits WHERE user_id = ?", Long.class, owner))
                .containsExactly(saved);
        assertThat(db.queryForList("SELECT closet_item_id FROM public.saved_outfit_items WHERE saved_outfit_id = ?",
                Long.class, saved)).containsExactly(top);
        assertThat(db.queryForList("SELECT closet_item_id FROM public.outfit_recs_items WHERE request_id = ?", Long.class, recommendation))
                .containsExactly(top);
        assertThat(db.queryForList("""
                SELECT request_id, recommended_at, selected_yn FROM public.outfit_recs
                WHERE user_id = ? ORDER BY request_id
                """, owner)).isEqualTo(recommendations);
    }

    @Test
    void deleteKeepsForeignAndHiddenDatesIndistinguishableFromMissingDates() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        long retired = calendar(owner, LEAP_DAY, "N", top);
        long other = user();
        long foreign = item(other, 1, "다른 회원 셔츠", "상의");
        calendar(other, "2024-02-28", "Y", foreign);
        String token = csrf(member);

        for (String date : List.of(LEAP_DAY, "2024-02-28", "2024-02-27")) {
            assertDeleteNotFound(remove(date, token));
        }
        assertThat(calendarItems(retired)).containsExactly(top);
        mvc.perform(get(CALENDAR + "/2024-02-28").session(memberSession(other))).andExpect(status().isOk());
    }

    @Test
    void deleteRejectsInvalidDatesSessionsAndCsrfWithoutHidingTheDate() throws Exception {
        long top = item(owner, 1, "셔츠", "상의");
        calendar(owner, LEAP_DAY, "Y", top);
        String before = detail(LEAP_DAY);
        String token = csrf(member);
        var otherSession = memberSession(user());
        String otherToken = csrf(otherSession);

        mvc.perform(deleteRequest(LEAP_DAY).session(member)).andExpect(status().isForbidden());
        remove(LEAP_DAY, otherToken).andExpect(status().isForbidden());
        otherSession.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,
                securityContext("authenticated non-closet principal"));
        mvc.perform(deleteRequest(LEAP_DAY).session(otherSession).header(CSRF, otherToken))
                .andExpect(status().isUnauthorized());
        otherSession.removeAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
        mvc.perform(deleteRequest(LEAP_DAY).session(otherSession).header(CSRF, otherToken))
                .andExpect(status().isUnauthorized());
        for (String date : List.of("2024-02", "2024-2-29", "2024-02-9", "2024-02-30", "2023-02-29",
                "0000-02-29", "+2024-02-29", "2024-02-29T00:00:00", "2024-02-29 ")) {
            remove(date, token).andExpect(status().isBadRequest());
        }
        db.update("UPDATE public.user_info SET status = 'INACTIVE' WHERE id = ?", owner);
        remove(LEAP_DAY, token).andExpect(status().isUnauthorized());
        db.update("UPDATE public.user_info SET status = 'ACTIVE' WHERE id = ?", owner);
        assertDetailUnchanged(LEAP_DAY, before);
    }

    private ResultActions remove(String date, String token) throws Exception {
        return mvc.perform(deleteRequest(date).session(member).header(CSRF, token));
    }

    private static MockHttpServletRequestBuilder deleteRequest(String date) {
        return delete(CALENDAR + "/{date}", date);
    }

    private static void assertDeleteNotFound(ResultActions response) throws Exception {
        response.andExpect(status().isNotFound()).andExpect(content().string(""))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
    }

    private ResultActions month(String month) throws Exception {
        return mvc.perform(get(CALENDAR).param("month", month).session(member));
    }

    private ResultActions day(String date) throws Exception {
        return mvc.perform(get(CALENDAR + "/{date}", date).session(member));
    }

    private String csrf(MockHttpSession session) throws Exception {
        String token = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
        assertThat(token).isNotBlank();
        return token;
    }

    private ResultActions write(String date, String token, String body) throws Exception {
        return mvc.perform(writeRequest(date, body).session(member).header(CSRF, token));
    }

    private static MockHttpServletRequestBuilder writeRequest(String date, String body) {
        return put(CALENDAR + "/{date}", date).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String detail(String date) throws Exception {
        return day(date).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private void assertDetailUnchanged(String date, String before) throws Exception {
        day(date).andExpect(status().isOk()).andExpect(content().json(before, JsonCompareMode.STRICT));
    }

    private long activeCalendar(String date) {
        return db.queryForObject("SELECT id FROM public.outfit_calendar WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'Y'",
                Long.class, owner, LocalDate.parse(date));
    }

    private List<Long> calendarItems(long calendarId) {
        return db.queryForList("SELECT closet_item_id FROM public.outfit_calendar_items WHERE calendar_id = ?",
                Long.class, calendarId);
    }

    private long saved(long user, long... items) {
        long outfitId = db.queryForObject("""
                INSERT INTO public.saved_outfits (user_id, outfit_id)
                VALUES (?, 9007199254740993 + nextval(pg_get_serial_sequence('public.saved_outfits', 'outfit_id')))
                RETURNING outfit_id
                """, Long.class, user);
        for (long item : items) {
            db.update("INSERT INTO public.saved_outfit_items (saved_outfit_id, closet_item_id) VALUES (?, ?)", outfitId, item);
        }
        return outfitId;
    }

    private long user() {
        return db.queryForObject("INSERT INTO public.user_info (auth_provider, provider_user_id) VALUES ('TEST', ?) RETURNING id",
                Long.class, UUID.randomUUID().toString());
    }

    private long item(long user, int ordinal, String name, String category) {
        // Use ids above the JavaScript safe integer range without modifying the identity sequence.
        return item(user, ordinal, name, category, 9_007_199_254_740_993L + user * 100 + ordinal);
    }

    private long item(long user, int ordinal, String name, String category, long id) {
        db.update("""
                INSERT INTO public.closet_items (id, user_id, name, category, color, status, image_blob)
                OVERRIDING SYSTEM VALUE VALUES (?, ?, ?, ?, '검정', 'CONFIRMED', ?)
                """, id, user, name, category, user + "/items/" + ordinal + ".webp");
        return id;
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

    private static MockHttpSession memberSession(long user) {
        var now = Instant.now();
        var token = new OidcIdToken("synthetic", now, now.plusSeconds(60), Map.of("sub", "calendar-test-" + user));
        return session(new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, token), user, false));
    }

    private static MockHttpSession session(Object principal) {
        var session = new MockHttpSession();
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, securityContext(principal));
        return session;
    }

    private static SecurityContextImpl securityContext(Object principal) {
        return new SecurityContextImpl(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
    }
}
