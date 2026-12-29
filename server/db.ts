import { SQL } from "bun";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to a Postgres connection string.");
export const sql = new SQL(url, { max: 12 });

/** Runs on every start. Each statement is safe to repeat. */
export async function migrate() {
  await sql.unsafe(`
  create table if not exists meta (k text primary key, v text not null);
  create table if not exists restaurants (
    id serial primary key, slug text unique not null, live boolean not null default true, demo boolean not null default false,
    keyver int not null default 1, profile jsonb not null, layout jsonb not null, menu jsonb not null,
    created_at timestamptz not null default now());
  create table if not exists photos (restaurant_id int primary key references restaurants on delete cascade, mime text not null, bytes bytea not null, at timestamptz not null default now());
  create table if not exists bookings (
    id serial primary key, restaurant_id int not null references restaurants on delete cascade, table_id int not null,
    code text unique not null, name text not null, phone text not null default '', party int not null, note text not null default '',
    starts_at timestamptz not null, ends_at timestamptz not null, status text not null default 'booked', created_at timestamptz not null default now());
  create index if not exists bookings_when on bookings (restaurant_id, starts_at);
  create table if not exists visits (
    id serial primary key, restaurant_id int not null references restaurants on delete cascade, table_id int not null, booking_id int references bookings,
    opened_at timestamptz not null default now(), greeted_at timestamptz, greeted_by text, sweet_at timestamptz,
    paid_at timestamptz, paid_by text, paid_how text, rating int, closed_at timestamptz);
  create unique index if not exists one_open_visit on visits (restaurant_id, table_id) where closed_at is null;
  create table if not exists orders (
    id serial primary key, visit_id int not null references visits on delete cascade, restaurant_id int not null, table_id int not null,
    items jsonb not null, total numeric(10,2) not null, note text not null default '', status text not null default 'new', client_id text unique,
    at timestamptz not null default now(), ok_at timestamptz, ok_by text, ready_at timestamptz, done_at timestamptz, done_by text, check_at timestamptz, check_by text);
  create index if not exists orders_visit on orders (visit_id);
  create table if not exists calls (
    id serial primary key, visit_id int not null references visits on delete cascade, restaurant_id int not null, table_id int not null,
    kind text not null, at timestamptz not null default now(), done_at timestamptz, done_by text);
  create index if not exists calls_visit on calls (visit_id);
  create table if not exists leads (id serial primary key, restaurant text not null, name text not null, phone text not null default '', email text not null default '', city text not null default '', source text not null default '', done boolean not null default false, at timestamptz not null default now());
  create table if not exists pushes (booking_id int not null references bookings on delete cascade, endpoint text not null, p256dh text not null, auth text not null, primary key (booking_id, endpoint));
  alter table visits add column if not exists via text not null default 'tablet';
  alter table visits add column if not exists code text not null default '';
  alter table bookings add column if not exists extra jsonb not null default '[]';
  alter table orders add column if not exists placed_by text not null default '';
  update restaurants set layout = jsonb_build_object('rooms', jsonb_build_array('{"id": 1, "name": "Main room"}'::jsonb || layout)) where layout->'rooms' is null;
  alter table photos add column if not exists room_id int not null default 1;
  alter table photos drop constraint if exists photos_pkey;
  create unique index if not exists photo_of_room on photos (restaurant_id, room_id);
  update restaurants set profile = profile || '{"walkins": true}'::jsonb where profile->'walkins' is null;
  `);
}

export async function secret(name: string) {
  const fresh = crypto.getRandomValues(new Uint8Array(32)).toHex();
  await sql`insert into meta (k, v) values (${name}, ${fresh}) on conflict do nothing`;
  return (await sql`select v from meta where k = ${name}`)[0].v as string;
}
