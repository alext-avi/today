-- Keep the two-column saved layout writable by older Workers during rollback.
CREATE TABLE saved_versions (name TEXT PRIMARY KEY COLLATE NOCASE, version TEXT NOT NULL);
INSERT INTO saved_versions SELECT name, lower(hex(randomblob(32))) FROM saved;

-- REPLACE does not always fire a delete trigger. Rotate even on identical writes.
CREATE TRIGGER saved_insert_version AFTER INSERT ON saved BEGIN
  DELETE FROM saved_versions WHERE name = NEW.name;
  INSERT INTO saved_versions VALUES (NEW.name, lower(hex(randomblob(32))));
END;
CREATE TRIGGER saved_update_version AFTER UPDATE ON saved BEGIN
  DELETE FROM saved_versions WHERE name = OLD.name OR name = NEW.name;
  INSERT INTO saved_versions VALUES (NEW.name, lower(hex(randomblob(32))));
END;
CREATE TRIGGER saved_delete_version AFTER DELETE ON saved BEGIN
  DELETE FROM saved_versions WHERE name = OLD.name;
END;
