package com.duriancare.search.service.sync;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.duriancare.search.entity.SearchDocument;
import com.duriancare.search.repository.SearchDocumentRepository;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.ExpectedCount;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class SearchContentSyncTest {

    private final Map<String, SearchDocument> index = new LinkedHashMap<>();
    private final SearchDocumentRepository repository = mock(SearchDocumentRepository.class);

    @BeforeEach
    void setUp() {
        when(repository.findAll()).thenAnswer(call -> new ArrayList<>(index.values()));
        when(repository.save(any(SearchDocument.class))).thenAnswer(call -> {
            SearchDocument document = call.getArgument(0);
            index.put(document.getId(), document);
            return document;
        });
        doAnswer(call -> index.remove(call.<String>getArgument(0))).when(repository).deleteById(anyString());
    }

    private SearchContentSync sync(boolean authUp) {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).ignoreExpectOrder(true).build();
        server.expect(ExpectedCount.manyTimes(), requestTo(Matchers.startsWith("http://auth/")))
                .andRespond(authUp ? withSuccess("""
                        {"articles":[{"id":"a1","title":"Đốm rong","slug":"dom-rong","excerpt":"Tảo","category":"Bệnh hại",
                        "tags":["lá"],"status":"PUBLISHED","updatedAt":"13/10/2026"}],"totalPages":1}""",
                        MediaType.APPLICATION_JSON) : withServerError());
        server.expect(ExpectedCount.manyTimes(), requestTo(Matchers.startsWith("http://ai/")))
                .andRespond(withSuccess("{\"data\":{\"vietnameseName\":\"Bệnh cháy lá\",\"diseaseSummary\":\"Nấm\"}}",
                        MediaType.APPLICATION_JSON));
        return new SearchContentSync(builder, repository, "http://auth", "http://ai");
    }

    @Test
    void indexesArticlesAndDiseasesAndRemovesUnpublishedOnes() {
        SearchDocument old = new SearchDocument();
        old.setId("article-old");
        index.put(old.getId(), old);

        sync(true).sync();

        assertThat(index).containsKey("article-a1").doesNotContainKey("article-old").hasSize(5);
        assertThat(index.get("article-a1").getMetadata()).containsEntry("slug", "dom-rong");
        assertThat(index.get("disease-LEAF_BLIGHT").getTitle()).isEqualTo("Bệnh cháy lá");
    }

    @Test
    void unavailableSourceKeepsWhatIsIndexed() {
        sync(true).sync();
        sync(false).sync();

        assertThat(index).containsKey("article-a1").hasSize(5);
    }
}
