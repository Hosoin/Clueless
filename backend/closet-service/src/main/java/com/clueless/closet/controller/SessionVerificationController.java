package com.clueless.closet.controller;

import com.clueless.closet.service.ClosetOidcUser;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SessionVerificationController {

    // The closet security filter chain authenticates the session and validates the masked token before dispatch.
    @PostMapping(path = "/api/internal/session/verify", produces = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<VerifiedSession> verify(@AuthenticationPrincipal ClosetOidcUser user) {
        if (user == null || user.userId() <= 0) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(CacheControl.noStore()).build();
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new VerifiedSession(Long.toString(user.userId())));
    }

    record VerifiedSession(String id) { }
}
