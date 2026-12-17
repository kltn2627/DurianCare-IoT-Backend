package com.duriancare.cultivation.domain;

import java.util.List;

public record AgriculturalInputSnapshot(
        String code,
        String productName,
        String tradeName,
        String manufacturer,
        InputCategory category,
        BiologicalLevel biologicalLevel,
        Integer preHarvestIntervalDays,
        List<ActiveIngredientSnapshot> activeIngredients,
        List<String> allowedMarketCodes,
        List<String> prohibitedMarketCodes,
        InputStatus verificationStatus,
        AgriculturalInput.UserRecordedMetadata userRecordedMetadata) {

    @org.springframework.data.annotation.PersistenceCreator
    public AgriculturalInputSnapshot {
        activeIngredients = activeIngredients == null ? List.of() : List.copyOf(activeIngredients);
        allowedMarketCodes = allowedMarketCodes == null ? List.of() : List.copyOf(allowedMarketCodes);
        prohibitedMarketCodes = prohibitedMarketCodes == null ? List.of() : List.copyOf(prohibitedMarketCodes);
    }

    /** Snapshot of a supply verified by an administrator. */
    public AgriculturalInputSnapshot(String code, String productName, String tradeName, String manufacturer,
            InputCategory category, BiologicalLevel biologicalLevel, Integer preHarvestIntervalDays,
            List<ActiveIngredientSnapshot> activeIngredients, List<String> allowedMarketCodes,
            List<String> prohibitedMarketCodes) {
        this(code, productName, tradeName, manufacturer, category, biologicalLevel, preHarvestIntervalDays,
                activeIngredients, allowedMarketCodes, prohibitedMarketCodes, InputStatus.VERIFIED, null);
    }
}
