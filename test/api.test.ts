import { expect, test } from "bun:test";
// Runs against a started server: BASE and OWNER (the key after # in the owner link).
const BASE = process.env.BASE ?? "http://localhost:3111";
const jar: Record<string, string> = {};
const call = async (m: string, p: string, body?: any, who = "") => { const r = await fetch(BASE + "/api/" + p, { method: m, headers: { "x-forwarded-for": `test-${Math.random()}`, ...(body ? { "content-type": "application/json" } : {}), cookie: jar[who] ?? "" }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get("set-cookie"); return { s: r.status, sc, d: await r.json() }; };
const enter = async (who: string, key: string) => { const r = await call("POST", "key", { key }); expect(r.s).toBe(200); jar[who] = r.sc!.split(";")[0]; };
let slug = "", links: any, tid = 0, menu: any;
const day = (() => { const d = new Date(Date.now() + 3 * 864e5); while (d.getUTCDay() === 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();

test("strangers are kept out", async () => {
  expect((await call("GET", "owner")).s).toBe(401); expect((await call("GET", "admin/marula")).s).toBe(401); expect((await call("GET", "service/marula")).s).toBe(401); expect((await call("GET", "table")).s).toBe(401);
  expect((await call("POST", "key", { key: "owner.0.0.1.aaaaaaaaaaaaaaaaaaaaaaaa" })).s).toBe(401);
});
test("owner creates a restaurant, admin sets it up", async () => {
  await enter("owner", process.env.OWNER!); const c = await call("POST", "owner/restaurants", { name: "Test Café" }, "owner"); expect(c.s).toBe(200); slug = c.d.slug;
  expect((await call("GET", "r/" + slug)).s).toBe(404); await enter("admin", c.d.admin);
  const a = await call("GET", "admin/" + slug, undefined, "admin"); links = a.d.links; expect(a.d.layout.rooms[0].tables.length).toBe(4); expect(Array.isArray(a.d.menu)).toBe(true);
  const L = a.d.layout; L.rooms[0].tables[0].seats = 6; L.rooms[0].tables[0].x = 999; const p = await call("PUT", "admin/" + slug, { layout: L, live: true, profile: { ...a.d.profile, hours: Array(7).fill(["10:00", "22:00"]) } }, "admin"); expect(p.d.layout.rooms[0].tables[0].x).toBeLessThan(5); menu = p.d.menu; const ids = menu.flatMap((c: any) => c.items.map((d: any) => d.id)); expect(ids.every((i: any) => typeof i === "string")).toBe(true); expect(new Set(ids).size).toBe(ids.length);
  expect((await call("GET", "admin/marula", undefined, "admin")).s).toBe(401);
});
test("two people can't book the same table at once", async () => {
  const s = await call("GET", `r/${slug}/slots?date=${day}&party=5`); expect(s.d.slots.length).toBeGreaterThan(10);
  const big = (await call("GET", "r/" + slug)).d.layout.rooms[0].tables[0].id, b = { date: day, time: "19:00", party: 5, table: big, name: "A", phone: "0820000000" }, rs = await Promise.all([1, 2, 3].map(() => call("POST", `r/${slug}/book`, b))); expect(rs.map((r) => r.s).sort()).toEqual([200, 409, 409]);
  expect((await call("POST", `r/${slug}/book`, { ...b, time: "20:30" })).s).toBe(409); expect((await call("POST", `r/${slug}/book`, { ...b, time: "21:00" })).s).toBe(200);
  const code = rs.find((r) => r.s === 200)!.d.code; expect((await call("POST", `booking/${code}/cancel`, {})).d.status).toBe("cancelled"); expect((await call("POST", `r/${slug}/book`, b)).s).toBe(200);
});
test("a visit from sitting down to paying", async () => {
  await enter("table", links.tables[1].key); await enter("staff", links.staff); tid = links.tables[1].id;
  const ws = new WebSocket(BASE.replace("http", "ws") + "/live?r=" + slug), pings: string[] = []; ws.onmessage = (e) => pings.push(e.data as string); await new Promise((r) => (ws.onopen = r));
  await call("POST", "table/start", {}, "table"); const item = menu[1].items[0];
  expect((await call("POST", "table/order", { items: { [item.id]: 2 }, note: "Nut allergy", price: 1, cid: "x1" }, "table")).s).toBe(200); await call("POST", "table/order", { items: { [item.id]: 2 }, cid: "x1" }, "table");
  let s = await call("GET", "service/" + slug, undefined, "staff"); expect(s.d.orders.length).toBe(1); expect(s.d.orders[0].total).toBe(item.price * 2); const o = s.d.orders[0], v = s.d.visits[0];
  const act = (type: string, id: number, x = {}) => call("POST", "service/" + slug, { type, id, by: "Thandi", ...x }, "staff");
  expect((await act("served", o.id)).s).toBe(409); for (const t of ["ok", "ready", "served", "checked"]) expect((await act(t, o.id)).s).toBe(200); expect((await act("ok", o.id)).s).toBe(409);
  await call("POST", "table/call", { kind: "card" }, "table"); expect((await call("GET", "r/" + slug)).d.now[tid].s).toBe("busy");
  const L = (await call("GET", "admin/" + slug, undefined, "admin")).d.layout; expect((await call("PUT", "admin/" + slug, { layout: { rooms: [{ ...L.rooms[0], tables: L.rooms[0].tables.filter((t: any) => t.id !== tid) }] } }, "admin")).s).toBe(409);
  expect((await act("paid", v.id, { how: "card" })).s).toBe(200); expect((await call("POST", "table/order", { items: { [item.id]: 1 } }, "table")).s).toBe(409); await call("POST", "table/rate", { n: 5 }, "table"); expect((await act("close", v.id)).s).toBe(200);
  const t = await call("GET", "table", undefined, "table"); expect(t.d.visit).toBeNull(); const h = await call("GET", `admin/${slug}/history`, undefined, "admin"); expect(h.d.days[0].sales).toBe(item.price * 2); expect(h.d.top[0].n).toBe(2);
  await Bun.sleep(50); expect(pings.length).toBeGreaterThan(5); ws.close();
});
test("walk-ins order from their own phone with no booking", async () => {
  const t = links.tables[2], item = menu[1].items[0], sit = (who: string, b: any) => call("POST", `r/${slug}/here`, b, who).then((r) => { if (r.s === 200) jar[who] = r.sc!.split(";")[0]; return r; });
  expect((await call("GET", "here")).s).toBe(401); expect((await sit("anna", { table: t.id })).s).toBe(200);
  expect((await sit("ben", { table: t.id })).s).toBe(409); expect((await sit("ben", { table: t.id, code: "0000" })).s).toBe(409);
  const v = (await call("GET", "here", undefined, "anna")).d.visit; expect(v.via).toBe("web"); expect((await sit("ben", { table: t.id, code: v.code })).s).toBe(200);
  await call("POST", "here/order", { items: { [item.id]: 1 }, cid: "a" }, "anna"); await call("POST", "here/order", { items: { [item.id]: 2 }, cid: "b" }, "ben"); expect((await call("GET", "here", undefined, "anna")).d.orders.length).toBe(2);
  expect(JSON.stringify((await call("GET", "r/" + slug)).d)).not.toContain(v.code);
  await enter("cara", t.seat); expect((await call("GET", "here", undefined, "cara")).d.visit.id).toBe(v.id); // the printed code joins the same table
  expect((await call("GET", "table", undefined, "cara")).s).toBe(401); expect((await call("GET", "service/" + slug, undefined, "cara")).s).toBe(401);
  await call("POST", "service/" + slug, { type: "close", id: v.id }, "staff"); expect((await call("GET", "here", undefined, "anna")).s).toBe(401); expect((await call("POST", "here/order", { items: { [item.id]: 1 } }, "ben")).s).toBe(401);
});
test("a restaurant with several rooms", async () => {
  const L = (await call("GET", "admin/" + slug, undefined, "admin")).d.layout, R = L.rooms[0], put = (rooms: any[]) => call("PUT", "admin/" + slug, { layout: { rooms } }, "admin");
  const p = await put([R, { ...R, id: 2, name: "Terrace", tables: [{ id: 50, name: "T1", x: 0, z: 0, seats: 10, shape: "rect" }, { id: R.tables[0].id, name: "clash", x: 2, z: 2, seats: 2 }] }]); expect(p.s).toBe(200); const ids = p.d.layout.rooms.flatMap((r: any) => r.tables.map((t: any) => t.id)); expect(new Set(ids).size).toBe(ids.length); expect(ids).toContain(50);
  expect(p.d.links.tables.find((t: any) => t.id === 50).name).toBe("T1 (Terrace)"); expect((await call("GET", "r/" + slug)).d.now[50].s).toBe("free");
  const b = await call("POST", `r/${slug}/book`, { date: day, time: "12:00", party: 9, name: "Big", phone: "0820000000" }); expect(b.d.t).toBe(50); expect((await call("GET", "booking/" + b.d.code)).d.restaurant.table).toBe("T1 (Terrace)");
  expect((await put([R])).s).toBe(409); await call("POST", `booking/${b.d.code}/cancel`, {}); expect((await put([R])).s).toBe(200);
});
test("a waiter orders for a table, and paying ends the visit", async () => {
  const t = links.tables[3], item = menu[1].items[0], act = (type: string, id: number, x = {}, who = "staff") => call("POST", "service/" + slug, { type, id, by: "Thandi", ...x }, who), svc = async () => (await call("GET", "service/" + slug, undefined, "staff")).d;
  await call("PUT", "admin/" + slug, { layout: (await call("GET", "admin/marula", undefined, "owner")).d.layout }, "admin"); await enter("dan", (await call("GET", "admin/" + slug, undefined, "admin")).d.links.tables[3].seat);
  const id = t.id; expect((await act("order", id, { items: {}, cid: "w" })).s).toBe(400); expect((await act("order", id, { items: { [item.id]: 1 } }, "dan")).s).toBe(401); expect((await act("order", 998, { items: { [item.id]: 1 } })).s).toBe(400);
  for (let i = 0; i < 2; i++) expect((await act("order", id, { items: { [item.id]: 2 }, note: "No salt", cid: "w1" })).s).toBe(200); // sent twice, made once
  const s = await svc(), v = s.visits.find((v: any) => v.t === id && !v.closed), os = s.orders.filter((o: any) => o.v === v.id); expect(os.length).toBe(1); expect(os[0]).toMatchObject({ s: "cook", okBy: "Thandi", from: "Thandi", total: item.price * 2, note: "No salt" }); expect(v.greeted).toBeGreaterThan(0);
  expect((await call("GET", "here", undefined, "dan")).d.orders.length).toBe(1); // the guests see it on their phone
  await act("paid", v.id, { how: "cash" }); expect((await act("order", id, { items: { [item.id]: 1 }, cid: "w2" })).s).toBe(409); expect((await call("GET", "here", undefined, "dan")).d.visit.paidAt).toBeGreaterThan(0); expect((await call("POST", "here/rate", { n: 4 }, "dan")).s).toBe(200);
  await enter("table", (await call("GET", "admin/" + slug, undefined, "admin")).d.links.tables[3].key); await call("POST", "table/start", {}, "table"); const n = (await call("GET", "table", undefined, "table")).d; expect(n.visit.id).not.toBe(v.id); expect(n.orders.length).toBe(0); // new guests never see the last bill
});
test("a booking has a QR code, and can be sent to a phone", async () => {
  const b = (await call("POST", `r/${slug}/book`, { date: day, time: "14:00", party: 2, name: "Q", phone: "0820000000" })).d, at = "booking/" + b.code; const png = await fetch(`${BASE}/api/${at}/qr.png`); expect(png.headers.get("content-type")).toBe("image/png"); expect((await fetch(`${BASE}/api/booking/nope/qr.png`)).status).toBe(404);
  expect((await fetch(`${BASE}/api/${at}/app.webmanifest`).then((r) => r.json())).start_url).toBe("/booking/" + b.code); expect((await call("GET", "push/key")).d.key.length).toBe(87);
  expect((await call("POST", at + "/notify", { sub: { endpoint: "https://127.0.0.1/x", keys: {} } })).s).toBe(400); expect((await call("GET", at)).d.staff).toBe(false);
  await enter("staff", (await call("GET", "admin/" + slug, undefined, "admin")).d.links.staff); expect((await call("GET", at, undefined, "staff")).d.staff).toBe(true); expect((await call("POST", "service/" + slug, { type: "arrive", id: b.id }, "staff")).s).toBe(200); expect((await call("GET", at)).d.booking.status).toBe("seated");
});
test("a scanned code is checked before anyone is seated", async () => {
  const scan = (b: any, who = "staff", at = slug) => call("POST", `service/${at}/scan`, b, who), book = async (date: string, time: string, party = 2) => (await call("POST", `r/${slug}/book`, { date, time, party, name: "Zola", phone: "0820000000" })).d;
  const b = await book(day, "20:00"); expect((await scan({ code: b.code }, "")).s).toBe(401); expect((await scan({ code: "made-up" })).s).toBe(404); const later = await scan({ code: b.code }); expect(later.s).toBe(409); expect(later.d.error).toContain("not today");
  await enter("other", (await call("GET", "admin/marula", undefined, "owner")).d.links.staff); const wrong = await scan({ code: b.code }, "other", "marula"); expect(wrong.s).toBe(409); expect(wrong.d.error).toContain("different restaurant"); expect(wrong.d.error).not.toContain("Zola");
  await call("POST", `booking/${b.code}/cancel`, {}); expect((await scan({ code: b.code })).d.error).toContain("cancelled");
});
test("a group of any size can book any free table", async () => {
  const id = (await call("GET", "r/" + slug)).d.layout.rooms[0].tables[1].id, make = (party: any) => call("POST", `r/${slug}/book`, { date: day, time: "11:00", party, table: id, name: "Reunion", phone: "0820000000" });
  for (const bad of [0, -2, "x", 1e6]) expect((await make(bad)).s).toBe(400); const b = await make(45); expect(b.s).toBe(200); expect(b.d.t).toBe(id); expect(b.d.party).toBe(45);
});
test("staff can keep extra tables for a big group", async () => {
  const T = (await call("GET", "r/" + slug)).d.layout.rooms[0].tables.map((t: any) => t.id), [a, x, y] = T, time = "17:00", make = (table: number, at = time) => call("POST", `r/${slug}/book`, { date: day, time: at, party: 20, table, name: "Reunion", phone: "0820000000" }), hold = (id: number, tables: any, who = "staff") => call("POST", "service/" + slug, { type: "hold", id, tables }, who);
  const svc = async (id: number) => (await call("GET", `service/${slug}/hold?id=${id}`, undefined, "staff")).d, slots = async () => (await call("GET", `r/${slug}/slots?date=${day}`)).d.slots.find((s: any) => s.time === time).tables, b = (await make(a)).d;
  expect((await hold(b.id, [x], "")).s).toBe(401); expect((await hold(b.id, [987])).s).toBe(400); expect(await slots()).toContain(x);
  expect((await hold(b.id, [x, y, x, a])).s).toBe(200); expect((await svc(b.id)).booking.x).toEqual([x, y]); expect(await slots()).not.toContain(x); expect((await make(x)).s).toBe(409); // blocked for everyone else
  expect((await hold(b.id, [x])).s).toBe(200); const c = await make(y); expect(c.s).toBe(200); expect((await hold(b.id, [x, y])).s).toBe(409); expect((await svc(b.id)).booking.x).toEqual([x]); expect((await hold(c.d.id, [x])).s).toBe(409); // released, then booked by someone else
  const L = (await call("GET", "admin/" + slug, undefined, "admin")).d.layout, keep = structuredClone(L); L.rooms[0].tables = L.rooms[0].tables.filter((t: any) => t.id !== x); expect((await call("PUT", "admin/" + slug, { layout: L }, "admin")).s).toBe(409); expect(keep.rooms[0].tables.length).toBeGreaterThan(L.rooms[0].tables.length);
  const open = (await call("GET", "service/" + slug, undefined, "staff")).d.visits.filter((v: any) => !v.closed); for (const v of open) await call("POST", "service/" + slug, { type: "close", id: v.id }, "staff");
  expect((await call("POST", "service/" + slug, { type: "arrive", id: b.id }, "staff")).s).toBe(200); expect((await call("GET", "r/" + slug)).d.now[x].s).toBe("busy"); const walk = await call("POST", `r/${slug}/here`, { table: x }); expect(walk.s).toBe(409); expect(walk.d.error).toContain("joined to table");
  const v = (await call("GET", "service/" + slug, undefined, "staff")).d.visits.find((v: any) => v.t === a && !v.closed); await call("POST", "service/" + slug, { type: "close", id: v.id }, "staff"); expect((await call("GET", "r/" + slug)).d.now[x].s).toBe("free"); expect(await slots()).toContain(x); // the table is freed with the bill
  const d = (await make(x)).d; await hold(d.id, [a]); await call("POST", `booking/${d.code}/cancel`, {}); expect(await slots()).toContain(a);
});
test("demo requests reach the owner only", async () => { expect((await call("POST", "lead", { restaurant: "X", name: "Y" })).s).toBe(400); expect((await call("POST", "lead", { restaurant: "Café <b>", name: "Y", phone: "0820000000", source: "tiktok" })).s).toBe(200); expect((await call("GET", "owner/leads")).s).toBe(401); const l = (await call("GET", "owner/leads", undefined, "owner")).d; expect(l[0].source).toBe("tiktok"); await call("POST", "owner/leads", { id: l[0].id, remove: true }, "owner"); });
test("resetting links cancels the old ones, and cross-site posts are refused", async () => {
  expect((await call("POST", `admin/${slug}/reset`, {}, "admin")).s).toBe(200); expect((await call("GET", "service/" + slug, undefined, "staff")).s).toBe(401);
  expect((await fetch(BASE + "/api/table/start", { method: "POST", headers: { origin: "https://evil.test", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
  await call("POST", "owner/" + slug, { remove: slug }, "owner"); expect((await call("GET", "r/" + slug)).s).toBe(404);
});
