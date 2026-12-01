package com.clueless.closet.controller;

import com.clueless.closet.service.forecastSevice;
import com.clueless.closet.service.forecastSevice.ForecastResponse;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

@RestController
@CrossOrigin(origins = 
    /* .env에 환경변수 설정 후 교체 */
    "http://localhost:5173"
    , allowCredentials = "true")
@RequestMapping("/api/weather")
public class forecastController {

    private final forecastSevice forecasts;

    public forecastController(forecastSevice forecasts) {
        this.forecasts = forecasts;
    }

    /* 1. nx, ny로 기상청 단기예보 받기 */
    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ForecastResponse getForecast(@RequestParam int nx, @RequestParam int ny) {
        if (nx < 1 || nx > 149 || ny < 1 || ny > 253) {
            throw new ResponseStatusException(BAD_REQUEST, "nx and ny must be valid forecast grid coordinates");
        }
        return forecasts.getForecast(nx, ny);
    }
}
