-- Filtering by age scanned the whole table on every insert. Cap by seq here;
-- the Worker's scheduled handler removes events older than seven days.
DROP TRIGGER IF EXISTS prune_diagnostics;
CREATE TRIGGER prune_diagnostics AFTER INSERT ON diagnostics BEGIN
  DELETE FROM diagnostics WHERE seq <= NEW.seq-1000;
END;
