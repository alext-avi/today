-- Whether a day's activity raises that day's calories. NULL is off.
ALTER TABLE settings ADD COLUMN activity TEXT CHECK(activity IN ('lower','standard','higher'));
-- One number from the phone, weighted at Standard. Each day overwrites the last.
ALTER TABLE settings ADD COLUMN activity_day TEXT;
ALTER TABLE settings ADD COLUMN activity_calories INTEGER CHECK(activity_calories BETWEEN 0 AND 20000);
