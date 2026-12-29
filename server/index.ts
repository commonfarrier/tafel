import { join, normalize } from "node:path";
import { check, initAuth, mint, ownerVersion, passes, type Pass } from "./auth";
import { migrate, sql } from "./db";
import { Bad, cleanLayout, cleanMenu, cleanProfile, cleanText, DEFAULT_HOURS, localDate, priceOrder, slotTimes, tableName, tablesOf } from "./domain";
import { canRead, readPhoto } from "./photo";
import { cleanSub, deliver, newKeys, type Keys, type Sub } from "./push";
import { qrPng } from "./qr";
import { seed, STARTER_MENU } from "./seed";

type Ctx = { req: Request; url: URL; p: string[]; ip: string; body: any; passes: Partial<Record<Pass["kind"], Pass>> };
type Row = Record<string, any>;
const json = (data: any, status = 200, headers: Record<string, string> = {}) => Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });
const ts = (d: any) => (d ? new Date(d).getTime() : 0);

/* ---- limits ---- */
const hits = new Map<string, number[]>();
function limit(key: string, max: number, ms: number) { const now = Date.now(), a = (hits.get(key) ?? []).filter((t) => t > now - ms); if (a.length >= max) throw new Bad("Too many tries. Wait a little and try again.", 429); a.push(now); hits.set(key, a); if (hits.size > 5000) for (const [k, v] of hits) if (v[v.length - 1] < now - 36e5) hits.delete(k); }

/* ---- who may do what ---- */
async function bySlug(slug: string): Promise<Row> { const r = (await sql`select * from restaurants where slug = ${slug}`)[0]; if (!r) throw new Bad("That restaurant isn't here.", 404); return r; }
const isOwner = (c: Ctx) => !!c.passes.owner;
async function asAdmin(c: Ctx) { const r = await bySlug(c.p[1]); if (!isOwner(c) && c.passes.admin?.rid !== r.id) throw new Bad("Open your private admin link first.", 401); return r; }
async function asStaff(c: Ctx) { const r = await bySlug(c.p[1]); if (!isOwner(c) && c.passes.admin?.rid !== r.id && c.passes.staff?.rid !== r.id) throw new Bad("Open your private staff link first.", 401); return r; }
/** The tablet on a table ("table/…") or a guest's own phone ("here/…"). Both see and add to the same visit. */
async function asTable(c: Ctx) { const own = c.p[0] === "here", t = own ? c.passes.guest : c.passes.table; if (!t) throw new Bad(own ? "This table has been closed. Scan the code on your table to start again." : "This device isn't set up as a table yet.", 401); const r = (await sql`select * from restaurants where id = ${t.rid}`)[0], table = r && tablesOf(r.layout).find((x: any) => x.id === t.tid); if (!table) throw new Bad("This table is no longer in the room plan.", 410); return { r, table }; }

/* ---- booking notifications ---- */
let pushKeys: Keys, host = "";
async function initPush() { await sql`insert into meta (k, v) values ('push', ${JSON.stringify(await newKeys())}) on conflict do nothing`; pushKeys = JSON.parse((await sql`select v from meta where k = 'push'`)[0].v); }
/** Tell every device that asked about this booking. True if at least one message was accepted. */
async function tell(b: Row, only?: string) {
  const r = (await sql`select profile, layout from restaurants where id = ${b.restaurant_id}`)[0], subs = await sql`select * from pushes where booking_id = ${b.id} and (${only ?? null}::text is null or endpoint = ${only ?? null})`; if (!r || !subs.length) return false;
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: r.profile.tz }).format(b.starts_at), when = `${f({ weekday: "short", day: "numeric", month: "short" })} at ${f({ hour: "2-digit", minute: "2-digit" })}`, on = b.status === "booked", here = b.status === "seated";
  const msg = { title: here ? `Welcome to ${r.profile.name}` : on ? `Your table at ${r.profile.name} is booked` : `${r.profile.name} cancelled your booking`, body: here ? `Table ${tableName(r.layout, b.table_id)} is ready for you.${r.profile.walkins ? " Tap to order from your phone." : ""}` : on ? `${when}. Table ${tableName(r.layout, b.table_id)}, ${b.party} ${b.party === 1 ? "person" : "people"}. Show this code when you arrive.` : `It was for ${when}.`, tag: "booking-" + b.code, url: "/booking/" + b.code, ...(on ? { image: `/api/booking/${b.code}/qr.png?wide=1` } : {}) };
  const res = await Promise.all(subs.map(async (s: Row) => { const out = await deliver(s as Sub, msg, pushKeys, host.startsWith("https") ? host : "mailto:hello@example.com"); if (out === "gone") await sql`delete from pushes where booking_id = ${b.id} and endpoint = ${s.endpoint}`; return out; })); return res.includes("sent");
}
/** Give a booked party their table. Guests who already scanned the code on it keep that visit; anyone else has to leave first. */
async function seatBooking(r: Row, b: Row) {
  await clearPaid(r.id, b.table_id, 0); const now = (await sql`select id, booking_id, opened_at from visits where restaurant_id = ${r.id} and table_id = ${b.table_id} and closed_at is null`)[0];
  if (now && now.booking_id !== b.id && (now.booking_id || ts(now.opened_at) < ts(b.starts_at) - 45 * 60e3)) throw new Bad(`Table ${tableName(r.layout, b.table_id)} still has guests. Free it first, then try again.`, 409);
  const s = one(await sql`update bookings set status = 'seated' where id = ${b.id} and status = 'booked' returning *`), v = await openVisit(r.id, b.table_id, b.id, "booking"); if (v.booking_id === null) await sql`update visits set booking_id = ${b.id} where id = ${v.id}`;
  tell(s).catch((e) => console.error("tell", e?.message)); return s;
}
const bookingBy = async (code: string) => { const b = (await sql`select * from bookings where code = ${code}`)[0]; if (!b) throw new Bad("We can't find that booking.", 404); return b as Row; };

/* ---- live updates: devices are told that something changed, then fetch what they may see ---- */
let server: ReturnType<typeof Bun.serve>;
const changed = (rid: number, what = "service") => { server.publish("r" + rid, what); };

/* ---- views ---- */
const publicInfo = (r: Row) => ({ slug: r.slug, demo: r.demo, live: r.live, profile: r.profile, layout: r.layout, menu: r.menu });
/** Tables with guests now, including the ones pushed together for a group that has arrived. */
const inUse = async (rid: number, tx: any = sql) => new Set<number>((await tx`select v.table_id, b.extra from visits v left join bookings b on b.id = v.booking_id where v.restaurant_id = ${rid} and v.closed_at is null`).flatMap((v: Row) => [v.table_id, ...(v.extra ?? [])]));
async function occupancy(r: Row) {
  const open = await inUse(r.id);
  const soon = (await sql`select table_id, extra, starts_at as at from bookings where restaurant_id = ${r.id} and status = 'booked' and starts_at < now() + interval '90 minutes' and ends_at > now() order by starts_at`).flatMap((b: Row) => [b.table_id, ...b.extra].map((table_id) => ({ table_id, at: b.at })));
  return Object.fromEntries(tablesOf(r.layout).map((t: any) => [t.id, open.has(t.id) ? { s: "busy" } : ((b) => (b ? { s: "soon", at: ts(b.at) } : { s: "free" }))(soon.find((o: Row) => o.table_id === t.id))]));
}
const orderOut = (o: Row) => ({ id: o.id, v: o.visit_id, t: o.table_id, items: o.items, total: +o.total, note: o.note, s: o.status, at: ts(o.at), okAt: ts(o.ok_at), okBy: o.ok_by, readyAt: ts(o.ready_at), doneAt: ts(o.done_at), dBy: o.done_by, checkAt: ts(o.check_at), cBy: o.check_by, from: o.placed_by });
const visitOut = (v: Row) => ({ id: v.id, t: v.table_id, at: ts(v.opened_at), greeted: ts(v.greeted_at), gBy: v.greeted_by, sweet: ts(v.sweet_at), paidAt: ts(v.paid_at), paidHow: v.paid_how, paidBy: v.paid_by, rating: v.rating, closed: ts(v.closed_at), via: v.via, code: v.code });
const callOut = (k: Row) => ({ id: k.id, v: k.visit_id, t: k.table_id, kind: k.kind, at: ts(k.at), doneAt: ts(k.done_at), by: k.done_by });
const bookingOut = (b: Row) => ({ id: b.id, t: b.table_id, code: b.code, name: b.name, phone: b.phone, party: b.party, note: b.note, x: b.extra, at: ts(b.starts_at), until: ts(b.ends_at), status: b.status });
async function service(r: Row) {
  const visits = await sql`select * from visits where restaurant_id = ${r.id} and (closed_at is null or opened_at > now() - interval '16 hours') order by id`;
  const ids = visits.map((v: Row) => v.id), none = !ids.length;
  const [orders, calls, bookings] = await Promise.all([
    none ? [] : sql`select * from orders where visit_id in ${sql(ids)} order by id`, none ? [] : sql`select * from calls where visit_id in ${sql(ids)} order by id`,
    sql`select * from bookings where restaurant_id = ${r.id} and starts_at between now() - interval '4 hours' and now() + interval '16 hours' and status in ('booked','seated') order by starts_at`]);
  return { now: Date.now(), visits: visits.map(visitOut), orders: orders.map(orderOut), calls: calls.map(callOut), bookings: bookings.map(bookingOut) };
}
const PAY = ["card", "cash", "split"], CALLS = ["water", "cutlery", "question", "problem", ...PAY];
const one = (rows: Row[]) => { if (!rows.length) throw new Bad("Someone else has already done that.", 409); return rows[0]; };
const joinCode = () => String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
async function openVisit(rid: number, tid: number, booking: number | null = null, via = "tablet") {
  return (await sql`insert into visits (restaurant_id, table_id, booking_id, via, code) values (${rid}, ${tid}, ${booking}, ${via}, ${joinCode()}) on conflict (restaurant_id, table_id) where closed_at is null do nothing returning *`)[0]
    ?? (await sql`select * from visits where restaurant_id = ${rid} and table_id = ${tid} and closed_at is null`)[0];
}
/** Every table that is free then, best fit first. A bigger group can still take a smaller table: the restaurant arranges the seating. */
async function freeTables(r: Row, party: number, from: Date, to: Date, tx: any = sql, but = 0) {
  const taken = new Set<number>((await tx`select table_id, extra from bookings where restaurant_id = ${r.id} and id <> ${but} and status in ('booked','seated') and starts_at < ${to} and ends_at > ${from}`).flatMap((b: Row) => [b.table_id, ...b.extra]));
  if (from.getTime() < Date.now() + 60 * 60e3) for (const t of await inUse(r.id, tx)) taken.add(t);
  return tablesOf(r.layout).filter((t: any) => !taken.has(t.id)).sort((a: any, b: any) => { const x = a.seats >= party, y = b.seats >= party; return x !== y ? (x ? -1 : 1) : x ? a.seats - b.seats : b.seats - a.seats; });
}
/** Tables staff can still add to a booking. A group that is already seated needs them from now, even if it is running late. */
const spare = async (r: Row, b: Row, tx: any = sql) => { const seated = b.status === "seated", now = Date.now(); return (await freeTables(r, 1, seated ? new Date(now) : b.starts_at, seated ? new Date(Math.max(ts(b.ends_at), now + 36e5)) : b.ends_at, tx, b.id)).map((t: any) => t.id).filter((id: number) => id !== b.table_id && !b.extra.includes(id)); };
const roomId = (c: Ctx) => Math.min(99, Math.max(1, Math.floor(Number(c.url.searchParams.get("room"))) || 1));
const code = () => crypto.getRandomValues(new Uint8Array(9)).toBase64({ alphabet: "base64url" });
const cookie = (kind: string, token: string, secure: boolean) => `k_${kind}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${kind === "table" ? 31536000 : 15552000}${secure ? "; Secure" : ""}`;
/** Give this phone a pass for the visit, and send it to the ordering page. */
const letIn = async (c: Ctx, v: Row) => json({ go: "/here" }, 200, { "set-cookie": cookie("guest", await mint("guest", v.restaurant_id, v.table_id, v.id), c.url.protocol === "https:") });
/** New guests at a table that was paid but not yet reset get a fresh visit, not the last party's bill. */
const clearPaid = (rid: number, tid: number, after = 60) => sql`with v as (update visits set closed_at = now() where restaurant_id = ${rid} and table_id = ${tid} and closed_at is null and paid_at <= now() - make_interval(secs => ${after}) returning booking_id)
  update bookings set status = 'done', ends_at = greatest(starts_at, least(ends_at, now())) where id in (select booking_id from v)`;
const links = async (r: Row) => ({ admin: await mint("admin", r.id, 0, r.keyver), staff: await mint("staff", r.id, 0, r.keyver), tables: await Promise.all(tablesOf(r.layout).map(async (t: any) => ({ id: t.id, name: tableName(r.layout, t.id), key: await mint("table", r.id, t.id, r.keyver), seat: await mint("seat", r.id, t.id, r.keyver) }))) });

/* ---- routes ---- */
const routes: Record<string, (c: Ctx) => Promise<any>> = {
  "GET health": async () => { await sql`select 1`; return { ok: true }; },
  "GET me": async (c) => { const o: any = {}; for (const [k, p] of Object.entries(c.passes)) o[k] = p!.rid ? { slug: (await sql`select slug from restaurants where id = ${p!.rid}`)[0]?.slug, table: p!.tid } : {}; return o; },
  "POST key": async (c) => {
    limit("key" + c.ip, 200, 6e5); // a whole restaurant can share one Wi-Fi address
    const token = String(c.body?.key ?? ""), p = await check(token); if (!p) throw new Bad("This link no longer works. Ask for a new one.", 401);
    if (p.kind === "guest") throw new Bad("This link no longer works. Scan the code on your table.", 401);
    if (p.kind === "seat") {
      const r = (await sql`select * from restaurants where id = ${p.rid}`)[0]; if (!tablesOf(r.layout).some((t: any) => t.id === p.tid)) throw new Bad("This table is no longer in the room plan. Ask a waiter.", 410); if (!r.profile.walkins) throw new Bad("Ordering by phone is switched off here. Your waiter will take your order.", 403);
      await clearPaid(r.id, p.tid); const v = await openVisit(r.id, p.tid, null, "qr"); changed(r.id); return letIn(c, v);
    }
    const slug = p.rid ? (await sql`select slug from restaurants where id = ${p.rid}`)[0].slug : "";
    return json({ go: { owner: "/owner", admin: `/manage/${slug}`, staff: `/service/${slug}`, table: "/table" }[p.kind as "owner"] }, 200, { "set-cookie": cookie(p.kind, token, c.url.protocol === "https:") });
  },
  "POST signout": async (c) => { const k = String(c.body?.kind); if (!["owner", "admin", "staff", "table", "guest"].includes(k)) throw new Bad("Unknown."); return json({ ok: true }, 200, { "set-cookie": `k_${k}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` }); },

  /* public */
  "GET restaurants": async () => (await sql`select * from restaurants where live order by demo, id desc limit 200`).map((r: Row) => ({ slug: r.slug, demo: r.demo, name: r.profile.name, line: r.profile.line, address: r.profile.address, colors: r.layout.rooms[0].colors, layout: r.layout, seats: tablesOf(r.layout).reduce((a: number, t: any) => a + t.seats, 0) })),
  "GET r/*": async (c) => { const r = await bySlug(c.p[1]); if (!r.live && !isOwner(c) && c.passes.admin?.rid !== r.id) throw new Bad("This restaurant isn't open to visitors yet.", 404); return { ...publicInfo(r), now: await occupancy(r) }; },
  "GET r/*/slots": async (c) => {
    const r = await bySlug(c.p[1]), slots = slotTimes(r.profile, c.url.searchParams.get("date") ?? ""), out = [];
    for (const s of slots) out.push({ time: s.time, tables: (await freeTables(r, 1, s.at, new Date(s.at.getTime() + r.profile.stay * 60e3))).map((t: any) => t.id) });
    return { slots: out, today: localDate(Date.now(), r.profile.tz) };
  },
  "POST r/*/book": async (c) => {
    limit("book" + c.ip, 8, 36e5); const r = await bySlug(c.p[1]), b = c.body ?? {}; if (!r.live || !r.profile.bookings) throw new Bad("This restaurant isn't taking bookings here.");
    const name = cleanText(b.name, 60), phone = cleanText(b.phone, 30), party = Math.floor(Number(b.party)); if (!name) throw new Bad("Add the name for the booking."); if (phone.replace(/\D/g, "").length < 7) throw new Bad("Add a phone number the restaurant can reach you on."); if (!(party >= 1 && party <= 9999)) throw new Bad("How many people are coming?");
    const slot = slotTimes(r.profile, String(b.date)).find((s) => s.time === b.time); if (!slot) throw new Bad("That time isn't available. Pick another one.");
    if (slot.at.getTime() > Date.now() + 120 * 864e5) throw new Bad("Bookings open 120 days ahead.");
    const end = new Date(slot.at.getTime() + r.profile.stay * 60e3);
    const row = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${r.id})`; // one booking at a time per restaurant, so a table is never given twice
      const free = await freeTables(r, party, slot.at, end, tx), t = b.table ? free.find((x: any) => x.id === Number(b.table)) : free[0]; if (!t) throw new Bad("That table has just been taken. Pick another table or time.", 409);
      return (await tx`insert into bookings (restaurant_id, table_id, code, name, phone, party, note, starts_at, ends_at) values (${r.id}, ${t.id}, ${code()}, ${name}, ${phone}, ${party}, ${cleanText(b.note, 200)}, ${slot.at}, ${end}) returning *`)[0];
    });
    changed(r.id); return bookingOut(row);
  },
  /* already at the restaurant: no booking, straight to ordering */
  "POST r/*/here": async (c) => {
    limit("here" + c.ip, 80, 36e5); const r = await bySlug(c.p[1]), t = tablesOf(r.layout).find((x: any) => x.id === Number(c.body?.table)); if (!r.live || !r.profile.walkins) throw new Bad("Ordering by phone is switched off here. Your waiter will take your order."); if (!t) throw new Bad("Tap the table you're sitting at.");
    await clearPaid(r.id, t.id); const v = (await sql`select * from visits where restaurant_id = ${r.id} and table_id = ${t.id} and closed_at is null`)[0];
    if (v) { limit("join" + v.id, 12, 6e5); if (!v.code || String(c.body?.code ?? "").trim() !== v.code) throw new Bad(c.body?.code ? "That code doesn't match this table. Check it with your friends or your waiter." : "This table is already in use. Add its 4-digit code to join.", 409); return letIn(c, v); }
    const g = (await sql`select b.table_id from visits v join bookings b on b.id = v.booking_id where v.restaurant_id = ${r.id} and v.closed_at is null and b.extra @> to_jsonb(${t.id}::int) limit 1`)[0]; if (g) throw new Bad(`Table ${tableName(r.layout, t.id)} is joined to table ${tableName(r.layout, g.table_id)} for a group. If you're with them, choose table ${tableName(r.layout, g.table_id)}.`, 409);
    const b = (await sql`select starts_at from bookings where restaurant_id = ${r.id} and (table_id = ${t.id} or extra @> to_jsonb(${t.id}::int)) and status = 'booked' and starts_at < now() + interval '45 minutes' and starts_at > now() - interval '30 minutes' limit 1`)[0];
    if (b) throw new Bad(`Table ${tableName(r.layout, t.id)} is booked for ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: r.profile.tz }).format(b.starts_at)}. If that's you, check in from your booking page. If not, choose another table.`, 409);
    const n = await openVisit(r.id, t.id, null, "web"); if (n.via !== "web") throw new Bad("This table was just taken. Add its 4-digit code to join.", 409); changed(r.id); return letIn(c, n);
  },
  "POST booking/*/arrive": async (c) => {
    const b = (await sql`select * from bookings where code = ${c.p[1]}`)[0]; if (!b) throw new Bad("We can't find that booking.", 404);
    if (b.status === "seated") { const v = (await sql`select * from visits where booking_id = ${b.id} and closed_at is null`)[0]; if (v) return letIn(c, v); }
    if (b.status !== "booked") throw new Bad("This booking is no longer open. Ask a waiter for help."); if (ts(b.starts_at) > Date.now() + 60 * 60e3) throw new Bad("You can check in from an hour before your booking."); if (ts(b.ends_at) < Date.now()) throw new Bad("This booking has passed. Ask a waiter for a table.");
    await clearPaid(b.restaurant_id, b.table_id); const v = await openVisit(b.restaurant_id, b.table_id, b.id, "booking"); if (v.booking_id !== b.id) throw new Bad("Your table is still in use. A waiter will help you.", 409);
    await sql`update bookings set status = 'seated' where id = ${b.id}`; changed(b.restaurant_id); return letIn(c, v);
  },
  "GET booking/*": async (c) => { const b = (await sql`select * from bookings where code = ${c.p[1]}`)[0]; if (!b) throw new Bad("We can't find that booking.", 404); const r = (await sql`select * from restaurants where id = ${b.restaurant_id}`)[0]; return { booking: bookingOut(b), restaurant: { slug: r.slug, profile: r.profile, table: tableName(r.layout, b.table_id) }, staff: c.passes.staff?.rid === r.id || c.passes.admin?.rid === r.id }; },
  "GET push/key": async () => ({ key: pushKeys.publicKey }),
  /* the code opens the booking: a guest sees it, a waiter's phone also offers to seat them */
  "GET booking/*/qr.png": async (c) => { const b = await bookingBy(c.p[1]); return new Response(qrPng(`${c.url.origin}/booking/${b.code}`, c.url.searchParams.has("wide")), { headers: { "content-type": "image/png", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } }); },
  /* iPhones only allow notifications from a page on the Home Screen, so a booking can be added there and opens as itself */
  "GET booking/*/app.webmanifest": async (c) => { const b = await bookingBy(c.p[1]), r = (await sql`select profile from restaurants where id = ${b.restaurant_id}`)[0], u = "/booking/" + b.code; return Response.json({ id: u, start_url: u, scope: "/", name: `${r.profile.name} booking`, short_name: r.profile.name, display: "standalone", background_color: "#1d0d17", theme_color: "#1d0d17", icons: [192, 512].map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) }, { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } }); },
  "POST booking/*/notify": async (c) => {
    limit("notify" + c.ip, 20, 36e5); const b = await bookingBy(c.p[1]), s = cleanSub(c.body?.sub); if (!s) throw new Bad("This browser can't receive notifications. Save the QR code instead."); if (b.status !== "booked") throw new Bad("This booking is no longer open.");
    if ((await sql`select count(*)::int as n from pushes where booking_id = ${b.id} and endpoint <> ${s.endpoint}`)[0].n >= 5) throw new Bad("This booking is already on five devices.");
    await sql`insert into pushes (booking_id, endpoint, p256dh, auth) values (${b.id}, ${s.endpoint}, ${s.p256dh}, ${s.auth}) on conflict (booking_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth`;
    if (!(await tell(b, s.endpoint))) throw new Bad("The notification could not be sent. Save the QR code instead.", 502); return { sent: true };
  },
  "POST booking/*/cancel": async (c) => { const b = one(await sql`update bookings set status = 'cancelled' where code = ${c.p[1]} and status = 'booked' returning *`); changed(b.restaurant_id); return bookingOut(b); },

  /* table tablet */
  "GET table": async (c) => {
    const { r, table } = await asTable(c), v = (await sql`select * from visits where restaurant_id = ${r.id} and table_id = ${table.id} and closed_at is null`)[0];
    const [orders, calls] = v ? await Promise.all([sql`select * from orders where visit_id = ${v.id} order by id`, sql`select * from calls where visit_id = ${v.id} order by id`]) : [[], []];
    const next = (await sql`select starts_at from bookings where restaurant_id = ${r.id} and (table_id = ${table.id} or extra @> to_jsonb(${table.id}::int)) and status = 'booked' and starts_at between now() - interval '30 minutes' and now() + interval '3 hours' order by starts_at limit 1`)[0];
    return { ...publicInfo(r), rid: r.id, table: table.id, visit: v ? visitOut(v) : null, orders: orders.map(orderOut), calls: calls.map(callOut), next: ts(next?.starts_at) };
  },
  "POST table/start": async (c) => { const { r, table } = await asTable(c); await clearPaid(r.id, table.id, 0); await openVisit(r.id, table.id); changed(r.id); return { ok: true }; },
  "POST table/order": async (c) => {
    const { r, table } = await asTable(c); limit(`order${r.id}.${table.id}`, 20, 6e5); const v = one(await sql`select * from visits where restaurant_id = ${r.id} and table_id = ${table.id} and closed_at is null and paid_at is null`), o = priceOrder(r.menu, c.body?.items), cid = cleanText(c.body?.cid, 40) || code();
    await sql`insert into orders (visit_id, restaurant_id, table_id, items, total, note, client_id) values (${v.id}, ${r.id}, ${table.id}, ${o.items}, ${o.total}, ${cleanText(c.body?.note, 300)}, ${`${v.id}:${cid}`}) on conflict (client_id) do nothing`; changed(r.id); return { ok: true };
  },
  "POST table/call": async (c) => {
    const { r, table } = await asTable(c), kind = String(c.body?.kind); if (!CALLS.includes(kind)) throw new Bad("Unknown request."); limit(`call${r.id}.${table.id}`, 20, 6e5);
    const v = one(await sql`select id from visits where restaurant_id = ${r.id} and table_id = ${table.id} and closed_at is null`), waiting = await sql`select id from calls where visit_id = ${v.id} and done_at is null and kind = ${kind}`;
    if (!waiting.length) await sql`insert into calls (visit_id, restaurant_id, table_id, kind) values (${v.id}, ${r.id}, ${table.id}, ${kind})`; changed(r.id); return { ok: true };
  },
  "POST table/rate": async (c) => { const { r, table } = await asTable(c), n = Math.floor(Number(c.body?.n)); if (!(n >= 1 && n <= 5)) throw new Bad("Pick 1 to 5."); one(await sql`update visits set rating = ${n} where restaurant_id = ${r.id} and table_id = ${table.id} and closed_at is null returning id`); changed(r.id); return { ok: true }; },

  /* waiters and kitchen */
  "GET service/*": async (c) => { const r = await asStaff(c); return { ...publicInfo(r), rid: r.id, ...(await service(r)) }; },
  "POST service/*": async (c) => {
    const r = await asStaff(c), { type } = c.body ?? {}, id = Math.floor(Number(c.body?.id)) || 0, by = cleanText(c.body?.by, 24) || "Staff", R = r.id;
    const acts: Record<string, () => Promise<any>> = {
      greet: () => sql`update visits set greeted_at = now(), greeted_by = ${by} where id = ${id} and restaurant_id = ${R} and greeted_at is null returning id`,
      ok: () => sql`update orders set status = 'cook', ok_at = now(), ok_by = ${by} where id = ${id} and restaurant_id = ${R} and status = 'new' returning id`,
      no: () => sql`update orders set status = 'no', ok_at = now(), ok_by = ${by} where id = ${id} and restaurant_id = ${R} and status = 'new' returning id`,
      ready: () => sql`update orders set status = 'ready', ready_at = now() where id = ${id} and restaurant_id = ${R} and status = 'cook' returning id`,
      served: () => sql`update orders set status = 'done', done_at = now(), done_by = ${by} where id = ${id} and restaurant_id = ${R} and status = 'ready' returning id`,
      checked: () => sql`update orders set check_at = now(), check_by = ${by} where id = ${id} and restaurant_id = ${R} and check_at is null returning id`,
      call: () => sql`update calls set done_at = now(), done_by = ${by} where id = ${id} and restaurant_id = ${R} and done_at is null returning id`,
      sweet: () => sql`update visits set sweet_at = now() where id = ${id} and restaurant_id = ${R} returning id`,
      paid: () => sql.begin(async (tx) => { const how = PAY.includes(c.body?.how) ? c.body.how : "card"; const v = await tx`update visits set paid_at = now(), paid_by = ${by}, paid_how = ${how} where id = ${id} and restaurant_id = ${R} and paid_at is null returning id`; if (v.length) await tx`update calls set done_at = now(), done_by = ${by} where visit_id = ${id} and done_at is null and kind in ('card','cash','split')`; return v; }),
      close: () => sql.begin(async (tx) => { const v = await tx`update visits set closed_at = now() where id = ${id} and restaurant_id = ${R} and closed_at is null returning id, booking_id`; if (v[0]?.booking_id) await tx`update bookings set status = 'done', ends_at = greatest(starts_at, least(ends_at, now())) where id = ${v[0].booking_id}`; return v; }),
      seat: async () => { if (!tablesOf(r.layout).some((t: any) => t.id === id)) throw new Bad("No such table."); return [await openVisit(R, id, null, "staff")]; },
      /* the waiter takes the order at the table, so it is already confirmed and goes straight to the kitchen */
      order: async () => {
        if (!tablesOf(r.layout).some((t: any) => t.id === id)) throw new Bad("No such table."); const o = priceOrder(r.menu, c.body?.items), cid = cleanText(c.body?.cid, 40) || code();
        const v = await openVisit(R, id, null, "staff"); if (v.paid_at) throw new Bad("This bill is already paid. Free the table before you take a new order.", 409);
        await sql`update visits set greeted_at = now(), greeted_by = ${by} where id = ${v.id} and greeted_at is null`;
        return sql`insert into orders (visit_id, restaurant_id, table_id, items, total, note, client_id, status, ok_at, ok_by, placed_by) values (${v.id}, ${R}, ${id}, ${o.items}, ${o.total}, ${cleanText(c.body?.note, 300)}, ${`${v.id}:${cid}`}, 'cook', now(), ${by}, ${by}) on conflict (client_id) do update set client_id = excluded.client_id returning id`;
      },
      arrive: async () => [await seatBooking(r, one(await sql`select * from bookings where id = ${id} and restaurant_id = ${R} and status = 'booked'`))],
      /* a group that needs more than one table: the extra ones can't be booked or used by anyone else for that time */
      hold: () => sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(${R})`; const b = (await tx`select * from bookings where id = ${id} and restaurant_id = ${R} and status in ('booked','seated')`)[0]; if (!b) throw new Bad("This booking is no longer open.", 409);
        const want = [...new Set((Array.isArray(c.body?.tables) ? c.body.tables : []).map(Number))].filter((t) => t !== b.table_id) as number[], all = tablesOf(r.layout).map((t: any) => t.id), free = await spare(r, b, tx);
        for (const t of want) { if (!all.includes(t)) throw new Bad("No such table."); if (!b.extra.includes(t) && !free.includes(t)) throw new Bad(`Table ${tableName(r.layout, t)} has just been taken.`, 409); }
        return tx`update bookings set extra = ${want}::jsonb where id = ${id} returning id`;
      }),
      noshow: () => sql`update bookings set status = 'noshow' where id = ${id} and restaurant_id = ${R} and status = 'booked' returning id`,
      cancel: async () => { const rows = await sql`update bookings set status = 'cancelled' where id = ${id} and restaurant_id = ${R} and status = 'booked' returning *`; if (rows[0]) tell(rows[0]).catch((e) => console.error("tell", e?.message)); return rows; },
      off: async () => { const menu = r.menu.map((k: any) => ({ ...k, items: k.items.map((d: any) => (d.id === c.body?.dish ? { ...d, off: !!c.body?.off } : d)) })); return sql`update restaurants set menu = ${menu} where id = ${R} returning id`; },
    };
    if (!Object.hasOwn(acts, type)) throw new Bad("Unknown action."); one(await acts[type]()); changed(R, type === "off" ? "setup" : "service"); return { ok: true };
  },

  "GET service/*/hold": async (c) => { const r = await asStaff(c), b = (await sql`select * from bookings where id = ${Number(c.url.searchParams.get("id")) || 0} and restaurant_id = ${r.id} and status in ('booked','seated')`)[0]; if (!b) throw new Bad("This booking is no longer open.", 404); return { booking: bookingOut(b), free: await spare(r, b) }; },

  /* a guest's QR code, checked by anyone with the staff link: is it real, is it ours, is it for now? */
  "POST service/*/scan": async (c) => {
    const r = await asStaff(c), { code: k, id, sure } = c.body ?? {}, b = (id ? await sql`select * from bookings where id = ${Number(id) || 0} and restaurant_id = ${r.id}` : await sql`select * from bookings where code = ${String(k ?? "").slice(0, 60)}`)[0]; if (!b) throw new Bad("We have no booking with this code.", 404);
    if (b.restaurant_id !== r.id) throw new Bad("This booking is for a different restaurant.", 409);
    const tz = r.profile.tz, f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: tz }).format(b.starts_at), time = f({ hour: "2-digit", minute: "2-digit" }), day = f({ weekday: "long", day: "numeric", month: "long" }), table = tableName(r.layout, b.table_id), at = ts(b.starts_at), now = Date.now();
    if (b.status === "seated") throw new Bad(`${b.name} is already checked in at table ${table}.`, 409); if (b.status === "cancelled") throw new Bad(`${b.name}’s booking for ${day} was cancelled.`, 409); if (b.status !== "booked") throw new Bad(`This code has already been used, or the booking was closed. It was for ${day} at ${time}.`, 409);
    if (ts(b.ends_at) < now) throw new Bad(`This booking has passed. It was for ${day} at ${time}.`, 409); if (localDate(at, tz) !== localDate(now, tz) && at > now + 36e5) throw new Bad(`This booking is for ${day} at ${time}, not today.`, 409);
    const out = { id: b.id, t: b.table_id, table, name: b.name, party: b.party, note: b.note, time }; if (at > now + 36e5 && !sure) return { ...out, early: true };
    await seatBooking(r, b); changed(r.id); return out;
  },

  /* restaurant admin */
  "GET admin/*": async (c) => { const r = await asAdmin(c); return { ...publicInfo(r), rid: r.id, canRead: canRead(), photos: Object.fromEntries((await sql`select room_id, at from photos where restaurant_id = ${r.id}`).map((p: Row) => [p.room_id, ts(p.at)])), links: await links(r), ...(await service(r)) }; },
  "PUT admin/*": async (c) => {
    const r = await asAdmin(c), b = c.body ?? {}, layout = b.layout ? cleanLayout(b.layout) : r.layout, menu = b.menu ? cleanMenu(b.menu) : r.menu, profile = b.profile ? cleanProfile(b.profile) : r.profile, live = typeof b.live === "boolean" ? b.live : r.live;
    if (b.layout) { const keep = new Set(tablesOf(layout).map((t: any) => t.id)), gone = tablesOf(r.layout).filter((t: any) => !keep.has(t.id)).map((t: any) => t.id);
      if (gone.length) { const used = await sql`select table_id from visits where restaurant_id = ${r.id} and closed_at is null and table_id in ${sql(gone)} union select table_id from bookings where restaurant_id = ${r.id} and status = 'booked' and ends_at > now() and table_id in ${sql(gone)} union select x::int from bookings, jsonb_array_elements_text(extra) x where restaurant_id = ${r.id} and status in ('booked','seated') and ends_at > now() and x::int in ${sql(gone)}`; if (used.length) throw new Bad(`Table ${tableName(r.layout, used[0].table_id)} has guests or a booking, so it can't be removed yet.`, 409); } }
    const n = (await sql`update restaurants set layout = ${layout}, menu = ${menu}, profile = ${profile}, live = ${live} where id = ${r.id} returning *`)[0]; changed(r.id, "setup"); return { ...publicInfo(n), links: await links(n) };
  },
  "POST admin/*/photo": async (c) => {
    const r = await asAdmin(c), b: Uint8Array = c.body, mime = b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 ? "image/png" : ""; if (!mime) throw new Bad("Use a JPEG or PNG photo.");
    await sql`insert into photos (restaurant_id, room_id, mime, bytes) values (${r.id}, ${roomId(c)}, ${mime}, ${Buffer.from(b)}) on conflict (restaurant_id, room_id) do update set mime = excluded.mime, bytes = excluded.bytes, at = now()`; return { ok: true };
  },
  "GET admin/*/photo": async (c) => { const r = await asAdmin(c), p = (await sql`select * from photos where restaurant_id = ${r.id} and room_id = ${roomId(c)}`)[0]; if (!p) throw new Bad("No photo yet.", 404); return new Response(p.bytes, { headers: { "content-type": p.mime, "cache-control": "private, no-cache" } }); },
  "POST admin/*/read": async (c) => { const r = await asAdmin(c); limit("read" + r.id, 15, 864e5); const p = (await sql`select * from photos where restaurant_id = ${r.id} and room_id = ${roomId(c)}`)[0]; if (!p) throw new Bad("Add a photo first."); return readPhoto(p.bytes, p.mime); },
  "GET admin/*/history": async (c) => {
    const r = await asAdmin(c), tz = r.profile.tz;
    const days = await sql`select to_char(o.at at time zone ${tz}, 'YYYY-MM-DD') as day, sum(o.total)::float as sales, count(distinct o.visit_id)::int as tables from orders o where o.restaurant_id = ${r.id} and o.status <> 'no' and o.at > now() - interval '14 days' group by 1 order by 1`;
    const top = await sql`select i->>'name' as name, sum((i->>'n')::int)::int as n from orders o, jsonb_array_elements(o.items) i where o.restaurant_id = ${r.id} and o.status <> 'no' and o.at > now() - interval '14 days' group by 1 order by 2 desc limit 6`;
    const rating = (await sql`select avg(rating)::float as a, count(rating)::int as n from visits where restaurant_id = ${r.id} and opened_at > now() - interval '14 days'`)[0];
    const bookings = await sql`select * from bookings where restaurant_id = ${r.id} and ends_at > now() - interval '3 hours' and status in ('booked','seated') order by starts_at limit 200`;
    return { days, top, rating, bookings: bookings.map(bookingOut), today: localDate(Date.now(), tz) };
  },
  "POST admin/*/reset": async (c) => { const r = await asAdmin(c), n = (await sql`update restaurants set keyver = keyver + 1 where id = ${r.id} returning *`)[0], l = await links(n); changed(r.id, "setup"); return json(l, 200, isOwner(c) ? {} : { "set-cookie": cookie("admin", l.admin, c.url.protocol === "https:") }); },

  /* restaurants asking for a demo */
  "POST lead": async (c) => {
    limit("lead" + c.ip, 6, 36e5); const b = c.body ?? {}, restaurant = cleanText(b.restaurant, 60), name = cleanText(b.name, 60), phone = cleanText(b.phone, 30), email = cleanText(b.email, 90); if (!restaurant || !name) throw new Bad("Add your restaurant's name and your own."); if (phone.replace(/\D/g, "").length < 7 && !/^\S+@\S+\.\S+$/.test(email)) throw new Bad("Add a phone number or an email address so we can reach you.");
    if (!b.website) await sql`insert into leads (restaurant, name, phone, email, city, source) values (${restaurant}, ${name}, ${phone}, ${email}, ${cleanText(b.city, 60)}, ${cleanText(b.source, 30)})`; return { ok: true }; // "website" is a hidden box that only bots fill in
  },
  "GET owner/leads": async (c) => { if (!isOwner(c)) throw new Bad("Open your private owner link first.", 401); return (await sql`select * from leads order by id desc limit 200`).map((l: Row) => ({ ...l, at: ts(l.at) })); },
  "POST owner/leads": async (c) => { if (!isOwner(c)) throw new Bad("Open your private owner link first.", 401); const id = Math.floor(Number(c.body?.id)) || 0; c.body?.remove ? await sql`delete from leads where id = ${id}` : await sql`update leads set done = ${!!c.body?.done} where id = ${id}`; return { ok: true }; },

  /* platform owner */
  "GET owner": async (c) => { if (!isOwner(c)) throw new Bad("Open your private owner link first.", 401);
    const rows = await sql`select r.*, (select count(*)::int from visits v where v.restaurant_id = r.id and closed_at is null) as busy, (select coalesce(sum(total),0)::float from orders o where o.restaurant_id = r.id and status <> 'no' and at > now() - interval '30 days') as sales, (select count(*)::int from bookings b where b.restaurant_id = r.id and status = 'booked' and starts_at > now()) as booked from restaurants r order by demo, id desc`;
    return Promise.all(rows.map(async (r: Row) => ({ slug: r.slug, demo: r.demo, live: r.live, name: r.profile.name, currency: r.profile.currency, tables: tablesOf(r.layout).length, rooms: r.layout.rooms.length, colors: r.layout.rooms[0].colors, busy: r.busy, sales: r.sales, booked: r.booked, admin: await mint("admin", r.id, 0, r.keyver) }))); },
  "POST owner/restaurants": async (c) => {
    if (!isOwner(c)) throw new Bad("Open your private owner link first.", 401); const profile = cleanProfile({ name: c.body?.name, hours: DEFAULT_HOURS });
    const base = profile.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "restaurant"; let slug = base; for (let i = 2; (await sql`select 1 from restaurants where slug = ${slug}`).length; i++) slug = `${base}-${i}`;
    const layout = cleanLayout({ room: { w: 10, d: 10 }, tables: [{ x: -2.6, z: -2 }, { x: 2.6, z: -2 }, { x: -2.6, z: 2.4, seats: 4 }, { x: 2.6, z: 2.4, seats: 4 }] });
    const r = (await sql`insert into restaurants (slug, live, profile, layout, menu) values (${slug}, false, ${profile}, ${layout}, ${cleanMenu(STARTER_MENU)}) returning *`)[0]; return { slug, admin: await mint("admin", r.id, 0, r.keyver) };
  },
  "POST owner/*": async (c) => { if (!isOwner(c)) throw new Bad("Open your private owner link first.", 401); const r = await bySlug(c.p[1]); if (typeof c.body?.live === "boolean") await sql`update restaurants set live = ${c.body.live} where id = ${r.id}`; if (c.body?.remove === r.slug) await sql`delete from restaurants where id = ${r.id}`; return { ok: true }; },
};

for (const k of ["GET table", "POST table/order", "POST table/call", "POST table/rate"]) routes[k.replace("table", "here")] = routes[k];

/* ---- web server ---- */
const PUB = join(import.meta.dir, "../public"), SEC = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
const PAGES = /^\/($|r\/|booking\/|table|here|business|service\/|manage\/|owner|key)/;
async function handle(req: Request, srv: any): Promise<Response | undefined> {
  const url = new URL(req.url); if (req.headers.get("x-forwarded-proto") === "https") url.protocol = "https:";
  if (url.pathname === "/live") {
    const p = await passes(req), slug = url.searchParams.get("r"), rid = p.table && url.searchParams.has("table") ? p.table.rid : p.guest && url.searchParams.has("here") ? p.guest.rid : (await sql`select id from restaurants where slug = ${slug}`)[0]?.id;
    const o = req.headers.get("origin"); if (!rid || (o && new URL(o).host !== url.host)) return new Response("No", { status: 403 });
    return srv.upgrade(req, { data: { rid } }) ? undefined : new Response("Expected a WebSocket", { status: 400 });
  }
  if (url.pathname.startsWith("/api/")) {
    const p = url.pathname.slice(5).split("/").filter(Boolean).map(decodeURIComponent), fn = routes[`${req.method} ${p.join("/")}`] ?? routes[`${req.method} ${p.map((x, i) => (i === 1 ? "*" : x)).join("/")}`];
    if (!fn) return json({ error: "Not found." }, 404);
    if (req.method !== "GET") { const o = req.headers.get("origin"); if (o && new URL(o).host !== url.host) return json({ error: "Not allowed." }, 403); }
    const type = req.headers.get("content-type") ?? ""; let body: any = null;
    if (req.method !== "GET") { if (type.startsWith("application/json")) { try { body = await req.json(); } catch { throw new Bad("That request was not readable."); } } else if (type.startsWith("image/")) body = new Uint8Array(await req.arrayBuffer()); else return json({ error: "Not allowed." }, 415); }
    const out = await fn({ req, url, p, body, ip: (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || srv.requestIP(req)?.address || "", passes: await passes(req) });
    return out instanceof Response ? out : json(out);
  }
  const path = PAGES.test(url.pathname) ? "/index.html" : normalize(url.pathname), f = Bun.file(join(PUB, path));
  if (path.includes("..") || !(await f.exists())) return new Response("Not found", { status: 404, headers: SEC });
  const tag = `"${f.lastModified.toString(36)}-${f.size.toString(36)}"`, h = { ...SEC, etag: tag, "cache-control": path.startsWith("/vendor/") ? "public, max-age=604800" : "no-cache", vary: "accept-encoding" };
  if (req.headers.get("if-none-match") === tag) return new Response(null, { status: 304, headers: h });
  if (/gzip/.test(req.headers.get("accept-encoding") ?? "") && /\.(js|css|html|svg|webmanifest)$/.test(path)) { let z = zipped.get(path + tag); if (!z) zipped.set(path + tag, (z = Bun.gzipSync(new Uint8Array(await f.arrayBuffer())))); return new Response(z, { headers: { ...h, "content-type": f.type, "content-encoding": "gzip" } }); }
  return new Response(f, { headers: h });
}
const zipped = new Map<string, Uint8Array>();

for (let i = 0; ; i++) try { await sql`select 1`; break; } catch (e) { if (i > 20) throw e; await Bun.sleep(1500); } // the database can start after the app
await migrate(); await initAuth(); await initPush(); if (process.env.SEED !== "off") await seed();
for (const r of await sql`select id, menu from restaurants`) if (r.menu.some((c: any) => c.items.some((d: any) => !d.id))) await sql`update restaurants set menu = ${cleanMenu(r.menu)} where id = ${r.id}`; // menus saved before every dish had an id
server = Bun.serve({
  port: Number(process.env.PORT) || 3000, hostname: "0.0.0.0", maxRequestBodySize: 4 * 1024 * 1024,
  async fetch(req, srv) { try { return (await handle(req, srv)) as Response; } catch (e: any) { if (e instanceof Bad) return json({ error: e.message }, e.status); console.error(req.method, new URL(req.url).pathname, e?.message); return json({ error: "Something went wrong. Please try again." }, 500); } },
  websocket: { idleTimeout: 60, open(ws: any) { ws.subscribe("r" + ws.data.rid); }, message(ws, m) { if (m === "ping") ws.send("pong"); }, close() {} },
});
host = process.env.RAILWAY_PUBLIC_DOMAIN ? "https://" + process.env.RAILWAY_PUBLIC_DOMAIN : `http://localhost:${server.port}`;
console.log(`Seatscape is running on port ${server.port}.`);
console.log(`Owner link (keep it private): ${host}/key#${await mint("owner", 0, 0, await ownerVersion())}`);
