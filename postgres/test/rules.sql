-- What the database accepts and refuses by itself, without the API.
\set ON_ERROR_STOP on

-- Books a job on 15 January 2027. Times are like '14:00'.
CREATE FUNCTION book(mechanic integer, starts time, ends time) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'brakes', mechanic,
          ('2027-01-15'::date + starts) AT TIME ZONE 'UTC', ('2027-01-15'::date + ends) AT TIME ZONE 'UTC')
  RETURNING id;
$$;

CREATE PROCEDURE accepts(what text, statement text) LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RAISE NOTICE 'ok: accepts %', what;
END $$;

-- The statement must fail with exactly this kind of error. Anything else stops the test.
CREATE PROCEDURE refuses(what text, expected text, statement text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> expected THEN
      RAISE EXCEPTION '%: expected error %, got % (%)', what, expected, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'ok: refuses %', what;
    RETURN;
  END;
  RAISE EXCEPTION 'accepted %', what;
END $$;

-- Overlaps. 23P01 is the error of the rule in 0002_no_overlaps.sql.
CALL accepts('a first job, 14:00 to 14:45', $$ SELECT book(1, '14:00', '14:45') $$);
CALL refuses('the same time', '23P01', $$ SELECT book(1, '14:00', '14:45') $$);
CALL refuses('one minute at the end of it', '23P01', $$ SELECT book(1, '14:44', '15:30') $$);
CALL refuses('one minute at the start of it', '23P01', $$ SELECT book(1, '13:30', '14:01') $$);
CALL refuses('a job inside it', '23P01', $$ SELECT book(1, '14:15', '14:30') $$);
CALL refuses('a job around it', '23P01', $$ SELECT book(1, '13:00', '16:00') $$);
CALL accepts('a job that starts when it ends', $$ SELECT book(1, '14:45', '15:30') $$);
CALL accepts('a job that ends when it starts', $$ SELECT book(1, '13:15', '14:00') $$);
CALL accepts('the same time with the other mechanic', $$ SELECT book(2, '14:00', '14:45') $$);

-- Cancelling.
UPDATE appointments SET cancelled_at = now() WHERE mechanic_id = 2;
CALL accepts('the time of a cancelled job', $$ SELECT book(2, '14:00', '14:45') $$);
CALL refuses('bringing back a cancelled job whose time was taken', '23P01', $$ UPDATE appointments SET cancelled_at = NULL $$);

-- The rest of the tables.
CALL refuses('a repeated request key', '23505', $$ UPDATE appointments SET request_key = '00000000-0000-4000-8000-000000000001' $$);
CALL refuses('an end before the start', '23514', $$ SELECT book(1, '18:45', '18:00') $$);
CALL refuses('a mechanic who does not exist', '23503', $$ SELECT book(99, '18:00', '18:45') $$);
CALL refuses('a service of 20 minutes', '23514', $$ INSERT INTO services (id, minutes) VALUES ('odd', 20) $$);
