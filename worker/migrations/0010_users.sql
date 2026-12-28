-- Every person's rows live in these tables, keyed by user first. The single-owner
-- tables from 0001-0008 are left alone so the previous Worker keeps working while
-- this rolls out. Nothing reads them afterwards; a later migration can drop them.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  apple_sub TEXT NOT NULL UNIQUE,
  first_name TEXT,
  last_name TEXT,
  zone TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  calories INTEGER NOT NULL CHECK(calories BETWEEN 1 AND 50000),
  direction TEXT NOT NULL DEFAULT 'max' CHECK(direction IN ('min','max')),
  wake TEXT NOT NULL DEFAULT '07:00' CHECK(wake GLOB '[0-2][0-9]:[0-5][0-9]'),
  sleep TEXT NOT NULL DEFAULT '23:00' CHECK(sleep GLOB '[0-2][0-9]:[0-5][0-9]'),
  CHECK(wake<sleep)
);
CREATE TABLE nutrient_targets (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  amount REAL NOT NULL CHECK(amount>0),
  direction TEXT NOT NULL CHECK(direction IN ('min','max')),
  pinned INTEGER NOT NULL DEFAULT 1 CHECK(pinned IN (0,1)),
  PRIMARY KEY(user_id,key)
);
CREATE TABLE slots (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  time TEXT NOT NULL CHECK(time GLOB '[0-2][0-9]:[0-5][0-9]'),
  remind INTEGER NOT NULL DEFAULT 0 CHECK(remind IN (0,1)),
  remind_at TEXT CHECK(remind_at IS NULL OR remind_at GLOB '[0-2][0-9]:[0-5][0-9]'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  PRIMARY KEY(user_id,id),
  UNIQUE(user_id,name)
);
CREATE INDEX slot_reminders ON slots(user_id) WHERE remind=1;
CREATE TABLE entries (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  day TEXT NOT NULL CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(day) IS day),
  eaten TEXT NOT NULL,
  description TEXT NOT NULL,
  serving TEXT NOT NULL,
  calories INTEGER NOT NULL CHECK(calories BETWEEN 0 AND 50000),
  protein REAL NOT NULL DEFAULT 0 CHECK(protein>=0),
  nutrients TEXT NOT NULL CHECK(json_valid(nutrients)),
  estimated INTEGER NOT NULL CHECK(estimated IN (0,1)),
  slot_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  original TEXT NOT NULL,
  PRIMARY KEY(user_id,id),
  FOREIGN KEY(user_id,slot_id) REFERENCES slots(user_id,id)
);
CREATE INDEX entry_day ON entries(user_id,day,deleted,eaten);
CREATE INDEX entry_slot ON entries(user_id,slot_id,day,deleted);
-- A composite ON DELETE SET NULL would also clear user_id.
CREATE TRIGGER detach_slot BEFORE DELETE ON slots BEGIN
  UPDATE entries SET slot_id=NULL WHERE user_id=OLD.user_id AND slot_id=OLD.id;
END;
CREATE TABLE entry_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  entry TEXT NOT NULL,
  FOREIGN KEY(user_id,entry) REFERENCES entries(user_id,id) ON DELETE CASCADE
);
CREATE INDEX change_feed ON entry_changes(user_id,seq);
CREATE INDEX change_entry ON entry_changes(user_id,entry,seq);
CREATE TRIGGER new_entry AFTER INSERT ON entries
BEGIN INSERT INTO entry_changes(user_id,entry) VALUES(NEW.user_id,NEW.id); END;
-- Slot and day bookkeeping is not a nutrition change.
CREATE TRIGGER changed_entry AFTER UPDATE ON entries
WHEN OLD.nutrients != NEW.nutrients OR OLD.calories != NEW.calories OR OLD.deleted != NEW.deleted
  OR OLD.eaten != NEW.eaten OR OLD.description != NEW.description OR OLD.serving != NEW.serving
  OR OLD.estimated != NEW.estimated
BEGIN INSERT INTO entry_changes(user_id,entry) VALUES(NEW.user_id,NEW.id); END;
CREATE TABLE regulars (
  version TEXT NOT NULL DEFAULT (lower(hex(randomblob(32)))),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  food TEXT NOT NULL,
  PRIMARY KEY(user_id,name)
);
CREATE TRIGGER regular_revision AFTER UPDATE OF food,name ON regulars BEGIN
  UPDATE regulars SET version=lower(hex(randomblob(32))) WHERE user_id=NEW.user_id AND name=NEW.name;
END;
CREATE TABLE pantry_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  food TEXT NOT NULL,
  PRIMARY KEY(user_id,name)
);
CREATE TRIGGER new_user AFTER INSERT ON users BEGIN
  INSERT INTO slots(user_id,id,name,time) VALUES
    (NEW.id,'breakfast','Breakfast','08:00'),(NEW.id,'lunch','Lunch','12:30'),
    (NEW.id,'afternoon-snack','Afternoon snack','15:30'),(NEW.id,'dinner','Dinner','18:30');
END;

-- Sessions, the widget and Siri credentials issued with them, and MCP keys.
-- Only a keyed hash is stored. key_version names the hashing key that made it.
CREATE TABLE credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent TEXT REFERENCES credentials(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('session','widget','targets','log','favorite','mcp')),
  hash TEXT NOT NULL UNIQUE,
  key_version TEXT NOT NULL,
  name TEXT NOT NULL,
  can_write INTEGER NOT NULL CHECK(can_write IN (0,1)),
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX child_activity ON credentials(parent,used_at);
CREATE INDEX user_credentials ON credentials(user_id,kind);
CREATE INDEX child_credentials ON credentials(parent);
-- One row per OAuth approval. KV revocation can lag, so every MCP request checks this.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  can_write INTEGER NOT NULL CHECK(can_write IN (0,1)),
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL
);
CREATE INDEX user_connections ON connections(user_id,client_id);
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  key_version TEXT NOT NULL,
  uses_left INTEGER NOT NULL CHECK(uses_left>=0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Hourly counters by keyed hash: invite tries per Apple Account, and OAuth
-- registrations and consent pages per network. No address is stored.
CREATE TABLE attempts (
  subject TEXT NOT NULL,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY(subject,hour)
);
-- Ciphertext only. Needed to revoke access at Apple when an account is deleted.
CREATE TABLE apple_tokens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  token TEXT NOT NULL,
  PRIMARY KEY(user_id,client_id)
);
-- Outlives the account, without naming it, until Apple confirms.
CREATE TABLE apple_revocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  tried_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE devices (
  installation TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES credentials(id) ON DELETE CASCADE
);
CREATE INDEX user_devices ON devices(user_id);
CREATE INDEX session_devices ON devices(session_id);
-- Outlives the device row, so signing out and in again can't repeat a reminder.
CREATE TABLE deliveries (
  day TEXT NOT NULL,
  user_id TEXT NOT NULL,
  slot TEXT NOT NULL,
  installation TEXT NOT NULL,
  PRIMARY KEY(day,user_id,slot,installation),
  FOREIGN KEY(user_id,slot) REFERENCES slots(user_id,id) ON DELETE CASCADE
);
CREATE INDEX slot_deliveries ON deliveries(user_id,slot);
-- user_id is NULL for sampled failures that happen before anyone is identified.
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  operation TEXT NOT NULL,
  status INTEGER NOT NULL,
  duration INTEGER NOT NULL
);
CREATE INDEX user_events ON events(user_id,seq);
CREATE INDEX event_age ON events(at);
CREATE TRIGGER prune_events AFTER INSERT ON events BEGIN
  DELETE FROM events WHERE seq <= NEW.seq-20000;
END;
