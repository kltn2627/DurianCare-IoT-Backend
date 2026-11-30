package com.duriancare.cultivation.domain;

import java.math.BigDecimal;
import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;

/** Farmer-entered forecast inputs for one season and zone; id is "{seasonId}:{zoneId}". */
@Document(collection = "yield_forecast_settings")
public record YieldForecastSetting(
        @Id String id,
        String seasonId,
        String zoneId,
        BigDecimal defaultAverageFruitWeightKg,
        BigDecimal expectedPricePerKg,
        String currencyCode,
        String updatedBy,
        Instant updatedAt) {

    public static String idOf(String seasonId, String zoneId) {
        return seasonId + ":" + zoneId;
    }
}
