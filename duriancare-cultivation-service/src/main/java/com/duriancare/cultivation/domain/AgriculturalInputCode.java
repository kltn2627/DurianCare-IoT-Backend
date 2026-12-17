package com.duriancare.cultivation.domain;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.mapping.Document;

/** QR code or barcode on a package, linked by a user to a supply. Links are private to that user. */
@Document(collection = "agricultural_input_codes")
@CompoundIndex(name = "input_code_owner_idx", def = "{'ownerUserId': 1, 'code': 1}", unique = true)
public record AgriculturalInputCode(
        @Id String id,
        String ownerUserId,
        String code,
        CodeType codeType,
        String agriculturalInputId,
        Instant updatedAt) {

    public enum CodeType {
        QR, BARCODE
    }
}
