-- Problems seen recently. A row outlives its problem by a day once emailed, so a flapping one is not news again.
CREATE TABLE alerts (
  key TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  emailed_at INTEGER
);

-- The latest report from each server about its own units.
CREATE TABLE reports (
  host TEXT PRIMARY KEY,
  reported_at INTEGER NOT NULL,
  problems TEXT NOT NULL
);
