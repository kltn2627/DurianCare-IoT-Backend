package com.duriancare.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.duriancare.auth.config.EngineerDocumentStorageProperties;
import com.duriancare.auth.controller.AuthController;
import com.duriancare.auth.exception.GlobalExceptionHandler;
import com.duriancare.auth.exception.ResourceNotFoundException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class EngineerDocumentAccessTest {

    private static final byte[] PDF = "%PDF-1.4 certificate".getBytes(StandardCharsets.UTF_8);

    @TempDir
    Path directory;

    private LocalEngineerDocumentStorageService storage() {
        return new LocalEngineerDocumentStorageService(new EngineerDocumentStorageProperties(
                false, null, null, null, null, null, directory.resolve("docs").toString(), null, 1024,
                List.of("application/pdf", "image/jpeg", "image/png")));
    }

    @Test
    void storedCertificateCanBeReadBack() {
        StoredEngineerDocument stored = storage().upload(UUID.randomUUID(), List.of(
                new MockMultipartFile("qualificationFiles", "bang.pdf", "application/pdf", PDF))).getFirst();

        assertThat(storage().load(stored.objectKey())).isEqualTo(PDF);
    }

    @Test
    void missingFileAndPathOutsideTheFolderAreRefused() {
        assertThatThrownBy(() -> storage().load("2026/12/17/none.pdf"))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> storage().load("../secret.txt"))
                .isInstanceOf(EngineerDocumentStorageException.class);
    }

    @Test
    void endpointReturnsTheFileInlineAndIsAdminOnly() throws Exception {
        UUID applicationId = UUID.randomUUID();
        UUID documentId = UUID.randomUUID();
        AuthService authService = mock(AuthService.class);
        when(authService.loadEngineerDocument(applicationId, documentId))
                .thenReturn(new EngineerDocumentContent("Bằng kỹ sư.pdf", "application/pdf", PDF));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AuthController(authService))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(get("/api/auth/admin/engineer-applications/{a}/documents/{d}", applicationId, documentId))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "application/pdf"))
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.startsWith("inline;")))
                .andExpect(content().bytes(PDF));

        assertThat(AuthController.class
                .getDeclaredMethod("getEngineerDocument", UUID.class, UUID.class)
                .getAnnotation(PreAuthorize.class).value()).isEqualTo("hasRole('ADMIN')");
    }
}
