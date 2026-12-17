package com.duriancare.gateway.config;

import java.time.Duration;
import org.springframework.cloud.gateway.config.HttpClientCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * A container gets a new address when it is recreated. Docker's DNS answers are valid for 10 minutes, so without
 * this limit the Gateway keeps calling the old address (HTTP 500 on login) until it is restarted.
 */
@Configuration
public class DnsCacheConfig {

    static final Duration MAX_TTL = Duration.ofSeconds(5);

    @Bean
    HttpClientCustomizer shortDnsCache() {
        return client -> client.resolver(spec -> spec.cacheMaxTimeToLive(MAX_TTL).cacheNegativeTimeToLive(Duration.ZERO));
    }
}
