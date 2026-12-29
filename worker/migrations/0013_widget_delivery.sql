-- Only a fetch updates seen. Keep the last APNs acceptance separate.
ALTER TABLE widget_devices ADD COLUMN pushed TEXT;
-- A delayed completion must never clear another reservation's retry.
ALTER TABLE widget_devices ADD COLUMN attempt TEXT;
