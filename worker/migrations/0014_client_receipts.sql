-- Keep a device report on its original request, with the same retention.
ALTER TABLE events ADD COLUMN client_at INTEGER;
ALTER TABLE events ADD COLUMN client_ms INTEGER;
ALTER TABLE events ADD COLUMN client_result TEXT;
CREATE INDEX event_request ON events(request_id, user_id, source);
