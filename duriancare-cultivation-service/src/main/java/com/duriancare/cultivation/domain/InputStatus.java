package com.duriancare.cultivation.domain;

public enum InputStatus {
    DRAFT,
    VERIFIED,
    /** Entered by a farm user for their own care log; never treated as verified by an administrator. */
    USER_RECORDED,
    INACTIVE,
    PROHIBITED
}
