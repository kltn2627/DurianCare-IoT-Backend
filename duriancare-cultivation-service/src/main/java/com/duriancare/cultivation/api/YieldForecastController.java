package com.duriancare.cultivation.api;

import com.duriancare.cultivation.domain.TreeYieldObservation;
import com.duriancare.cultivation.domain.YieldForecastSetting;
import com.duriancare.cultivation.security.CultivationActor;
import com.duriancare.cultivation.service.YieldForecastService;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Yield forecast endpoints; every path sits under /api/v1/cultivation-seasons/**, which the gateway routes here. */
@RestController
@RequestMapping("/api/v1/cultivation-seasons/{seasonId}")
public class YieldForecastController {
    private final YieldForecastService service;

    public YieldForecastController(YieldForecastService service) {
        this.service = service;
    }

    @GetMapping("/zones/{zoneId}/yield-forecast")
    public YieldForecastService.Forecast forecast(@PathVariable String seasonId, @PathVariable String zoneId,
            @RequestHeader("X-Auth-User-Id") String userId,
            @RequestHeader(value = "X-Auth-Email", required = false) String email,
            @RequestHeader("X-Auth-Role") String role) {
        return service.forecast(new CultivationActor(userId, email, role), seasonId, zoneId);
    }

    @PutMapping("/zones/{zoneId}/yield-forecast-settings")
    public YieldForecastSetting settings(@PathVariable String seasonId, @PathVariable String zoneId,
            @RequestBody YieldForecastService.SettingsRequest request,
            @RequestHeader("X-Auth-User-Id") String userId,
            @RequestHeader(value = "X-Auth-Email", required = false) String email,
            @RequestHeader("X-Auth-Role") String role) {
        return service.updateSettings(new CultivationActor(userId, email, role), seasonId, zoneId, request);
    }

    @GetMapping("/zones/{zoneId}/yield-history")
    public List<YieldForecastService.SeasonHistory> history(@PathVariable String seasonId, @PathVariable String zoneId,
            @RequestHeader("X-Auth-User-Id") String userId,
            @RequestHeader(value = "X-Auth-Email", required = false) String email,
            @RequestHeader("X-Auth-Role") String role) {
        return service.history(new CultivationActor(userId, email, role), seasonId, zoneId);
    }

    @PostMapping("/zones/{zoneId}/trees/{treeId}/yield-observations")
    @ResponseStatus(HttpStatus.CREATED)
    public TreeYieldObservation record(@PathVariable String seasonId, @PathVariable String zoneId, @PathVariable String treeId,
            @RequestBody YieldForecastService.ObservationRequest request,
            @RequestHeader("X-Auth-User-Id") String userId,
            @RequestHeader(value = "X-Auth-Email", required = false) String email,
            @RequestHeader("X-Auth-Role") String role) {
        return service.record(new CultivationActor(userId, email, role), seasonId, treeId, zoneId, request);
    }

    @GetMapping("/trees/{treeId}/yield-observations")
    public List<TreeYieldObservation> observations(@PathVariable String seasonId, @PathVariable String treeId,
            @RequestHeader("X-Auth-User-Id") String userId,
            @RequestHeader(value = "X-Auth-Email", required = false) String email,
            @RequestHeader("X-Auth-Role") String role) {
        return service.listForTree(new CultivationActor(userId, email, role), seasonId, treeId);
    }
}
