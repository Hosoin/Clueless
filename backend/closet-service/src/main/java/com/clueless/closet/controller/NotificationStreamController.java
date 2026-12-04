package com.clueless.closet.controller;

import java.io.IOException;
import java.util.Objects;

import com.clueless.closet.notification.NotificationStreams;
import com.clueless.closet.service.ClosetOidcUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.WebAsyncUtils;

@RestController
public class NotificationStreamController {
    private final NotificationStreams streams;

    public NotificationStreamController(NotificationStreams streams) {
        this.streams = streams;
    }

    @GetMapping(path = "/api/notifications/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public void stream(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request,
            HttpServletResponse response) throws IOException {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        if (!hasCookiePrincipal(principal, request)) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            return;
        }
        response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        response.setCharacterEncoding("UTF-8");
        var async = Objects.requireNonNull(WebAsyncUtils.getAsyncManager(request).getAsyncWebRequest());
        streams.open(principal.userId(), request.getRequestedSessionId(), async, response);
    }

    // Spring maps HEAD to GET by default. Reject it without starting an async response.
    @RequestMapping(path = "/api/notifications/stream", method = RequestMethod.HEAD)
    public void head(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        if (!hasCookiePrincipal(principal, request) || !request.isRequestedSessionIdValid()) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            return;
        }
        response.setHeader(HttpHeaders.ALLOW, "GET");
        response.setStatus(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
    }

    private static boolean hasCookiePrincipal(ClosetOidcUser principal, HttpServletRequest request) {
        return principal != null && principal.userId() > 0 && request.isRequestedSessionIdFromCookie();
    }
}
