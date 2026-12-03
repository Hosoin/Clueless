package com.clueless.recommendation.controller;

import java.io.IOException;

import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.*;

/** 코디 추천·가상 피팅 API의 오류 본문 {"code":"..."} (OutfitController에서 옮김, 동작 같음). */
@RestControllerAdvice(assignableTypes = {OutfitController.class, FittingController.class, TodayController.class})
class OutfitErrors {

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<ErrorBody> status(ResponseStatusException error) {
        var reason = error.getReason();
        String code = reason != null && reason.matches("[A-Z][A-Z0-9_]{1,63}") ? reason : switch (error.getStatusCode().value()) {
            case 401 -> "AUTH_REQUIRED";
            case 403 -> "FORBIDDEN";
            case 503 -> "SERVICE_UNAVAILABLE";
            default -> "REQUEST_FAILED";
        };
        return ResponseEntity.status(error.getStatusCode()).headers(error.getHeaders()).cacheControl(CacheControl.noStore())
                .body(new ErrorBody(code));
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ErrorBody> databaseError() {
        return ResponseEntity.status(SERVICE_UNAVAILABLE).cacheControl(CacheControl.noStore()).body(new ErrorBody("DB_UNAVAILABLE"));
    }

    @ExceptionHandler(IOException.class)
    ResponseEntity<ErrorBody> unreadableRequest() {
        return status(OutfitController.invalid());
    }

    record ErrorBody(String code) { }
}
