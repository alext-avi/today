-- The amount, unit and reference nutrition behind a meal's text portion and totals.
-- NULL when only the text is known. An older Worker changes the meal and not this, so
-- it is only used while it still matches.
ALTER TABLE entries ADD COLUMN portion TEXT CHECK(portion IS NULL OR json_valid(portion));
