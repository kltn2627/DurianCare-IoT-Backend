package com.duriancare.cultivation.service;

import com.duriancare.cultivation.api.UserRecordedInputController.CodeMappingRequest;
import com.duriancare.cultivation.api.UserRecordedInputController.RecordRequest;
import com.duriancare.cultivation.domain.AgriculturalInput;
import com.duriancare.cultivation.domain.AgriculturalInput.UserRecordedMetadata;
import com.duriancare.cultivation.domain.AgriculturalInputCode;
import com.duriancare.cultivation.domain.BiologicalLevel;
import com.duriancare.cultivation.domain.InputCategory;
import com.duriancare.cultivation.domain.InputStatus;
import com.duriancare.cultivation.repository.AgriculturalInputCodeRepository;
import com.duriancare.cultivation.repository.AgriculturalInputRepository;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

@Service
public class UserRecordedInputService {

    private final AgriculturalInputRepository inputs;
    private final AgriculturalInputCodeRepository codes;

    public UserRecordedInputService(AgriculturalInputRepository inputs, AgriculturalInputCodeRepository codes) {
        this.inputs = inputs;
        this.codes = codes;
    }

    /** Saving the same product name twice returns the first record, so the user's list has no duplicates. */
    public AgriculturalInput record(String userId, RecordRequest request) {
        String owner = requireUser(userId);
        String name = normalize(request.productName());
        Optional<AgriculturalInput> existing = inputs.findByStatus(InputStatus.USER_RECORDED).stream()
                .filter(input -> ownedBy(input, owner) && normalize(input.productName()).equalsIgnoreCase(name))
                .findFirst();
        if (existing.isPresent()) {
            return existing.get();
        }
        InputCategory category = request.category() == null ? InputCategory.OTHER : request.category();
        String id = UUID.randomUUID().toString();
        Instant now = Instant.now();
        return inputs.save(new AgriculturalInput(
                id, "USER-" + id.substring(0, 8).toUpperCase(Locale.ROOT), name, trim(request.tradeName()),
                trim(request.manufacturer()), trim(request.registrationNumber()), category, levelOf(category), null,
                trim(request.unit()), request.activeIngredients() == null ? List.of() : List.copyOf(request.activeIngredients()),
                List.of(), null, null, request.preHarvestIntervalDays(), null, List.of(), List.of("DURIAN"), List.of(),
                List.of(), null, List.of(), InputStatus.USER_RECORDED, null, null, now, now,
                new UserRecordedMetadata(now, owner, request.source(), request.ocrConfidence())));
    }

    public Optional<AgriculturalInput> resolveCode(String userId, String code) {
        return codes.findByOwnerUserIdAndCode(requireUser(userId), code.trim())
                .flatMap(mapping -> inputs.findById(mapping.agriculturalInputId()))
                .filter(UserRecordedInputService::usable);
    }

    public void mapCode(String userId, CodeMappingRequest request) {
        String owner = requireUser(userId);
        AgriculturalInput input = inputs.findById(request.agriculturalInputId())
                .filter(UserRecordedInputService::usable)
                .filter(item -> item.status() == InputStatus.VERIFIED || ownedBy(item, owner))
                .orElseThrow(() -> new NoSuchElementException("Agricultural input not found"));
        String code = request.code().trim();
        String id = codes.findByOwnerUserIdAndCode(owner, code).map(AgriculturalInputCode::id)
                .orElseGet(() -> UUID.randomUUID().toString());
        codes.save(new AgriculturalInputCode(id, owner, code, request.codeType(), input.id(), Instant.now()));
    }

    private static boolean usable(AgriculturalInput input) {
        return input.status() == InputStatus.VERIFIED || input.status() == InputStatus.USER_RECORDED;
    }

    private static boolean ownedBy(AgriculturalInput input, String userId) {
        return input.userRecordedMetadata() != null && userId.equals(input.userRecordedMetadata().recordedBy());
    }

    private static BiologicalLevel levelOf(InputCategory category) {
        return switch (category) {
            case CHEMICAL_PESTICIDE -> BiologicalLevel.CHEMICAL;
            case BIOLOGICAL_CONTROL, BENEFICIAL_ORGANISM, MICROBIAL_FERTILIZER, ORGANIC_FERTILIZER ->
                BiologicalLevel.BIOLOGICAL;
            default -> BiologicalLevel.UNKNOWN;
        };
    }

    private static String requireUser(String userId) {
        if (!StringUtils.hasText(userId)) {
            throw new IllegalArgumentException("Authenticated user is required");
        }
        return userId.trim();
    }

    private static String normalize(String value) {
        return value.trim().replaceAll("\\s+", " ");
    }

    private static String trim(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }
}
