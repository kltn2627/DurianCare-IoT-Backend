package com.duriancare.cultivation.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.duriancare.cultivation.api.UserRecordedInputController.CodeMappingRequest;
import com.duriancare.cultivation.api.UserRecordedInputController.RecordRequest;
import com.duriancare.cultivation.domain.AgriculturalInput;
import com.duriancare.cultivation.domain.AgriculturalInputCode;
import com.duriancare.cultivation.domain.AgriculturalInputCode.CodeType;
import com.duriancare.cultivation.domain.BiologicalLevel;
import com.duriancare.cultivation.domain.InputCategory;
import com.duriancare.cultivation.domain.InputStatus;
import com.duriancare.cultivation.repository.AgriculturalInputCodeRepository;
import com.duriancare.cultivation.repository.AgriculturalInputRepository;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class UserRecordedInputServiceTest {

    private final Map<String, AgriculturalInput> stored = new LinkedHashMap<>();
    private final Map<String, AgriculturalInputCode> mapped = new LinkedHashMap<>();
    private UserRecordedInputService service;

    @BeforeEach
    void setUp() {
        AgriculturalInputRepository inputs = mock(AgriculturalInputRepository.class);
        AgriculturalInputCodeRepository codes = mock(AgriculturalInputCodeRepository.class);
        when(inputs.save(any(AgriculturalInput.class))).thenAnswer(call -> {
            AgriculturalInput input = call.getArgument(0);
            stored.put(input.id(), input);
            return input;
        });
        when(inputs.findByStatus(any())).thenAnswer(call -> List.copyOf(stored.values()));
        when(inputs.findById(anyString())).thenAnswer(call -> Optional.ofNullable(stored.get(call.<String>getArgument(0))));
        when(codes.save(any(AgriculturalInputCode.class))).thenAnswer(call -> {
            AgriculturalInputCode code = call.getArgument(0);
            mapped.put(code.ownerUserId() + "|" + code.code(), code);
            return code;
        });
        when(codes.findByOwnerUserIdAndCode(anyString(), anyString())).thenAnswer(call -> Optional.ofNullable(
                mapped.get(call.getArgument(0) + "|" + call.getArgument(1))));
        service = new UserRecordedInputService(inputs, codes);
    }

    private RecordRequest request(String name, InputCategory category) {
        return new RecordRequest(name, null, null, null, category, "ml", 7, null,
                AgriculturalInput.RecordSource.MANUAL, null);
    }

    @Test
    void recordsOncePerUserAndNeverAsVerified() {
        AgriculturalInput first = service.record("farmer-1", request("Thuốc  A", InputCategory.CHEMICAL_PESTICIDE));
        AgriculturalInput again = service.record("farmer-1", request("thuốc a", InputCategory.CHEMICAL_PESTICIDE));
        AgriculturalInput other = service.record("farmer-2", request("Thuốc A", InputCategory.CHEMICAL_PESTICIDE));

        assertThat(first.status()).isEqualTo(InputStatus.USER_RECORDED);
        assertThat(first.biologicalLevel()).isEqualTo(BiologicalLevel.CHEMICAL);
        assertThat(first.preHarvestIntervalDays()).isEqualTo(7);
        assertThat(again.id()).isEqualTo(first.id());
        assertThat(other.id()).isNotEqualTo(first.id());
    }

    @Test
    void codesArePrivateToTheUserWhoLinkedThem() {
        AgriculturalInput input = service.record("farmer-1", request("Phân B", InputCategory.ORGANIC_FERTILIZER));
        service.mapCode("farmer-1", new CodeMappingRequest("8930001", CodeType.BARCODE, input.id()));

        assertThat(service.resolveCode("farmer-1", "8930001")).contains(input);
        assertThat(service.resolveCode("farmer-2", "8930001")).isEmpty();
        assertThatThrownBy(() -> service.mapCode("farmer-2", new CodeMappingRequest("1", CodeType.QR, input.id())))
                .isInstanceOf(NoSuchElementException.class);
    }
}
