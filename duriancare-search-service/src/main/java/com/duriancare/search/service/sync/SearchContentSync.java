package com.duriancare.search.service.sync;

import com.duriancare.search.entity.SearchDocument;
import com.duriancare.search.repository.SearchDocumentRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * Keeps the index equal to what users may read: published knowledge articles (auth-service) and the disease
 * profiles of the AI knowledge base. A source that cannot be read leaves its documents untouched.
 */
@Component
@ConditionalOnProperty(name = "duriancare.search.sync.enabled", havingValue = "true", matchIfMissing = true)
public class SearchContentSync {

    private static final Logger LOGGER = LoggerFactory.getLogger(SearchContentSync.class);
    private static final ParameterizedTypeReference<Map<String, Object>> MAP = new ParameterizedTypeReference<>() { };
    private static final DateTimeFormatter ARTICLE_DATE = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final ZoneId VIETNAM = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final int PAGE_SIZE = 50;
    static final String ARTICLE_PREFIX = "article-";
    static final String DISEASE_PREFIX = "disease-";
    static final List<String> DISEASE_CODES =
            List.of("ALGAL_LEAF_SPOT", "LEAF_BLIGHT", "PHOMOPSIS_LEAF_SPOT", "ALLOCARIDARA_ATTACK");

    private final RestClient authClient;
    private final RestClient aiClient;
    private final SearchDocumentRepository repository;

    public SearchContentSync(
            RestClient.Builder builder,
            SearchDocumentRepository repository,
            @Value("${duriancare.search.sync.auth-url:${AUTH_SERVICE_URL:http://localhost:8081}}") String authUrl,
            @Value("${duriancare.search.sync.ai-url:${AI_SERVICE_URL:http://localhost:8000}}") String aiUrl) {
        this.authClient = builder.clone().baseUrl(authUrl.replaceAll("/$", "")).build();
        this.aiClient = builder.clone().baseUrl(aiUrl.replaceAll("/$", "")).build();
        this.repository = repository;
    }

    @Scheduled(
            initialDelayString = "${duriancare.search.sync.initial-delay-ms:20000}",
            fixedDelayString = "${duriancare.search.sync.interval-ms:300000}")
    public void sync() {
        syncSource("knowledge articles", ARTICLE_PREFIX, this::fetchArticles);
        syncSource("disease profiles", DISEASE_PREFIX, this::fetchDiseases);
    }

    private void syncSource(String name, String prefix, java.util.function.Supplier<List<SearchDocument>> source) {
        try {
            List<SearchDocument> wanted = source.get();
            Map<String, SearchDocument> existing = new HashMap<>();
            repository.findAll().forEach(document -> {
                if (document.getId().startsWith(prefix)) {
                    existing.put(document.getId(), document);
                }
            });
            int saved = 0;
            for (SearchDocument document : wanted) {
                SearchDocument current = existing.remove(document.getId());
                if (current != null && document.getUpdatedAt() == null) {
                    document.setUpdatedAt(current.getUpdatedAt());
                }
                if (!same(current, document)) {
                    if (document.getUpdatedAt() == null) {
                        document.setUpdatedAt(Instant.now());
                    }
                    repository.save(document);
                    saved++;
                }
            }
            existing.keySet().forEach(repository::deleteById);
            if (saved > 0 || !existing.isEmpty()) {
                LOGGER.info("Search index: {} - {} saved, {} removed", name, saved, existing.size());
            }
        } catch (RuntimeException exception) {
            LOGGER.warn("Search index: {} could not be synchronised, retrying later ({})", name, exception.getMessage());
        }
    }

    private List<SearchDocument> fetchArticles() {
        List<SearchDocument> documents = new ArrayList<>();
        int page = 0;
        int totalPages;
        do {
            int current = page;
            Map<String, Object> body = authClient.get()
                    .uri(uri -> uri.path("/api/knowledge/articles")
                            .queryParam("page", current).queryParam("size", PAGE_SIZE).build())
                    .retrieve().body(MAP);
            if (body == null || !(body.get("articles") instanceof List<?> articles)
                    || !(body.get("totalPages") instanceof Number total)) {
                throw new IllegalStateException("unexpected article response");
            }
            for (Object item : articles) {
                if (item instanceof Map<?, ?> article && "PUBLISHED".equals(article.get("status"))) {
                    documents.add(document(
                            ARTICLE_PREFIX + article.get("id"), "ARTICLE", text(article.get("title")),
                            join(article.get("excerpt"), article.get("category"), article.get("tags")),
                            text(article.get("slug")), articleDate(article.get("updatedAt"))));
                }
            }
            totalPages = total.intValue();
            page++;
        } while (page < totalPages);
        return documents;
    }

    private List<SearchDocument> fetchDiseases() {
        List<SearchDocument> documents = new ArrayList<>();
        for (String code : DISEASE_CODES) {
            Map<String, Object> body = aiClient.get()
                    .uri("/api/v1/recommendations/{code}", code).retrieve().body(MAP);
            if (body == null || !(body.get("data") instanceof Map<?, ?> data)) {
                throw new IllegalStateException("unexpected disease response");
            }
            documents.add(document(
                    DISEASE_PREFIX + code, "DISEASE", text(data.get("vietnameseName")),
                    join(data.get("diseaseSummary"), data.get("favorableConditions"),
                            data.get("scientificName"), data.get("englishName")),
                    null, null));
        }
        return documents;
    }

    private static SearchDocument document(
            String id, String type, String title, String content, String slug, Instant updatedAt) {
        SearchDocument document = new SearchDocument();
        document.setId(id);
        document.setType(type);
        document.setTitle(title);
        document.setContent(content);
        document.setMetadata(slug == null ? Map.of() : Map.of("slug", slug));
        document.setUpdatedAt(updatedAt);
        return document;
    }

    private static boolean same(SearchDocument current, SearchDocument wanted) {
        return current != null
                && Objects.equals(current.getTitle(), wanted.getTitle())
                && Objects.equals(current.getContent(), wanted.getContent())
                && Objects.equals(current.getUpdatedAt(), wanted.getUpdatedAt())
                && Objects.equals(slug(current), slug(wanted));
    }

    private static Object slug(SearchDocument document) {
        return document.getMetadata() == null ? null : document.getMetadata().get("slug");
    }

    private static Instant articleDate(Object value) {
        try {
            return value == null ? null
                    : LocalDate.parse(value.toString(), ARTICLE_DATE).atStartOfDay(VIETNAM).toInstant();
        } catch (DateTimeParseException exception) {
            return null;
        }
    }

    private static String text(Object value) {
        return value == null ? "" : value.toString();
    }

    private static String join(Object... parts) {
        List<String> values = new ArrayList<>();
        for (Object part : parts) {
            String value = part instanceof List<?> list
                    ? String.join(", ", list.stream().map(String::valueOf).toList())
                    : text(part);
            if (!value.isBlank()) {
                values.add(value.trim());
            }
        }
        return String.join(" · ", values);
    }
}
