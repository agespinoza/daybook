-- Checks what the database refuses by itself, without the API. Leaves nothing behind.
\set ON_ERROR_STOP on
SET client_min_messages = notice;
BEGIN;

-- Runs a statement that must fail with one kind of error. Anything else stops the test.
CREATE FUNCTION pg_temp.must_fail(what text, expected text, statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> expected THEN
      RAISE EXCEPTION '%: expected error %, got % (%)', what, expected, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'ok: %', what;
    RETURN;
  END;
  RAISE EXCEPTION '%: the database accepted it', what;
END $$;

DO $$
BEGIN
  ASSERT (SELECT count(*) FROM services) = 3, 'there are three services';
  ASSERT (SELECT count(*) FROM mechanics) = 2, 'there are two mechanics';
END $$;

INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000001', 'brakes', 1, '2027-01-15 14:00Z', '2027-01-15 14:45Z');

SELECT pg_temp.must_fail('a repeated request key', '23505', $$
  INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000001', 'brakes', 2, '2027-01-16 14:00Z', '2027-01-16 14:45Z') $$);

SELECT pg_temp.must_fail('an end before the start', '23514', $$
  INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'brakes', 1, '2027-01-17 14:45Z', '2027-01-17 14:00Z') $$);

SELECT pg_temp.must_fail('a mechanic who does not exist', '23503', $$
  INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'brakes', 99, '2027-01-18 14:00Z', '2027-01-18 14:45Z') $$);

SELECT pg_temp.must_fail('a service of 20 minutes', '23514', $$
  INSERT INTO services (id, minutes) VALUES ('odd', 20) $$);

ROLLBACK;
