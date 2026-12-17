package com.duriancare.search.service.impl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.duriancare.search.dto.SearchIndexRequest;
import com.duriancare.search.entity.SearchDocument;
import com.duriancare.search.repository.SearchDocumentRepository;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.elasticsearch.client.elc.NativeQuery;
import org.springframework.data.elasticsearch.core.ElasticsearchOperations;

class SearchServiceImplTest {

    private final SearchDocumentRepository repository = mock(SearchDocumentRepository.class);
    private final ElasticsearchOperations operations = mock(ElasticsearchOperations.class);
    private final SearchServiceImpl service = new SearchServiceImpl(repository, operations);

    @Test
    void multiWordTextIsMatchedWordByWordAndFilteredByType() {
        NativeQuery query = SearchServiceImpl.buildQuery(
                "đốm \"lá\"", "ARTICLE", PageRequest.of(1, 5, Sort.by(Sort.Direction.ASC, "title")));

        assertThat(query.getQuery().toString())
                .contains("multi_match", "bool_prefix", "\"operator\":\"and\"", "đốm \\\"lá\\\"", "ARTICLE");
        assertThat(query.getPageable().getPageNumber()).isEqualTo(1);
        assertThat(query.getSort().getOrderFor("title.sort")).isNotNull();
    }

    @Test
    void withoutTypeThereIsNoFilter() {
        NativeQuery query = SearchServiceImpl.buildQuery("rầy", null, PageRequest.of(0, 10));

        assertThat(query.getQuery().toString()).doesNotContain("term");
    }

    @Test
    void blankQueryDoesNotReachElasticsearch() {
        assertThat(service.search("  ", null, PageRequest.of(0, 10)).getTotalElements()).isZero();
        verifyNoInteractions(operations);
    }

    @Test
    void indexStoresTheDocument() {
        when(repository.save(any(SearchDocument.class))).thenAnswer(call -> call.getArgument(0));

        SearchDocument saved = service.index(new SearchIndexRequest("1", "ARTICLE", "T", "C", Map.of("slug", "t")));

        assertThat(saved.getId()).isEqualTo("1");
        assertThat(saved.getUpdatedAt()).isNotNull();
    }
}
