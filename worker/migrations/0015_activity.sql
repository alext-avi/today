-- Whether a day's activity raises that day's calories. NULL is off.
ALTER TABLE settings ADD COLUMN activity TEXT CHECK(activity IN ('lower','standard','higher'));
-- New each time it's turned on, so a phone that missed an off can't carry on.
ALTER TABLE settings ADD COLUMN activity_id TEXT;
-- Two totals from the phone: active calories from workouts with distance, and all
-- the rest. Each day overwrites the last.
ALTER TABLE settings ADD COLUMN activity_day TEXT;
ALTER TABLE settings ADD COLUMN activity_moving INTEGER CHECK(activity_moving BETWEEN 0 AND 20000);
ALTER TABLE settings ADD COLUMN activity_other INTEGER CHECK(activity_other BETWEEN 0 AND 20000);
