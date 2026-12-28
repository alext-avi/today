-- Where to tell a phone's widgets to refresh. One row per signed-in phone, so
-- signing out or deleting the account removes it.
CREATE TABLE widget_devices (
  session_id TEXT PRIMARY KEY REFERENCES credentials(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  -- Digest of the totals the widgets last fetched or were last told to fetch.
  seen TEXT NOT NULL,
  -- When to compare totals again. NULL when nothing has changed.
  due INTEGER,
  pushed_at INTEGER NOT NULL DEFAULT 0,
  -- Failed pushes in a row.
  tries INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX user_widgets ON widget_devices(user_id);
CREATE INDEX due_widgets ON widget_devices(due) WHERE due IS NOT NULL;
