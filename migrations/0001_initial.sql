-- Nexus Event QR Attendance & Management System
-- Cloudflare D1 (SQLite) Master Schema

PRAGMA foreign_keys = ON;

-- 1. Staff Users (Admins & Organizing Committee)
CREATE TABLE IF NOT EXISTS staff_users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('ADMIN', 'OC')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_staff_email ON staff_users(email);

-- 2. Event Participants & Email Dispatch State
CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY,
    reg_number TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    qr_token TEXT UNIQUE NOT NULL,
    email_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (email_status IN ('PENDING', 'QUEUED', 'SENT', 'FAILED')),
    email_error TEXT,
    is_walk_in INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_participants_email ON participants(email);
CREATE INDEX IF NOT EXISTS idx_participants_reg ON participants(reg_number);
CREATE INDEX IF NOT EXISTS idx_participants_token ON participants(qr_token);
CREATE INDEX IF NOT EXISTS idx_participants_status ON participants(email_status);

-- 3. Multi-Round Attendance Definitions
CREATE TABLE IF NOT EXISTS rounds (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Enforce strictly at most ONE active round at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_round
    ON rounds(is_active)
    WHERE is_active = 1;

-- 4. Attendance Check-In Logs (Strict Duplicate Scan Protection)
CREATE TABLE IF NOT EXISTS attendance_logs (
    id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    scanned_by TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
    scanned_by_email TEXT,
    check_in_method TEXT NOT NULL CHECK (check_in_method IN ('QR_SCAN', 'MANUAL_SEARCH', 'SPOT_REG')),
    checked_in_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT uq_participant_round UNIQUE (participant_id, round_id)
);

CREATE INDEX IF NOT EXISTS idx_logs_round ON attendance_logs(round_id);
CREATE INDEX IF NOT EXISTS idx_logs_checked_in ON attendance_logs(checked_in_at DESC);

-- 5. Student Support Desk Queries
CREATE TABLE IF NOT EXISTS support_queries (
    id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('Logistics', 'Attendance Error', 'General')),
    message TEXT NOT NULL,
    admin_response TEXT,
    status TEXT NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_queries_participant ON support_queries(participant_id);
CREATE INDEX IF NOT EXISTS idx_queries_status ON support_queries(status);

-- 6. Browser VAPID Web Push Subscriptions
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh_key TEXT NOT NULL,
    auth_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_push_participant ON push_subscriptions(participant_id);

-- Seed Default First Round
INSERT OR IGNORE INTO rounds (id, name, sort_order, is_active)
VALUES ('round-default-1', 'Round 1: Main Check-In', 1, 1);
