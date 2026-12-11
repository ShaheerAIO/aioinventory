-- AIO Inventory — Postgres schema (AWS). Applied on every server start; idempotent.
--
-- `fields` holds what Firestore kept in inventory/main (+ inventory/movements and the
-- audits collection): one row per top-level field (movements, shipments, orders, ...),
-- its value the same JSON the browser has always worked with. Postgres has no 1MB
-- document limit, so nothing is split. `version` comes from one shared sequence, so a
-- browser can ask for "every field changed since N". `json`, not `jsonb`, so object
-- keys keep the order the app wrote them in (jsonb re-sorts them); cast to jsonb to query.

CREATE SEQUENCE IF NOT EXISTS change_seq;

CREATE TABLE IF NOT EXISTS fields (
  name       text PRIMARY KEY,
  value      json NOT NULL,
  version    bigint NOT NULL DEFAULT nextval('change_seq'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Was Firestore users/<uid>: { name, email, role, perms?, deleted?, migratedTo?, ... }
CREATE TABLE IF NOT EXISTS users (
  uid  text PRIMARY KEY,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS users_email ON users (lower(data->>'email'));

-- Append-only: the server never updates or deletes a row (was Firestore activityLog)
CREATE TABLE IF NOT EXISTS activity_log (
  id    text PRIMARY KEY,
  at    timestamptz NOT NULL DEFAULT now(),
  uid   text NOT NULL,
  email text NOT NULL,
  data  jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at DESC, id DESC);

-- Uploaded shipment/order documents and issued RFQ PDFs (was Firebase Storage).
-- Served at /files/<token>/<name>; the token is the secret, like a Firebase download URL.
CREATE TABLE IF NOT EXISTS documents (
  token        text PRIMARY KEY,
  path         text NOT NULL UNIQUE,
  name         text NOT NULL,
  content_type text NOT NULL,
  size         integer NOT NULL,
  bytes        bytea NOT NULL,
  uploaded_by  text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Small server bookkeeping (e.g. when the nightly HubSpot sync last ran)
CREATE TABLE IF NOT EXISTS meta (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);
