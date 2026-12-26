ALTER TABLE meals ADD COLUMN nutrients TEXT;
-- NULL identifies pre-migration rows (including writes from the previous Worker).
-- An empty object explicitly means no known nutrients.
CREATE TABLE targets (
  key TEXT PRIMARY KEY,
  amount REAL NOT NULL CHECK(amount>0),
  direction TEXT NOT NULL CHECK(direction IN ('min','max')),
  pinned INTEGER NOT NULL DEFAULT 1 CHECK(pinned IN (0,1))
);
INSERT INTO targets(key,amount,direction) SELECT 'protein',protein,'min' FROM goals WHERE protein>0;
CREATE TABLE calorie_mode (id INTEGER PRIMARY KEY CHECK(id=1), direction TEXT NOT NULL CHECK(direction IN ('min','max')));
DROP TRIGGER changed_meal;
CREATE TRIGGER changed_meal AFTER UPDATE ON meals
WHEN OLD.nutrients IS NOT NEW.nutrients OR OLD.calories != NEW.calories OR OLD.protein != NEW.protein OR OLD.deleted != NEW.deleted
  OR OLD.eaten != NEW.eaten OR OLD.description != NEW.description OR OLD.serving != NEW.serving
  OR OLD.estimated != NEW.estimated
BEGIN INSERT INTO changes(meal) VALUES(NEW.id); END;

-- The previous Worker can still replace goals while this migration rolls out.
-- New writes insert zero for the legacy column and manage targets directly.
CREATE TRIGGER legacy_protein_goal AFTER INSERT ON goals WHEN NEW.protein>0
BEGIN
  INSERT INTO targets(key,amount,direction) VALUES('protein',NEW.protein,'min')
  ON CONFLICT(key) DO UPDATE SET amount=excluded.amount,direction='min';
END;
