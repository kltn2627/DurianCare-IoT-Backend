package com.duriancare.cultivation.repository;

import com.duriancare.cultivation.domain.AgriculturalInputCode;
import java.util.Optional;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface AgriculturalInputCodeRepository extends MongoRepository<AgriculturalInputCode, String> {
    Optional<AgriculturalInputCode> findByOwnerUserIdAndCode(String ownerUserId, String code);
}
