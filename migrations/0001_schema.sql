CREATE TABLE services (
  id      TEXT PRIMARY KEY,
  minutes INTEGER NOT NULL CHECK (minutes > 0 AND minutes % 15 = 0)
) STRICT;

CREATE TABLE mechanics (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

-- Times are UTC, in milliseconds.
CREATE TABLE appointments (
  id           TEXT PRIMARY KEY,
  request_key  TEXT NOT NULL UNIQUE, -- the Idempotency-Key header: one request, one appointment
  service_id   TEXT NOT NULL REFERENCES services (id),
  mechanic_id  INTEGER NOT NULL REFERENCES mechanics (id),
  starts_at    INTEGER NOT NULL,
  ends_at      INTEGER NOT NULL CHECK (ends_at > starts_at),
  cancelled_at INTEGER
) STRICT;

-- The rule of the whole system. A day is cut into blocks of 15 minutes, and an appointment takes
-- every block it touches. The primary key lets each block of each mechanic be taken only once, so
-- two appointments can never overlap, whatever the code above does.
CREATE TABLE taken_blocks (
  mechanic_id    INTEGER NOT NULL REFERENCES mechanics (id),
  block          INTEGER NOT NULL, -- quarters of an hour since 1970
  appointment_id TEXT NOT NULL REFERENCES appointments (id) ON DELETE CASCADE,
  PRIMARY KEY (mechanic_id, block)
) STRICT, WITHOUT ROWID;

CREATE INDEX taken_blocks_by_appointment ON taken_blocks (appointment_id);

-- An invented bicycle workshop.
INSERT INTO services (id, minutes) VALUES ('flat-tire', 30), ('brakes', 45), ('tune-up', 90);
INSERT INTO mechanics (id, name) VALUES (1, 'Noor'), (2, 'Teo');
