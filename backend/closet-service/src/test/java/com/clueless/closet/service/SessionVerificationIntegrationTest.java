package com.clueless.closet.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.clueless.closet.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:postgresql://localhost:1/binding_test",
        "spring.datasource.username=binding_test", "spring.datasource.password=synthetic",
        "DB_CA_CERT=synthetic CA.pem", "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET="
})
@Import(SessionVerificationIntegrationTest.Sessions.class)
class SessionVerificationIntegrationTest {
    private static final String VERIFY = "/api/internal/session/verify";
    private static final long USER_ID = 9_007_199_254_740_993L;

    @LocalServerPort
    private int port;

    @MockitoBean
    private UserRepository users;

    @Test
    void authenticatesWithEitherOfTwoMaskedRepresentationsFromMeButNotAnotherSessionsToken() throws Exception {
        when(users.findProfileById(USER_ID)).thenReturn(Optional.of(
                new UserRepository.UserProfile(USER_ID, "synthetic", "nickname", "synthetic@example.invalid", List.of(), null)));
        try (var client = HttpClient.newHttpClient()) {
            var member = create(client, "member");
            var firstMask = tokenFromMe(client, member.cookie());
            var secondMask = tokenFromMe(client, member.cookie());
            assertThat(secondMask).isNotBlank().isNotEqualTo(firstMask);
            for (String token : new String[] {firstMask, secondMask}) {
                var response = verifySession(client, member.cookie(), token);
                assertThat(response.statusCode()).isEqualTo(200);
                assertThat(new JsonMapper().readTree(response.body())).isEqualTo(new JsonMapper().readTree(
                        "{\"id\":\"" + USER_ID + "\"}"));
                assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
                assertThat(response.headers().map()).doesNotContainKeys("Set-Cookie", "X-CSRF-TOKEN", "Location");
            }
            assertThat(verifySession(client, member.cookie(), create(client, "member").csrf()).statusCode()).isEqualTo(403);
            assertThat(verifySession(client, member.cookie(), null).statusCode()).isEqualTo(403);
            var anonymous = create(client, "anonymous");
            assertThat(verifySession(client, anonymous.cookie(), anonymous.csrf()).statusCode()).isEqualTo(401);
            var wrongPrincipal = create(client, "non-closet");
            assertThat(verifySession(client, wrongPrincipal.cookie(), wrongPrincipal.csrf()).statusCode()).isEqualTo(401);
        }
        verify(users, times(2)).findProfileById(USER_ID);
        verifyNoMoreInteractions(users);
    }

    private String tokenFromMe(HttpClient client, String cookie) throws Exception {
        var reply = client.send(request("/api/auth/me", cookie, null).GET().build(), HttpResponse.BodyHandlers.discarding());
        assertThat(reply.statusCode()).isEqualTo(200);
        return reply.headers().firstValue("X-CSRF-TOKEN").orElseThrow();
    }

    private Session create(HttpClient client, String kind) throws Exception {
        var reply = client.send(request("/test", null, null).header("X-Create-Test-Session", kind).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(reply.statusCode()).isEqualTo(200);
        return new Session(reply.headers().firstValue("Set-Cookie").orElseThrow().split(";", 2)[0], reply.body());
    }

    private HttpResponse<String> verifySession(HttpClient client, String cookie, String csrf) throws Exception {
        return client.send(request(VERIFY, cookie, csrf).POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString());
    }

    private HttpRequest.Builder request(String path, String cookie, String csrf) {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path));
        if (cookie != null) {
            builder.header("Cookie", cookie);
        }
        if (csrf != null) {
            builder.header("X-CSRF-TOKEN", csrf);
        }
        return builder;
    }

    private record Session(String cookie, String csrf) { }

    @TestConfiguration(proxyBeanMethods = false)
    static class Sessions {
        @Bean
        TestSessions testSessions() {
            return new TestSessions();
        }
    }

    @RestController
    static class TestSessions {
        @GetMapping(path = "/test", headers = "X-Create-Test-Session")
        String create(@RequestHeader("X-Create-Test-Session") String kind, HttpServletRequest request, CsrfToken csrf) {
            if (!kind.equals("anonymous")) {
                var now = Instant.now();
                var token = new OidcIdToken("synthetic", now, now.plusSeconds(60), Map.of("sub", "session-test"));
                Object principal = kind.equals("member")
                        ? new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, token), USER_ID, false)
                        : "non-closet";
                var security = SecurityContextHolder.createEmptyContext();
                security.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                        principal, null, AuthorityUtils.NO_AUTHORITIES));
                request.getSession().setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, security);
            }
            return csrf.getToken();
        }

    }
}
