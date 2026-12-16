-- QMS Personal: Authentication sessions and login throttling.
-- Applied after 0003_qms_schema_update.sql. Existing accounts are preserved.

PRAGMA foreign_keys = ON;

CREATE TABLE Auth_Session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE
        CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
    actor_type TEXT NOT NULL CHECK (actor_type IN ('staff', 'super_admin')),
    staff_id INTEGER REFERENCES Staff(id) ON DELETE CASCADE,
    super_admin_id INTEGER REFERENCES Super_Admin(id) ON DELETE CASCADE,
    created_at_ms INTEGER NOT NULL,
    last_seen_at_ms INTEGER NOT NULL,
    expires_at_ms INTEGER NOT NULL,
    revoked_at_ms INTEGER,
    CHECK (expires_at_ms > created_at_ms),
    CHECK (
        (actor_type = 'staff' AND staff_id IS NOT NULL AND super_admin_id IS NULL)
        OR
        (actor_type = 'super_admin' AND super_admin_id IS NOT NULL AND staff_id IS NULL)
    )
);

CREATE INDEX idx_auth_session_staff_expiry
    ON Auth_Session(staff_id, expires_at_ms, revoked_at_ms);

CREATE INDEX idx_auth_session_super_admin_expiry
    ON Auth_Session(super_admin_id, expires_at_ms, revoked_at_ms);

CREATE INDEX idx_auth_session_expiry
    ON Auth_Session(expires_at_ms);

-- Store only a hash of the account identifier. IP-based throttling is handled
-- by the Cloudflare Rate Limiting binding and is not persisted in D1.
CREATE TABLE Auth_Login_Attempt (
    username_hash TEXT NOT NULL PRIMARY KEY
        CHECK (length(username_hash) = 64 AND username_hash NOT GLOB '*[^0-9a-f]*'),
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    window_started_at_ms INTEGER NOT NULL,
    locked_until_ms INTEGER,
    updated_at_ms INTEGER NOT NULL
);

CREATE INDEX idx_auth_login_attempt_cleanup
    ON Auth_Login_Attempt(updated_at_ms);
