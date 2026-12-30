-- Keep a device report on its original request, with the same retention.
ALTER TABLE events ADD COLUMN client_at INTEGER;
ALTER TABLE events ADD COLUMN client_ms INTEGER;
ALTER TABLE events ADD COLUMN client_result TEXT;
-- Replayed pages of a Health export keep their server trace without index churn.
CREATE INDEX event_request ON events(request_id, user_id, source)
  WHERE source IN ('app','widget') AND (operation!='changes' OR status>=400);
