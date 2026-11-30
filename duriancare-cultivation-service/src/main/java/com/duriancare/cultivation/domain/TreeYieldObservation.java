package com.duriancare.cultivation.domain;

import java.math.BigDecimal;
import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.mapping.Document;

/** One fruit count recorded for one tree in one season; the latest observation per tree is authoritative. */
@Document(collection = "tree_yield_observations")
@CompoundIndex(name = "yield_obs_season_zone_tree_idx", def = "{'seasonId': 1, 'zoneId': 1, 'treeId': 1, 'observedAt': -1}")
public record TreeYieldObservation(
        @Id String id,
        String treeId,
        String farmId,
        String zoneId,
        String seasonId,
        int fruitCount,
        BigDecimal averageFruitWeightKgOverride,
        Instant observedAt,
        String recordedBy,
        String note,
        Instant createdAt,
        Instant updatedAt) {
}
