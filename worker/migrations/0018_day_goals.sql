-- The goals that applied on each day. Everywhere else only the current ones are kept.
CREATE TABLE day_goals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  -- With activity included, as the app shows it. NULL without a calorie goal.
  calories INTEGER,
  direction TEXT,
  targets TEXT NOT NULL CHECK(json_valid(targets)),
  PRIMARY KEY(user_id,day)
) WITHOUT ROWID;
