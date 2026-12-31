-- The zone a meal was logged in, so its clock time never changes with travel.
-- Older meals get the account's zone. So do those a Worker from before this column writes.
ALTER TABLE entries ADD COLUMN zone TEXT;
UPDATE entries SET zone=(SELECT zone FROM users WHERE users.id=entries.user_id);
CREATE TRIGGER entry_zone AFTER INSERT ON entries WHEN NEW.zone IS NULL BEGIN
  UPDATE entries SET zone=(SELECT zone FROM users WHERE id=NEW.user_id) WHERE user_id=NEW.user_id AND id=NEW.id;
END;
