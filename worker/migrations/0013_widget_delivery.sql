-- Only a fetch updates seen. This is the digest widgets were told to fetch since
-- then. While Apple is still being asked, it starts with that attempt's id and a colon.
ALTER TABLE widget_devices ADD COLUMN pushed TEXT;
-- The attempt that owns the current check. A delayed one must never clear another's retry.
ALTER TABLE widget_devices ADD COLUMN attempt TEXT;
