package com.clueless.closet.controller;

import com.clueless.closet.service.FashionTrendService;
import com.clueless.closet.service.FashionTrendService.Trends;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class FashionTrendController {

    private final FashionTrendService trends;

    public FashionTrendController(FashionTrendService trends) {
        this.trends = trends;
    }

    @GetMapping("/api/fashion/trends")
    public ResponseEntity<Trends> current() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(trends.current());
    }
}
