package com.duriancare.notification.service;

public interface EmailService {

    void sendOtpEmail(String recipient, String otp, long ttlMinutes);

    void sendEngineerReviewEmail(String recipient, String fullName, boolean approved, String reason);
}
