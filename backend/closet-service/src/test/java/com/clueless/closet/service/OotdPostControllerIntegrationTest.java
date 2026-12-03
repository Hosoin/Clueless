package com.clueless.closet.service;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.clueless.closet.repository.OotdPostRepository;
import com.clueless.closet.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockPart;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY=",
        "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/ootd_mock",
        "spring.datasource.username=synthetic", "spring.datasource.password=synthetic", "DB_CA_CERT=synthetic.pem",
        "server.error.include-message=always", "server.error.include-stacktrace=always"
})
class OotdPostControllerIntegrationTest {

    static final String POSTS = "/api/community/posts";
    private static final long USER = 5_000_000_000L;
    private static final long POST = 9_007_199_254_740_993L;
    private static final String CSRF = "X-CSRF-TOKEN";

    @MockitoBean private OotdPostRepository posts;
    @MockitoBean private OotdPostService service;
    @MockitoBean private UserRepository users;

    private MockMvc mvc;
    private MockHttpSession member;
    private String csrf;

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        member = memberSession(USER);
        when(users.findProfileById(USER)).thenReturn(Optional.of(new UserRepository.UserProfile(USER, null, null, null, List.of(), null)));
        csrf = mvc.perform(get("/api/auth/me").session(member)).andExpect(status().isOk())
                .andExpect(header().exists(CSRF)).andReturn().getResponse().getHeader(CSRF);
    }

    @Test
    void servesEvenSvgOnlyThroughAuthenticatedSandboxedNoStoreResponse() throws Exception {
        byte[] svg = "<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes(UTF_8);
        when(service.image(USER, POST)).thenReturn(new OotdPostService.Image(svg, MediaType.valueOf("image/svg+xml")));
        String url = POSTS + "/" + POST + "/image";
        mvc.perform(get(url)).andExpect(status().isUnauthorized());
        mvc.perform(get(url).session(member)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", allOf(containsString("private"), containsString("no-store"))))
                .andExpect(header().string("Content-Security-Policy", "sandbox; default-src 'none'"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentType("image/svg+xml")).andExpect(content().bytes(svg));
        verify(service).image(USER, POST);
    }

    @Test
    void requiresSessionAndCsrfForEveryWriteAndAllowsPartialMultipart() throws Exception {
        var url = POSTS + "/" + POST;
        String maxCaption = "🧥".repeat(500);
        when(service.create(eq(USER), eq(maxCaption), any())).thenReturn(POST);
        mvc.perform(multipart(POSTS).part(caption(maxCaption), photo())).andExpect(status().isUnauthorized());
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("new"))).andExpect(status().isUnauthorized());
        mvc.perform(delete(url)).andExpect(status().isUnauthorized());
        mvc.perform(multipart(POSTS).part(caption(maxCaption), photo()).session(member)).andExpect(status().isForbidden());
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("new")).session(member).header(CSRF, "invalid"))
                .andExpect(status().isForbidden());
        mvc.perform(delete(url).session(member)).andExpect(status().isForbidden());
        verifyNoInteractions(service);
        mvc.perform(multipart(POSTS).part(caption(maxCaption), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.postId").value(Long.toString(POST)))
                .andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("\u0085new")).session(member).header(CSRF, csrf))
                .andExpect(status().isNoContent());
        verify(service).update(USER, POST, "\u0085new", null);
        mvc.perform(multipart(HttpMethod.PATCH, url).part(photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isNoContent());
        verify(service).update(eq(USER), eq(POST), eq(null), any());
        mvc.perform(delete(url).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        verify(service).delete(USER, POST);
    }

    @Test
    void rejectsMissingDuplicateUnexpectedAndInvalidFormParts() throws Exception {
        var forms = List.of(
                multipart(POSTS).part(caption("no image")),
                multipart(POSTS).part(photo()),
                multipart(POSTS).part(caption("caption"), photo(), photo()),
                multipart(POSTS).part(caption("\u3000\u00a0"), photo()),
                multipart(POSTS).part(caption("\u0085"), photo()),
                multipart(POSTS).part(caption("🧥".repeat(501)), photo()),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST).part(caption("\u0085")),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST).part(caption("a"), caption("b")),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST).part(new MockPart("authorId", new byte[]{1})),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST).part(new MockPart("caption", new byte[]{(byte) 0xff})),
                multipart(HttpMethod.PATCH, POSTS + "/" + POST).part(new MockPart("photo", "empty.png", new byte[0])));
        for (var form : forms) {
            mvc.perform(form.session(member).header(CSRF, csrf)).andExpect(status().isBadRequest());
        }
        verifyNoInteractions(service);
    }

    @Test
    void rejectsBadQueriesAndDoesNotLeakDbOrStorageErrorDetails() throws Exception {
        mvc.perform(get(POSTS).param("cursor", "", "a").session(member)).andExpect(status().isBadRequest());
        mvc.perform(get(POSTS).param("cursor", "not!encoded").session(member)).andExpect(status().isBadRequest());
        mvc.perform(get(POSTS + "/9223372036854775808").session(member)).andExpect(status().isBadRequest());
        verifyNoInteractions(posts, service);
        when(posts.find(USER, POST)).thenThrow(new DataAccessResourceFailureException("private SQL"));
        mvc.perform(get(POSTS + "/" + POST).session(member)).andExpect(status().isServiceUnavailable())
                .andExpect(content().string(""));
        when(service.image(USER, POST)).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "private key"));
        mvc.perform(get(POSTS + "/" + POST + "/image").session(member)).andExpect(status().isNotFound())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().string(""));
    }

    @Test
    void likeWritesRequireSessionAndCsrfAndValidatePostId() throws Exception {
        var url = POSTS + "/" + POST + "/like";
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, url)).andExpect(status().isUnauthorized());
            mvc.perform(request(method, url).session(member)).andExpect(status().isForbidden());
            mvc.perform(request(method, url).session(member).header(CSRF, "invalid")).andExpect(status().isForbidden());
            for (String invalid : List.of("abc", "0", "-1", "01", "9223372036854775808")) {
                mvc.perform(request(method, POSTS + "/" + invalid + "/like").session(member).header(CSRF, csrf))
                        .andExpect(status().isBadRequest());
            }
        }
        verifyNoInteractions(service);
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, url).session(member).header(CSRF, csrf).param("userId", "42"))
                    .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(content().string(""));
        }
        verify(service).like(USER, POST);
        verify(service).unlike(USER, POST);
    }

    @Test
    void likeWritesUseTheExistingNoStoreDbErrorResponse() throws Exception {
        var url = POSTS + "/" + POST + "/like";
        doThrow(new DataAccessResourceFailureException("private SQL")).when(service).like(USER, POST);
        doThrow(new DataAccessResourceFailureException("private SQL")).when(service).unlike(USER, POST);
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, url).session(member).header(CSRF, csrf))
                    .andExpect(status().isServiceUnavailable()).andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(content().string(""));
        }
    }

    static MockHttpSession memberSession(long user) {
        var now = Instant.now();
        var token = new OidcIdToken("synthetic", now, now.plusSeconds(60), Map.of("sub", "ootd-test-" + user));
        var principal = new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, token), user, false);
        var session = new MockHttpSession();
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, new SecurityContextImpl(
                UsernamePasswordAuthenticationToken.authenticated(principal, null, AuthorityUtils.NO_AUTHORITIES)));
        return session;
    }

    static MockPart caption(String caption) {
        return new MockPart("caption", caption.getBytes(UTF_8));
    }

    static MockPart photo() {
        var photo = new MockPart("photo", "example.png", new byte[]{1, 2, 3});
        photo.getHeaders().setContentType(MediaType.IMAGE_PNG);
        return photo;
    }
}
