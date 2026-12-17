package com.duriancare.search.repository;

import com.duriancare.search.entity.SearchDocument;
import org.springframework.data.elasticsearch.repository.ElasticsearchRepository;

public interface SearchDocumentRepository
        extends ElasticsearchRepository<SearchDocument, String> {
}
