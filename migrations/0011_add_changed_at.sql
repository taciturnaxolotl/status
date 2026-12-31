-- When the service last went from reachable to unreachable or back.
ALTER TABLE service_latest ADD COLUMN changed_at INTEGER;
