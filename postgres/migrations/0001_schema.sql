CREATE TABLE services (
  id      text PRIMARY KEY,
  minutes integer NOT NULL CHECK (minutes > 0 AND minutes % 15 = 0)
);

CREATE TABLE mechanics (
  id   integer PRIMARY KEY,
  name text NOT NULL
);

-- Nothing here stops two appointments from overlapping yet. That rule comes in the next migration.
CREATE TABLE appointments (
  id           uuid PRIMARY KEY,
  request_key  uuid NOT NULL UNIQUE, -- the Idempotency-Key header: one request, one appointment
  service_id   text NOT NULL REFERENCES services (id),
  mechanic_id  integer NOT NULL REFERENCES mechanics (id),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL CHECK (ends_at > starts_at),
  cancelled_at timestamptz
);

-- An invented bicycle workshop.
INSERT INTO services (id, minutes) VALUES ('flat-tire', 30), ('brakes', 45), ('tune-up', 90);
INSERT INTO mechanics (id, name) VALUES (1, 'Noor'), (2, 'Teo');
