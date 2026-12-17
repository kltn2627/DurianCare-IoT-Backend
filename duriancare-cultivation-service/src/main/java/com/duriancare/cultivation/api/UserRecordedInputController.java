package com.duriancare.cultivation.api;

import com.duriancare.cultivation.domain.ActiveIngredientSnapshot;
import com.duriancare.cultivation.domain.AgriculturalInput;
import com.duriancare.cultivation.domain.AgriculturalInputCode;
import com.duriancare.cultivation.domain.InputCategory;
import com.duriancare.cultivation.service.UserRecordedInputService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Supplies a farm user enters for their own care log, and the package codes linked to them. */
@RestController
@RequestMapping("/api/v1/agricultural-inputs")
public class UserRecordedInputController {

    private final UserRecordedInputService service;

    public UserRecordedInputController(UserRecordedInputService service) {
        this.service = service;
    }

    @PostMapping("/user-recorded")
    @ResponseStatus(HttpStatus.CREATED)
    AgriculturalInput record(@Valid @RequestBody RecordRequest request, @RequestHeader("X-Auth-User-Id") String userId) {
        return service.record(userId, request);
    }

    @GetMapping("/resolve-code")
    CodeResolution resolveCode(@RequestParam String code, @RequestHeader("X-Auth-User-Id") String userId) {
        AgriculturalInput input = service.resolveCode(userId, code).orElse(null);
        return new CodeResolution(input != null, input);
    }

    @PostMapping("/code-mappings")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void mapCode(@Valid @RequestBody CodeMappingRequest request, @RequestHeader("X-Auth-User-Id") String userId) {
        service.mapCode(userId, request);
    }

    public record RecordRequest(
            @NotBlank @Size(max = 200) String productName,
            @Size(max = 200) String tradeName,
            @Size(max = 200) String manufacturer,
            @Size(max = 100) String registrationNumber,
            InputCategory category,
            @Size(max = 30) String unit,
            @PositiveOrZero @Max(730) Integer preHarvestIntervalDays,
            @Size(max = 20) List<@NotNull ActiveIngredientSnapshot> activeIngredients,
            @NotNull AgriculturalInput.RecordSource source,
            @DecimalMin("0") @DecimalMax("1") Double ocrConfidence) {
    }

    public record CodeMappingRequest(
            @NotBlank @Size(max = 512) String code,
            @NotNull AgriculturalInputCode.CodeType codeType,
            @NotBlank String agriculturalInputId) {
    }

    public record CodeResolution(boolean found, AgriculturalInput agriculturalInput) {
    }
}
