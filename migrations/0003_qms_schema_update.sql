-- QMS Personal: Phase 1 schema update
-- Based on the existing 0001_initial_schema.sql and 0002_seed_demo_data.sql.
-- This migration preserves existing business records while updating the schema.
-- Do not edit already-applied migrations 0001 or 0002.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. Preserve existing data in migration shadow tables.
--    These temporary migration tables intentionally have no foreign keys.
-- ---------------------------------------------------------------------------
CREATE TABLE _mig_service_group AS
SELECT * FROM Service_Group;

CREATE TABLE _mig_service AS
SELECT * FROM Service;

CREATE TABLE _mig_counter AS
SELECT * FROM Counter;

CREATE TABLE _mig_counter_service_group AS
SELECT id AS counter_id, service_group_id
FROM Counter;

CREATE TABLE _mig_staff AS
SELECT * FROM Staff;

CREATE TABLE _mig_staff_counter AS
SELECT id AS staff_id, counter_id
FROM Staff
WHERE counter_id IS NOT NULL;

CREATE TABLE _mig_queue AS
SELECT * FROM Queue;

CREATE TABLE _mig_queue_call AS
SELECT * FROM Queue_Call;

CREATE TABLE _mig_queue_transfer AS
SELECT * FROM Queue_Transfer;

-- ---------------------------------------------------------------------------
-- 2. Drop dependent tables first, then their referenced parent tables.
--    Super_Admin and Config_File are retained without rebuilding.
-- ---------------------------------------------------------------------------
DROP TABLE Queue_Call;
DROP TABLE Queue_Transfer;
DROP TABLE Queue;
DROP TABLE Staff;
DROP TABLE Counter;
DROP TABLE Service;
DROP TABLE Service_Group;

-- ---------------------------------------------------------------------------
-- 3. Recreate Service_Group.
--    - Adds a stable URL slug and configurable HEX colour.
--    - Removes the hard-coded A/B/C/D prefix restriction.
--    - Prefixes remain unique and are limited to 1-4 uppercase letters.
--    - Queue numbering state moves to Queue_Number_Sequence below.
-- ---------------------------------------------------------------------------
CREATE TABLE Service_Group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prefix TEXT NOT NULL UNIQUE
        CHECK (length(prefix) BETWEEN 1 AND 4 AND prefix NOT GLOB '*[^A-Z]*'),
    service_group_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE
        CHECK (
            length(slug) BETWEEN 1 AND 80
            AND slug NOT GLOB '*[^a-z0-9-]*'
            AND substr(slug, 1, 1) <> '-'
            AND substr(slug, -1, 1) <> '-'
        ),
    color_hex TEXT NOT NULL DEFAULT '#2563EB'
        CHECK (
            length(color_hex) = 7
            AND substr(color_hex, 1, 1) = '#'
            AND substr(color_hex, 2) NOT GLOB '*[^0-9A-Fa-f]*'
        ),
    wait_sla_minutes INTEGER NOT NULL DEFAULT 10 CHECK (wait_sla_minutes > 0),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- 4. Recreate Service.
--    Each Service belongs to exactly one Service Group.
-- ---------------------------------------------------------------------------
CREATE TABLE Service (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, service_group_id)
);

-- ---------------------------------------------------------------------------
-- 5. Recreate Counter and Staff without their old single-assignment columns.
-- ---------------------------------------------------------------------------
CREATE TABLE Counter (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    counter_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE Staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    display_name TEXT NOT NULL,
    -- QAG is permitted as a future role, but no QAG functionality/account is
    -- created by this migration. Super Admin handles management in Phase 1.
    role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff', 'qag')),
    survey_url TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One Counter can serve multiple Service Groups.
CREATE TABLE Counter_Service_Group (
    counter_id INTEGER NOT NULL REFERENCES Counter(id) ON DELETE CASCADE,
    service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE CASCADE,
    PRIMARY KEY (counter_id, service_group_id)
);

-- One Staff member can be assigned to multiple Counters.
CREATE TABLE Staff_Counter (
    staff_id INTEGER NOT NULL REFERENCES Staff(id) ON DELETE CASCADE,
    counter_id INTEGER NOT NULL REFERENCES Counter(id) ON DELETE CASCADE,
    PRIMARY KEY (staff_id, counter_id)
);

-- ---------------------------------------------------------------------------
-- 6. Recreate Queue.
--    - public_token becomes public_ref (existing values are preserved).
--    - Removes student_name, academic_programme and issue_description.
--    - Adds current_service_id, timezone_at_issue, serving, hold state,
--      service-start and no-show timestamps.
--    - Queue numbers remain unique across the whole organisation per date.
-- ---------------------------------------------------------------------------
CREATE TABLE Queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_ref TEXT NOT NULL UNIQUE,
    student_id TEXT NOT NULL,
    student_email TEXT NOT NULL,
    privacy_consent INTEGER NOT NULL DEFAULT 0 CHECK (privacy_consent IN (0, 1)),
    privacy_consent_at TEXT,
    issued_service_id INTEGER NOT NULL REFERENCES Service(id) ON DELETE RESTRICT,
    -- Nullable only for legacy transferred records whose exact destination service
    -- was not recorded by the old schema. New rows are enforced by triggers below.
    current_service_id INTEGER REFERENCES Service(id) ON DELETE RESTRICT,
    current_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
    current_counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
    queue_date TEXT NOT NULL,
    timezone_at_issue TEXT NOT NULL DEFAULT 'UTC',
    queue_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting', 'called', 'serving', 'on_hold', 'completed', 'no_show', 'cancelled')),
    on_hold_from_status TEXT
        CHECK (on_hold_from_status IS NULL OR on_hold_from_status IN ('called', 'serving')),
    priority_level INTEGER NOT NULL DEFAULT 0 CHECK (priority_level IN (0, 1)),
    arrival_at TEXT NOT NULL,
    current_queue_entered_at TEXT NOT NULL,
    called_at TEXT,
    started_at TEXT,
    completed_at TEXT,
    no_show_at TEXT,
    cancelled_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (queue_date, queue_number),
    FOREIGN KEY (current_service_id, current_service_group_id)
        REFERENCES Service(id, service_group_id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 7. Recreate operational history tables.
-- ---------------------------------------------------------------------------
CREATE TABLE Queue_Call (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_id INTEGER NOT NULL REFERENCES Queue(id) ON DELETE RESTRICT,
    counter_id INTEGER NOT NULL REFERENCES Counter(id) ON DELETE RESTRICT,
    staff_id INTEGER REFERENCES Staff(id) ON DELETE SET NULL,
    call_attempt INTEGER NOT NULL,
    called_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT,
    outcome TEXT NOT NULL DEFAULT 'pending'
        CHECK (outcome IN ('pending', 'recalled', 'held', 'no_show', 'completed', 'transferred')),
    UNIQUE (queue_id, call_attempt)
);

CREATE TABLE Queue_Transfer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_id INTEGER NOT NULL REFERENCES Queue(id) ON DELETE RESTRICT,
    from_service_id INTEGER REFERENCES Service(id) ON DELETE RESTRICT,
    to_service_id INTEGER REFERENCES Service(id) ON DELETE RESTRICT,
    from_counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
    to_counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
    from_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
    to_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
    transfer_mode TEXT NOT NULL CHECK (transfer_mode IN ('express', 'standard')),
    transfer_reason TEXT NOT NULL DEFAULT '',
    handover_note TEXT NOT NULL DEFAULT '',
    transferred_by INTEGER REFERENCES Staff(id) ON DELETE SET NULL,
    transferred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    previous_queue_entered_at TEXT NOT NULL,
    new_queue_entered_at TEXT NOT NULL,
    CHECK (
        (from_service_id IS NULL AND to_service_id IS NULL)
        OR (from_service_id IS NOT NULL AND to_service_id IS NOT NULL)
    ),
    FOREIGN KEY (from_service_id, from_service_group_id)
        REFERENCES Service(id, service_group_id) ON DELETE RESTRICT,
    FOREIGN KEY (to_service_id, to_service_group_id)
        REFERENCES Service(id, service_group_id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 8. Copy existing master data.
-- ---------------------------------------------------------------------------
INSERT INTO Service_Group (
    id, prefix, service_group_name, display_name, slug, color_hex,
    wait_sla_minutes, is_active, created_at
)
SELECT
    id,
    prefix,
    service_group_name,
    display_name,
    lower(replace(service_group_name, '_', '-')),
    CASE prefix
        WHEN 'A' THEN '#1546A0'
        WHEN 'B' THEN '#078BC8'
        WHEN 'C' THEN '#D92735'
        WHEN 'D' THEN '#078F80'
        ELSE '#2563EB'
    END,
    wait_sla_minutes,
    is_active,
    created_at
FROM _mig_service_group;

INSERT INTO Service (
    id, service_name, display_name, service_group_id, is_active, created_at
)
SELECT id, service_name, display_name, service_group_id, is_active, created_at
FROM _mig_service;

INSERT INTO Counter (id, counter_name, display_name, is_active, created_at)
SELECT id, counter_name, display_name, is_active, created_at
FROM _mig_counter;

INSERT INTO Staff (
    id, username, password_hash, display_name, role, survey_url, is_active, created_at
)
SELECT
    id,
    username,
    password_hash,
    display_name,
    'staff',
    survey_url,
    CASE WHEN password_hash IS NULL THEN 0 ELSE is_active END,
    created_at
FROM _mig_staff;

INSERT INTO Counter_Service_Group (counter_id, service_group_id)
SELECT counter_id, service_group_id
FROM _mig_counter_service_group;

INSERT INTO Staff_Counter (staff_id, counter_id)
SELECT staff_id, counter_id
FROM _mig_staff_counter;

-- ---------------------------------------------------------------------------
-- 9. Copy existing queues.
--    Old transfers did not record Service IDs, so current_service_id is
--    inferred from the current Service Group where possible. Historical
--    Queue_Transfer Service IDs are left NULL rather than inventing history.
-- ---------------------------------------------------------------------------
INSERT INTO Queue (
    id, public_ref, student_id, student_email,
    privacy_consent, privacy_consent_at,
    issued_service_id, current_service_id, current_service_group_id,
    current_counter_id, queue_date, timezone_at_issue, queue_number,
    status, on_hold_from_status, priority_level,
    arrival_at, current_queue_entered_at, called_at, started_at,
    completed_at, no_show_at, cancelled_at, created_at, updated_at
)
SELECT
    q.id,
    q.public_token,
    trim(q.student_id),
    lower(trim(q.student_email)),
    q.privacy_consent,
    q.privacy_consent_at,
    q.issued_service_id,
    CASE
        WHEN EXISTS (
            SELECT 1
            FROM Service s
            WHERE s.id = q.issued_service_id
              AND s.service_group_id = q.current_service_group_id
        ) THEN q.issued_service_id
        ELSE NULL
    END,
    q.current_service_group_id,
    q.current_counter_id,
    q.queue_date,
    'UTC',
    q.queue_number,
    q.status,
    NULL,
    q.priority_level,
    q.arrival_at,
    q.current_queue_entered_at,
    q.called_at,
    NULL,
    q.completed_at,
    NULL,
    q.cancelled_at,
    q.created_at,
    q.updated_at
FROM _mig_queue q;

INSERT INTO Queue_Call (
    id, queue_id, counter_id, staff_id, call_attempt,
    called_at, ended_at, outcome
)
SELECT id, queue_id, counter_id, staff_id, call_attempt,
       called_at, ended_at, outcome
FROM _mig_queue_call;

INSERT INTO Queue_Transfer (
    id, queue_id, from_service_id, to_service_id,
    from_counter_id, to_counter_id,
    from_service_group_id, to_service_group_id,
    transfer_mode, transfer_reason, handover_note,
    transferred_by, transferred_at,
    previous_queue_entered_at, new_queue_entered_at
)
SELECT
    id, queue_id, NULL, NULL,
    from_counter_id, to_counter_id,
    from_service_group_id, to_service_group_id,
    transfer_mode, transfer_reason, handover_note,
    transferred_by, transferred_at,
    previous_queue_entered_at, new_queue_entered_at
FROM _mig_queue_transfer;

-- ---------------------------------------------------------------------------
-- 10. Daily numbering sequence.
--     A separate row per Service Group and business date handles concurrent
--     registrations and timezone changes without overwriting prior dates.
-- ---------------------------------------------------------------------------
CREATE TABLE Queue_Number_Sequence (
    service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
    queue_date TEXT NOT NULL,
    last_queue_number INTEGER NOT NULL DEFAULT 0 CHECK (last_queue_number >= 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (service_group_id, queue_date)
);

-- Preserve the last known sequence state from the old Service_Group table.
INSERT INTO Queue_Number_Sequence (
    service_group_id, queue_date, last_queue_number
)
SELECT id, last_queue_date, last_queue_number
FROM _mig_service_group
WHERE last_queue_date IS NOT NULL;

-- Also protect against existing queue numbers that are ahead of the old
-- last_queue_number value. Only numeric suffixes matching the group's current
-- prefix are used for this reconciliation.
INSERT INTO Queue_Number_Sequence (
    service_group_id, queue_date, last_queue_number
)
SELECT
    s.service_group_id,
    q.queue_date,
    MAX(
        CASE
            WHEN substr(q.queue_number, length(sg.prefix) + 1) <> ''
             AND substr(q.queue_number, length(sg.prefix) + 1) NOT GLOB '*[^0-9]*'
            THEN CAST(substr(q.queue_number, length(sg.prefix) + 1) AS INTEGER)
            ELSE 0
        END
    )
FROM Queue q
JOIN Service s ON s.id = q.issued_service_id
JOIN Service_Group sg ON sg.id = s.service_group_id
GROUP BY s.service_group_id, q.queue_date
ON CONFLICT (service_group_id, queue_date)
DO UPDATE SET
    last_queue_number = MAX(last_queue_number, excluded.last_queue_number),
    updated_at = CURRENT_TIMESTAMP;

-- ---------------------------------------------------------------------------
-- 11. Indexes for public dashboards, staff counters, queue lookup and history.
--     student_email is normalised to lowercase during registration and lookup.
-- ---------------------------------------------------------------------------
CREATE INDEX idx_service_group_active
    ON Service_Group(is_active);

CREATE INDEX idx_service_group_service_active
    ON Service(service_group_id, is_active);

CREATE INDEX idx_counter_service_group_group
    ON Counter_Service_Group(service_group_id, counter_id);

CREATE INDEX idx_staff_counter_counter
    ON Staff_Counter(counter_id, staff_id);

CREATE INDEX idx_queue_date_status_group_priority
    ON Queue(queue_date, status, current_service_group_id, priority_level, current_queue_entered_at);

CREATE INDEX idx_queue_counter_date_status
    ON Queue(current_counter_id, queue_date, status);

CREATE INDEX idx_queue_service_date_status
    ON Queue(current_service_id, queue_date, status);

CREATE INDEX idx_queue_student_email_date
    ON Queue(student_id, student_email, queue_date, status);

CREATE INDEX idx_queue_call_history
    ON Queue_Call(queue_id, called_at);

CREATE INDEX idx_queue_transfer_history
    ON Queue_Transfer(queue_id, transferred_at);

-- ---------------------------------------------------------------------------
-- 12. Default application configuration.
--     The application reads app.timezone from Config_File for all business
--     date calculations. Existing migrated queue records retain UTC as their
--     issue timezone because the previous deployment used UTC.
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO Config_File (config_key, config_value) VALUES
    ('app.timezone', 'Asia/Kuala_Lumpur'),
    ('queue.registration_enabled', 'true'),
    ('queue.number_padding', '3'),
    ('branding.organisation_name', 'Queue Management System'),
    ('branding.logo_key', ''),
    ('branding.heading', 'Welcome'),
    ('branding.description', 'Select a service to get a queue number.'),
    ('branding.footer_text', '');

-- ---------------------------------------------------------------------------
-- 13. Enforce service-aware writes for all new records.
--     Legacy Queue rows may have NULL current_service_id only when the old
--     schema did not retain the exact destination Service during a transfer.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_queue_require_current_service_insert
BEFORE INSERT ON Queue
WHEN NEW.current_service_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'current_service_id is required for new queues');
END;

CREATE TRIGGER trg_queue_require_current_service_update
BEFORE UPDATE OF current_service_id, current_service_group_id ON Queue
WHEN NEW.current_service_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'current_service_id is required for queue updates');
END;

CREATE TRIGGER trg_queue_transfer_require_services
BEFORE INSERT ON Queue_Transfer
WHEN NEW.from_service_id IS NULL OR NEW.to_service_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'source and destination services are required for new transfers');
END;

-- ---------------------------------------------------------------------------
-- 14. Remove migration shadow tables.
-- ---------------------------------------------------------------------------
DROP TABLE _mig_queue_transfer;
DROP TABLE _mig_queue_call;
DROP TABLE _mig_queue;
DROP TABLE _mig_staff_counter;
DROP TABLE _mig_staff;
DROP TABLE _mig_counter_service_group;
DROP TABLE _mig_counter;
DROP TABLE _mig_service;
DROP TABLE _mig_service_group;
