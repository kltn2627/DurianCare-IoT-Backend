package com.duriancare.cultivation.repository;

import com.duriancare.cultivation.domain.TreeYieldObservation;
import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface TreeYieldObservationRepository extends MongoRepository<TreeYieldObservation, String> {

    List<TreeYieldObservation> findBySeasonIdAndZoneIdOrderByObservedAtDesc(String seasonId, String zoneId);

    List<TreeYieldObservation> findBySeasonIdAndTreeIdOrderByObservedAtDesc(String seasonId, String treeId);
}
