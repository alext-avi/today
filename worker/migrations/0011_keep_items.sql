-- The Worker before this one doesn't know a regular can hold several foods. After a
-- rollback its Siri rename would replace them all with their combined portion.
-- Skipping the update makes that Worker report a conflict instead.
CREATE TRIGGER keep_items BEFORE UPDATE OF food ON regulars
WHEN json_extract(OLD.food,'$.items') IS NOT NULL AND json_extract(NEW.food,'$.items') IS NULL
BEGIN SELECT RAISE(IGNORE); END;
