package com.duriancare.cultivation.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.convert.MappingMongoConverter;
import org.springframework.data.mongodb.core.convert.MongoCustomConversions;
import org.springframework.data.mongodb.core.convert.NoOpDbRefResolver;
import org.springframework.data.mongodb.core.mapping.MongoMappingContext;

/** Documents written before the supply fields existed must still be readable. */
class StoredDocumentMappingTest {

    private final MappingMongoConverter converter = converter();

    private static MappingMongoConverter converter() {
        MongoCustomConversions conversions = new MongoCustomConversions(List.of());
        MongoMappingContext context = new MongoMappingContext();
        context.setSimpleTypeHolder(conversions.getSimpleTypeHolder());
        MappingMongoConverter converter = new MappingMongoConverter(NoOpDbRefResolver.INSTANCE, context);
        converter.setCustomConversions(conversions);
        converter.afterPropertiesSet();
        return converter;
    }

    @Test
    void readsOlderActivity() {
        CultivationActivity activity = converter.read(CultivationActivity.class,
                new Document("_id", "a1").append("title", "Tưới").append("status", "SCHEDULED")
                        .append("approvalRequired", false));

        assertThat(activity.title()).isEqualTo("Tưới");
        assertThat(activity.agriculturalInputIds()).isEmpty();
    }

    @Test
    void readsOlderInput() {
        AgriculturalInput input = converter.read(AgriculturalInput.class,
                new Document("_id", "i1").append("productName", "Phân").append("status", "VERIFIED"));

        assertThat(input.status()).isEqualTo(InputStatus.VERIFIED);
        assertThat(input.userRecordedMetadata()).isNull();
    }
}
