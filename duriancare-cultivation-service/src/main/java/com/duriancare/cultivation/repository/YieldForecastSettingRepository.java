package com.duriancare.cultivation.repository;

import com.duriancare.cultivation.domain.YieldForecastSetting;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface YieldForecastSettingRepository extends MongoRepository<YieldForecastSetting, String> {
}
