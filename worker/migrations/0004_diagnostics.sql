CREATE TABLE IF NOT EXISTS diagnostics (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  operation TEXT NOT NULL,
  status INTEGER NOT NULL,
  duration INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS prune_diagnostics AFTER INSERT ON diagnostics BEGIN
  DELETE FROM diagnostics WHERE seq <= NEW.seq-1000 OR at < (unixepoch()-604800)*1000;
END;
