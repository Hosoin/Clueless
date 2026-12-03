package com.clueless.recommendation.controller;

import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.TodayService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 오늘 받은 추천 목록 + 남은 횟수 (#191). 이 서비스의 다른 API처럼 세션 쿠키와 X-CSRF-TOKEN 헤더가 필요하다. */
@RestController
@RequestMapping("/api/outfits")
public class TodayController {
    private final ClosetBridge closet;
    private final TodayService today;

    public TodayController(ClosetBridge closet, TodayService today) {
        this.closet = closet;
        this.today = today;
    }

    @GetMapping(path = "/today", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<TodayService.Today> today(HttpServletRequest request) {
        long userId = closet.requireUser(request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(today.today(userId));
    }
}
