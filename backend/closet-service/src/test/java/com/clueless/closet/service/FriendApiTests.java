package com.clueless.closet.service;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;

import com.clueless.closet.repository.FriendRepository;
import com.clueless.closet.repository.FriendRepository.Friend;
import com.clueless.closet.repository.FriendRepository.PendingRequest;
import com.clueless.closet.repository.FriendRepository.Relation;
import com.clueless.closet.repository.FriendRepository.State;
import com.clueless.closet.repository.FriendRepository.Target;
import com.clueless.closet.repository.UserRepository;
import com.clueless.closet.repository.UserRepository.UserProfile;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.context.WebApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/isolated_friend_api",
        "spring.datasource.username=synthetic", "spring.datasource.password=synthetic", "DB_CA_CERT=synthetic",
        "spring.sql.init.mode=never", "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "SWAGGER_ENABLED=false",
        "TIDY_WORKER_ENABLED=false", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY=", "KMA_SERVICE_KEY="
})
class FriendApiTests {

    private static final String FRIENDS = "/api/friends";
    private static final String LOOKUP = FRIENDS + "/lookup";
    private static final String REQUESTS = "/api/friend-requests";
    private static final String RELATION = REQUESTS + "/{relationId}";
    private static final String TAG = "AB12CD34";
    private static final String TAG_BODY = "{\"friendTag\":\"" + TAG + "\"}";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final String ORIGIN = "http://localhost:5173";
    private static final long MEMBER = 9_007_199_254_740_993L;
    private static final long OTHER = MEMBER + 1;
    private static final long RELATION_ID = MEMBER + 20;

    @MockitoBean private FriendRepository friends;
    @MockitoBean private UserRepository users;
    @MockitoBean private PlatformTransactionManager transactions;
    private MockMvc mvc;
    private MockHttpSession member;
    private String token;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        member = session(MEMBER);
        token = csrf(member, MEMBER);
    }

    @Test
    void lookupOnlyReadsAndHidesRejectedHistoryAndSensitiveFields() throws Exception {
        when(friends.findByTag(TAG)).thenReturn(Optional.of(new Target(OTHER, "별이")));
        when(friends.findRelation(MEMBER, OTHER)).thenReturn(Optional.empty())
                .thenReturn(Optional.of(new Relation(MEMBER, State.REJECT)));
        for (int i = 0; i < 2; i++) {
            write(json(post(LOOKUP), TAG_BODY)).andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(content().json("""
                            {"nickName":"별이","relationStatus":"NONE"}
                            """, JsonCompareMode.STRICT));
        }
        verify(friends, times(2)).findByTag(TAG);
        verify(friends, times(2)).findRelation(MEMBER, OTHER);
        verifyNoMoreInteractions(friends);
    }

    @Test
    void sendsOnlyOnExplicitRequestAndReportsTheCurrentDirectionWithoutAutoAccepting() throws Exception {
        when(friends.findByTag(TAG)).thenReturn(Optional.of(new Target(OTHER, "별이")));
        when(friends.send(MEMBER, OTHER)).thenReturn(Optional.of(RELATION_ID), Optional.empty(), Optional.empty(), Optional.empty());
        when(friends.findRelation(MEMBER, OTHER)).thenReturn(Optional.of(new Relation(MEMBER, State.SEND)),
                Optional.of(new Relation(OTHER, State.SEND)), Optional.of(new Relation(OTHER, State.MADE)));
        write(json(post(REQUESTS), TAG_BODY)).andExpect(status().isCreated())
                .andExpect(content().json("{\"relationId\":\"" + RELATION_ID + "\"}", JsonCompareMode.STRICT));
        expectConflict("OUTGOING_PENDING", "이미 신청을 보냈어요.");
        expectConflict("INCOMING_PENDING", "상대가 이미 신청했어요.");
        expectConflict("FRIENDS", "이미 친구예요.");
        verify(friends, times(4)).findByTag(TAG);
        verify(friends, times(4)).send(MEMBER, OTHER);
        verify(friends, times(3)).findRelation(MEMBER, OTHER);
        verifyNoMoreInteractions(friends);
    }

    @Test
    void listsAndWritesUseOnlyTheBoundMemberAndStringIds() throws Exception {
        when(friends.findPending(MEMBER, true)).thenReturn(List.of(
                new PendingRequest(RELATION_ID, "별이", OffsetDateTime.parse("2026-12-03T09:00:00+09:00"))));
        mvc.perform(get(REQUESTS).session(member).param("direction", "incoming").param("userId", Long.toString(OTHER)))
                .andExpect(status().isOk()).andExpect(content().json("""
                        {"requests":[{"relationId":"%d","nickName":"별이","requestedAt":"2026-12-03T00:00:00Z"}]}
                        """.formatted(RELATION_ID), JsonCompareMode.STRICT));
        mvc.perform(get(REQUESTS).session(member).param("direction", "outgoing"))
                .andExpect(status().isOk()).andExpect(content().json("{\"requests\":[]}", JsonCompareMode.STRICT));
        when(friends.findFriends(MEMBER)).thenReturn(List.of(new Friend(OTHER, "별이", 2)));
        mvc.perform(get(FRIENDS).session(member)).andExpect(status().isOk()).andExpect(content().json("""
                {"friends":[{"friendId":"%d","nickName":"별이","sharedItemCount":2}]}
                """.formatted(OTHER), JsonCompareMode.STRICT));
        when(friends.accept(MEMBER, RELATION_ID)).thenReturn(Optional.of(OTHER), Optional.empty());
        when(friends.reject(MEMBER, RELATION_ID)).thenReturn(true);
        when(friends.cancel(MEMBER, RELATION_ID)).thenReturn(true, false);
        when(friends.unfriend(MEMBER, OTHER)).thenReturn(true, false);
        write(json(patch(RELATION, RELATION_ID), "{\"action\":\"accept\"}")).andExpect(status().isNoContent());
        write(json(patch(RELATION, RELATION_ID), "{\"action\":\"accept\"}")).andExpect(status().isNotFound());
        write(json(patch(RELATION, RELATION_ID), "{\"action\":\"reject\"}")).andExpect(status().isNoContent());
        write(delete(RELATION, RELATION_ID)).andExpect(status().isNoContent());
        write(delete(RELATION, RELATION_ID)).andExpect(status().isNotFound());
        write(delete(FRIENDS + "/{friendId}", OTHER)).andExpect(status().isNoContent());
        write(delete(FRIENDS + "/{friendId}", OTHER)).andExpect(status().isNotFound());
    }

    @Test
    void lookupAndSendUseTheExactCaseOfAnAsciiCode() throws Exception {
        String mixedTag = "Ab12Cd34";
        String otherCase = "ab12cd34";
        String mixedBody = "{\"friendTag\":\"" + mixedTag + "\"}";
        String otherCaseBody = "{\"friendTag\":\"" + otherCase + "\"}";
        when(friends.findByTag(mixedTag)).thenReturn(Optional.of(new Target(OTHER, "별이")));
        when(friends.findRelation(MEMBER, OTHER)).thenReturn(Optional.empty());
        when(friends.send(MEMBER, OTHER)).thenReturn(Optional.of(RELATION_ID));

        write(json(post(LOOKUP), mixedBody)).andExpect(status().isOk());
        write(json(post(REQUESTS), mixedBody)).andExpect(status().isCreated());
        write(json(post(LOOKUP), otherCaseBody)).andExpect(status().isNotFound());
        write(json(post(REQUESTS), otherCaseBody)).andExpect(status().isNotFound());
        verify(friends, times(2)).findByTag(mixedTag);
        verify(friends, times(2)).findByTag(otherCase);
        verify(friends).findRelation(MEMBER, OTHER);
        verify(friends).send(MEMBER, OTHER);
        verifyNoMoreInteractions(friends);
    }

    @Test
    void validatesCodesBodiesIdsAndDirectionBeforeUsingTheRepository() throws Exception {
        for (String bad : List.of("", "{}", "null", "[]", "{\"friendTag\":12345678}",
                "{\"friendTag\":\"AB12CD3\"}", "{\"friendTag\":\"AB12CD34 \"}", "{\"friendTag\":\"ＡB12CD34\"}",
                TAG_BODY + "{}", "{\"friendTag\":\"AB12CD34\",\"friendTag\":\"AB12CD34\"}",
                "{\"friendTag\":\"AB12CD34\",\"userId\":1}")) {
            write(json(post(LOOKUP), bad)).andExpect(status().isBadRequest());
            write(json(post(REQUESTS), bad)).andExpect(status().isBadRequest());
        }
        write(json(post(LOOKUP), " ".repeat(65_537))).andExpect(status().is(413));
        write(json(patch(RELATION, RELATION_ID), "{\"action\":\"ACCEPT\"}")).andExpect(status().isBadRequest());
        write(delete(RELATION, "9223372036854775808")).andExpect(status().isBadRequest());
        write(delete(FRIENDS + "/{friendId}", "01")).andExpect(status().isBadRequest());
        mvc.perform(get(REQUESTS).session(member)).andExpect(status().isBadRequest());
        mvc.perform(get(REQUESTS).session(member).param("direction", "incoming", "outgoing"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(friends);
    }

    @Test
    void rejectsSelfRequestsAndUnknownCodesAndDoesNotLeakDatabaseDetails() throws Exception {
        when(friends.findByTag(TAG)).thenReturn(Optional.of(new Target(MEMBER, null)), Optional.empty(), Optional.empty());
        write(json(post(REQUESTS), TAG_BODY)).andExpect(status().isBadRequest());
        write(json(post(REQUESTS), TAG_BODY)).andExpect(status().isNotFound());
        write(json(post(LOOKUP), TAG_BODY)).andExpect(status().isNotFound());
        verify(friends, times(3)).findByTag(TAG);
        verifyNoMoreInteractions(friends);
        when(friends.findFriends(MEMBER)).thenThrow(new DataAccessResourceFailureException("synthetic private data"));
        mvc.perform(get(FRIENDS).session(member)).andExpect(status().isServiceUnavailable()).andExpect(content().string(""));
    }

    @Test
    void requiresSessionAndSameSessionCsrfAndAllowsLocalPreflight() throws Exception {
        mvc.perform(get(FRIENDS)).andExpect(status().isUnauthorized());
        mvc.perform(get(REQUESTS).param("direction", "incoming")).andExpect(status().isUnauthorized());
        var otherToken = csrf(session(OTHER), OTHER);
        List<Supplier<MockHttpServletRequestBuilder>> attempts = List.of(
                () -> json(post(LOOKUP), TAG_BODY), () -> json(post(REQUESTS), TAG_BODY),
                () -> json(patch(RELATION, RELATION_ID), "{\"action\":\"accept\"}"),
                () -> delete(RELATION, RELATION_ID), () -> delete(FRIENDS + "/{friendId}", OTHER));
        for (var request : attempts) {
            mvc.perform(request.get()).andExpect(status().isUnauthorized());
            mvc.perform(request.get().session(member)).andExpect(status().isForbidden());
            mvc.perform(request.get().session(member).header(CSRF, otherToken)).andExpect(status().isForbidden());
        }
        mvc.perform(options(LOOKUP).header(HttpHeaders.ORIGIN, ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Content-Type, " + CSRF))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ORIGIN))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"));
        verifyNoInteractions(friends);
    }

    private void expectConflict(String relationStatus, String message) throws Exception {
        write(json(post(REQUESTS), TAG_BODY)).andExpect(status().isConflict()).andExpect(content().json("""
                {"relationStatus":"%s","message":"%s"}
                """.formatted(relationStatus, message), JsonCompareMode.STRICT));
    }

    private ResultActions write(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request.session(member).header(CSRF, token));
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String csrf(MockHttpSession session, long id) throws Exception {
        when(users.findProfileById(id)).thenReturn(Optional.of(new UserProfile(id, null, null, null, List.of(), null)));
        String csrf = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
        assertThat(csrf).isNotBlank();
        return csrf;
    }

    private static MockHttpSession session(long userId) {
        var now = Instant.now();
        var token = new OidcIdToken("synthetic", now, now.plusSeconds(60), Map.of("sub", "friend-test-" + userId));
        var user = new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, token), userId, false);
        var session = new MockHttpSession();
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, new SecurityContextImpl(
                UsernamePasswordAuthenticationToken.authenticated(user, null, AuthorityUtils.NO_AUTHORITIES)));
        return session;
    }
}
