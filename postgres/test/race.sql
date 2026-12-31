-- One of the 20 clients of the race in run.sh. In every round, all of them want the same hour of a new day.
-- Each tries the first mechanic and then the second. ON CONFLICT DO NOTHING turns "the rule refused it" into no rows.
\set round :round + 1
WITH booked AS (
  INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
  VALUES (gen_random_uuid(), gen_random_uuid(), 'brakes', 1,
          '2030-01-01 14:00Z'::timestamptz + :round * interval '1 day', '2030-01-01 14:45Z'::timestamptz + :round * interval '1 day')
  ON CONFLICT DO NOTHING RETURNING id
) SELECT count(*) AS booked FROM booked \gset
\if :booked = 0
INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
VALUES (gen_random_uuid(), gen_random_uuid(), 'brakes', 2,
        '2030-01-01 14:00Z'::timestamptz + :round * interval '1 day', '2030-01-01 14:45Z'::timestamptz + :round * interval '1 day')
ON CONFLICT DO NOTHING;
\endif
