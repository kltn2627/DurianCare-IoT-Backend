package com.duriancare.search.service.impl;

import co.elastic.clients.elasticsearch._types.query_dsl.Operator;
import co.elastic.clients.elasticsearch._types.query_dsl.TextQueryType;
import com.duriancare.search.dto.SearchIndexRequest;
import com.duriancare.search.entity.SearchDocument;
import com.duriancare.search.repository.SearchDocumentRepository;
import com.duriancare.search.service.SearchService;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.elasticsearch.client.elc.NativeQuery;
import org.springframework.data.elasticsearch.core.ElasticsearchOperations;
import org.springframework.data.elasticsearch.core.SearchHit;
import org.springframework.data.elasticsearch.core.SearchHits;
import org.springframework.stereotype.Service;

@Service
public class SearchServiceImpl implements SearchService {

    private final SearchDocumentRepository repository;
    private final ElasticsearchOperations operations;

    public SearchServiceImpl(SearchDocumentRepository repository, ElasticsearchOperations operations) {
        this.repository = repository;
        this.operations = operations;
    }

    @Override
    public SearchDocument index(SearchIndexRequest request) {
        SearchDocument document = new SearchDocument();
        document.setId(request.id());
        document.setType(request.type());
        document.setTitle(request.title());
        document.setContent(request.content());
        document.setMetadata(request.metadata());
        document.setUpdatedAt(Instant.now());
        return repository.save(document);
    }

    @Override
    public Page<SearchDocument> search(String query, String type, Pageable pageable) {
        String normalizedQuery = query == null ? "" : query.trim();
        if (normalizedQuery.isEmpty()) {
            return Page.empty(pageable);
        }
        SearchHits<SearchDocument> hits = operations.search(
                buildQuery(normalizedQuery, normalizeType(type), pageable), SearchDocument.class);
        List<SearchDocument> documents = hits.getSearchHits().stream().map(SearchHit::getContent).toList();
        return new PageImpl<>(documents, pageable, hits.getTotalHits());
    }

    /** Every word must match in the title or in the content; the last word may be unfinished (search as you type). */
    static NativeQuery buildQuery(String text, String type, Pageable pageable) {
        return NativeQuery.builder()
                .withQuery(query -> query.bool(bool -> {
                    bool.must(must -> must.multiMatch(match -> match
                            .query(text)
                            .fields("title^3", "content")
                            .type(TextQueryType.BoolPrefix)
                            .operator(Operator.And)));
                    if (type != null) {
                        bool.filter(filter -> filter.term(term -> term.field("type").value(type)));
                    }
                    return bool;
                }))
                .withPageable(PageRequest.of(pageable.getPageNumber(), pageable.getPageSize(), indexSort(pageable.getSort())))
                .build();
    }

    /** "title" is analysed text and cannot be sorted on; its keyword sub-field can. */
    private static Sort indexSort(Sort sort) {
        return Sort.by(sort.stream()
                .map(order -> order.getProperty().equals("title") ? order.withProperty("title.sort") : order)
                .toList());
    }

    private String normalizeType(String type) {
        if (type == null || type.isBlank()) {
            return null;
        }
        return type.trim().toUpperCase(Locale.ROOT);
    }
}
