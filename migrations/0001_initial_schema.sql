PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS Service_Group (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prefix TEXT NOT NULL UNIQUE CHECK (prefix IN ('A', 'B', 'C', 'D')),
  service_group_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  last_queue_date TEXT,
  last_queue_number INTEGER NOT NULL DEFAULT 0 CHECK (last_queue_number >= 0),
  wait_sla_minutes INTEGER NOT NULL DEFAULT 10 CHECK (wait_sla_minutes > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Service (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Counter (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  counter_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff', 'manager', 'qag')),
  counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
  survey_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Super_Admin (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS Config_File (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  config_key TEXT NOT NULL UNIQUE,
  config_value TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_token TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  student_email TEXT NOT NULL,
  academic_programme TEXT,
  privacy_consent INTEGER NOT NULL DEFAULT 0 CHECK (privacy_consent IN (0, 1)),
  privacy_consent_at TEXT,
  issued_service_id INTEGER NOT NULL REFERENCES Service(id) ON DELETE RESTRICT,
  current_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
  current_counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
  queue_date TEXT NOT NULL,
  queue_number TEXT NOT NULL,
  issue_description TEXT,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'called', 'on_hold', 'completed', 'no_show', 'cancelled')),
  priority_level INTEGER NOT NULL DEFAULT 0 CHECK (priority_level IN (0, 1)),
  arrival_at TEXT NOT NULL,
  current_queue_entered_at TEXT NOT NULL,
  called_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (queue_date, queue_number)
);

CREATE TABLE IF NOT EXISTS Queue_Transfer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id INTEGER NOT NULL REFERENCES Queue(id) ON DELETE RESTRICT,
  from_counter_id INTEGER REFERENCES Counter(id) ON DELETE SET NULL,
  to_counter_id INTEGER NOT NULL REFERENCES Counter(id) ON DELETE RESTRICT,
  from_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
  to_service_group_id INTEGER NOT NULL REFERENCES Service_Group(id) ON DELETE RESTRICT,
  transfer_mode TEXT NOT NULL CHECK (transfer_mode IN ('express', 'standard')),
  transfer_reason TEXT NOT NULL,
  handover_note TEXT NOT NULL,
  transferred_by INTEGER REFERENCES Staff(id) ON DELETE SET NULL,
  transferred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previous_queue_entered_at TEXT NOT NULL,
  new_queue_entered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS Queue_Call (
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

CREATE INDEX IF NOT EXISTS idx_queue_group_status_priority
  ON Queue(current_service_group_id, status, priority_level, current_queue_entered_at);
CREATE INDEX IF NOT EXISTS idx_queue_counter_status
  ON Queue(current_counter_id, status);
CREATE INDEX IF NOT EXISTS idx_queue_call_history
  ON Queue_Call(queue_id, called_at);
CREATE INDEX IF NOT EXISTS idx_queue_transfer_history
  ON Queue_Transfer(queue_id, transferred_at);
