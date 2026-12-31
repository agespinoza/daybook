-- The rule of the whole system: a mechanic does one job at a time.
--
-- PostgreSQL refuses an appointment when another one has the same mechanic (=) and a time that overlaps (&&).
-- A range includes its start and not its end, so a job may begin at the minute when the one before it ends.
-- Cancelled appointments do not count, so cancelling frees the time.
CREATE EXTENSION btree_gist; -- lets one index hold both a number and a range of time

ALTER TABLE appointments ADD CONSTRAINT one_job_at_a_time
  EXCLUDE USING gist (mechanic_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
  WHERE (cancelled_at IS NULL);
