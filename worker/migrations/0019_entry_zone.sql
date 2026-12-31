-- The zone a meal was logged in, so its clock time never changes with travel.
-- Older meals get the account's zone. Empty means a Worker from before this column wrote it.
ALTER TABLE entries ADD COLUMN zone TEXT;
UPDATE entries SET zone=(SELECT zone FROM users WHERE users.id=entries.user_id);
