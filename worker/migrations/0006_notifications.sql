ALTER TABLE meal_slots ADD COLUMN remind_at TEXT;
CREATE TABLE push_devices (
  installation TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE
);
CREATE TABLE push_deliveries (
  day TEXT NOT NULL,
  slot TEXT NOT NULL REFERENCES meal_slots(id) ON DELETE CASCADE,
  installation TEXT NOT NULL REFERENCES push_devices(installation) ON DELETE CASCADE,
  PRIMARY KEY (day,slot,installation)
);
CREATE INDEX meal_slot_day ON meals(slot_id,day,deleted);
DROP INDEX meal_slot;
