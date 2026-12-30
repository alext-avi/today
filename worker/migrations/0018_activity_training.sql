-- Active calories from workouts without distance, such as strength. Part of
-- activity_other. NULL from an app that doesn't send it.
ALTER TABLE settings ADD COLUMN activity_training INTEGER CHECK(activity_training BETWEEN 0 AND 20000);
