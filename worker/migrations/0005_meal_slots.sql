CREATE TABLE meal_slots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  time TEXT NOT NULL,
  remind INTEGER NOT NULL DEFAULT 0 CHECK (remind IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO meal_slots(id,name,time) VALUES
  ('breakfast','Breakfast','08:00'),('lunch','Lunch','12:30'),
  ('afternoon-snack','Afternoon snack','15:30'),('dinner','Dinner','18:30');

ALTER TABLE meals ADD COLUMN slot_id TEXT REFERENCES meal_slots(id) ON DELETE SET NULL;
CREATE INDEX meal_slot ON meals(slot_id);
-- Reattributing meals, including detaching a deleted slot, is not a nutrition change.
DROP TRIGGER changed_meal;
CREATE TRIGGER changed_meal AFTER UPDATE ON meals
WHEN OLD.calories != NEW.calories OR OLD.protein != NEW.protein OR OLD.deleted != NEW.deleted
  OR OLD.eaten != NEW.eaten OR OLD.description != NEW.description OR OLD.serving != NEW.serving
  OR OLD.estimated != NEW.estimated
BEGIN INSERT INTO changes(meal) VALUES(NEW.id); END;
