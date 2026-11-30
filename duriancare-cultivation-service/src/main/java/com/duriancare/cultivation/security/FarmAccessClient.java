package com.duriancare.cultivation.security;

import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class FarmAccessClient {

    private final RestClient restClient;
    private final String internalToken;

    public FarmAccessClient(
            RestClient.Builder restClientBuilder,
            @Value("${duriancare.farm-service.url:${FARM_SERVICE_URL:http://localhost:8082}}") String farmServiceUrl,
            @Value("${duriancare.internal.auth-token:${INTERNAL_SERVICE_TOKEN:local-internal-token}}")
            String internalToken) {
        this.restClient = restClientBuilder.baseUrl(farmServiceUrl.replaceAll("/$", "")).build();
        this.internalToken = internalToken == null ? "" : internalToken;
    }

    public boolean canAccess(
            CultivationActor actor,
            FarmPermissionType permission,
            String farmId,
            String cultivationAreaId) {
        FarmAccessResponse response = restClient.post()
                .uri("/internal/v1/farm-access/check")
                .headers(this::addInternalHeaders)
                .body(new FarmAccessRequest(actor.userId(), actor.role(), farmId, cultivationAreaId, permission.name()))
                .retrieve()
                .onStatus(HttpStatusCode::is4xxClientError, (request, clientResponse) -> {
                    if (clientResponse.getStatusCode().value() == 401) {
                        throw new CultivationAuthenticationException("Authenticated user is required");
                    }
                    throw new CultivationAccessDeniedException("Farm access denied");
                })
                .onStatus(HttpStatusCode::is5xxServerError, (request, clientResponse) -> {
                    throw new CultivationAccessDeniedException("Farm access service is unavailable");
                })
                .body(FarmAccessResponse.class);
        return response != null && response.allowed();
    }

    /** Active trees of a zone, read from farm-service as the calling user (farm-service enforces its own access). */
    public java.util.List<ZoneTree> listZoneTrees(CultivationActor actor, String zoneId) {
        ZoneTree[] trees = restClient.get()
                .uri("/api/zones/{zoneId}/trees", zoneId)
                .headers(headers -> {
                    addInternalHeaders(headers);
                    headers.set("X-Auth-User-Id", actor.userId());
                    headers.set("X-Auth-Role", actor.role());
                    if (actor.email() != null && !actor.email().isBlank()) headers.set("X-Auth-Email", actor.email());
                })
                .retrieve()
                .onStatus(HttpStatusCode::is4xxClientError, (request, clientResponse) -> {
                    throw new CultivationAccessDeniedException("Zone trees are not accessible");
                })
                .onStatus(HttpStatusCode::is5xxServerError, (request, clientResponse) -> {
                    throw new IllegalStateException("Farm service is unavailable");
                })
                .body(ZoneTree[].class);
        return trees == null ? java.util.List.of()
                : java.util.Arrays.stream(trees).filter(tree -> !"REMOVED".equalsIgnoreCase(tree.status())).toList();
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    public record ZoneTree(String id, String treeCode, String status) {
    }

    private void addInternalHeaders(HttpHeaders headers) {
        if (!internalToken.isBlank()) {
            headers.set("X-Internal-Token", internalToken);
        }
    }

    private record FarmAccessRequest(
            String userId,
            String role,
            String farmId,
            String cultivationAreaId,
            String permission) {
    }

    private record FarmAccessResponse(boolean allowed) {
    }
}
