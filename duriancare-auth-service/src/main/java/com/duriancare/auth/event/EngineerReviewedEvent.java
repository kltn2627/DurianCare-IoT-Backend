package com.duriancare.auth.event;

import java.time.Instant;
import java.util.UUID;

/** Tells notification-service to e-mail an engineer the outcome of the administrator's review. */
public record EngineerReviewedEvent(
        UUID eventId,
        String eventType,
        String email,
        String fullName,
        String note,
        Instant occurredAt) {

    public static EngineerReviewedEvent approved(String email, String fullName) {
        return new EngineerReviewedEvent(
                UUID.randomUUID(), "ENGINEER_APPROVED", email, fullName, null, Instant.now());
    }

    public static EngineerReviewedEvent rejected(String email, String fullName, String reason) {
        return new EngineerReviewedEvent(
                UUID.randomUUID(), "ENGINEER_REJECTED", email, fullName, reason, Instant.now());
    }
}
