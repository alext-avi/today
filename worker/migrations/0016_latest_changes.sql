-- The Health feed only needs a meal's newest change. Without the older ones, a page
-- costs the same however often a meal was edited.
CREATE TRIGGER latest_change AFTER INSERT ON entry_changes BEGIN
  DELETE FROM entry_changes WHERE user_id=NEW.user_id AND entry=NEW.entry AND seq<NEW.seq;
END;
DELETE FROM entry_changes WHERE EXISTS (
  SELECT 1 FROM entry_changes AS newer
  WHERE newer.user_id=entry_changes.user_id AND newer.entry=entry_changes.entry AND newer.seq>entry_changes.seq
);
