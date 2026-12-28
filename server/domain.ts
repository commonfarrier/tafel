/** Pure rules: cleaning input, prices, opening times. No database here. */
export class Bad extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const num = (x: any, lo: number, hi: number, d: number) => { const n = Number(x); return x !== null && x !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (x: any, max: number, d = "") => (typeof x === "string" ? x.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max) : d);
const hex = (x: any, d: string) => (typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : d);
const one = <T extends string>(x: any, list: readonly T[], d: T) => (list.includes(x) ? x : d);
const r2 = (n: number) => Math.round(n * 100) / 100;

export const WALLS = ["windows", "art", "kitchen", "bar", "plain", "door"] as const;
export const FLOORS = ["herringbone", "planks", "tile", "concrete", "carpet"] as const;
export const SHAPES = ["round", "square", "rect", "booth"] as const;

/** One dining room. `seen` holds the table ids already used in the restaurant's other rooms: bookings and orders point at them. */
export function cleanRoom(l: any, seen = new Set<number>(), id = 1) {
  const room = { w: r2(num(l?.room?.w, 5, 30, 11)), d: r2(num(l?.room?.d, 5, 30, 13)), h: r2(num(l?.room?.h, 2.6, 6, 4)) };
  const w = l?.walls ?? {}, c = l?.colors ?? {};
  let next = 1;
  const tables = (Array.isArray(l?.tables) ? l.tables : []).slice(0, 40).map((t: any) => {
    let id = Math.round(num(t?.id, 1, 999, 0)); while (!id || seen.has(id)) id = next++; seen.add(id);
    const m = 0.6;
    return { id, name: str(t?.name, 12) || String(id), x: r2(num(t?.x, -room.w / 2 + m, room.w / 2 - m, 0)), z: r2(num(t?.z, -room.d / 2 + m, room.d / 2 - m, 0)), rot: r2(num(t?.rot, -360, 360, 0)), shape: one(t?.shape, SHAPES, "round"), seats: Math.round(num(t?.seats, 1, 12, 2)) };
  });
  return {
    id, name: str(l?.name, 24) || (id === 1 ? "Main room" : `Room ${id}`), room, tables,
    walls: { left: one(w.left, WALLS, "windows"), right: one(w.right, WALLS, "art"), back: one(w.back, WALLS, "kitchen"), front: one(w.front, WALLS, "door") },
    colors: { wall: hex(c.wall, "#d58a72"), dado: hex(c.dado, "#5a2546"), floor: hex(c.floor, "#8a5535"), chair: hex(c.chair, "#1d7a76"), chair2: hex(c.chair2, "#e0603a"), table: hex(c.table, "#ecd9c9"), accent: hex(c.accent, "#ff8458"), wood: hex(c.wood, "#5a3220") },
    floor: one(l?.floor, FLOORS, "herringbone"), lamps: one(l?.lamps, ["dome", "globe", "none"] as const, "dome"),
    tree: !!l?.tree, plants: Math.round(num(l?.plants, 0, 8, 3)), mood: one(l?.mood, ["day", "sunset", "dusk", "late"] as const, "dusk"),
  };
}
/** A restaurant has one or more rooms. Table ids are unique across all of them. */
export function cleanLayout(l: any) {
  const seen = new Set<number>(), ids = new Set<number>(), list = Array.isArray(l?.rooms) && l.rooms.length ? l.rooms.slice(0, 8) : [l];
  return { rooms: list.map((r: any) => { let id = Math.round(num(r?.id, 1, 99, 1)); while (ids.has(id)) id++; ids.add(id); return cleanRoom(r, seen, id); }) };
}
export const tablesOf = (l: any): any[] => l.rooms.flatMap((r: any) => r.tables);
/** "4", or "4 (Terrace)" when the restaurant has more than one room. */
export const tableName = (l: any, id: number) => { const r = l.rooms.find((r: any) => r.tables.some((t: any) => t.id === id)), t = r?.tables.find((t: any) => t.id === id); return !t ? String(id) : l.rooms.length > 1 ? `${t.name} (${r.name})` : t.name; };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function cleanProfile(p: any) {
  const name = str(p?.name, 40); if (!name) throw new Bad("Give the restaurant a name.");
  let tz = str(p?.tz, 40, "Africa/Johannesburg") || "Africa/Johannesburg";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "Africa/Johannesburg"; }
  const hours = Array.from({ length: 7 }, (_, i) => { const h = p?.hours?.[i]; return Array.isArray(h) && HHMM.test(h[0]) && HHMM.test(h[1]) ? [h[0], h[1]] : null; });
  return { name, line: str(p?.line, 90), about: str(p?.about, 600), address: str(p?.address, 140), phone: str(p?.phone, 30), tz, hours, currency: str(p?.currency, 4, "R") || "R", stay: Math.round(num(p?.stay, 30, 300, 120)), bookings: p?.bookings !== false, walkins: p?.walkins !== false };
}
export const LOOKS = ["loaf", "corn", "soup", "mussels", "steak", "fish", "potjie", "risotto", "malva", "tart", "ice", "white", "red", "spritz", "coffee", "burger", "pizza", "salad", "beer", "plate"] as const;
const GUESS: [RegExp, (typeof LOOKS)[number]][] = [[/burger/i, "burger"], [/pizza|flatbread/i, "pizza"], [/salad|greens|slaw/i, "salad"], [/beer|lager|ale\b|ipa|cider/i, "beer"], [/soup|broth|curry|ramen/i, "soup"], [/mussel|clam|prawn|shrimp|oyster/i, "mussels"], [/potjie|stew|casserole/i, "potjie"], [/risotto|pasta|noodle|rice|pap\b/i, "risotto"], [/steak|sirloin|fillet|rump|ribeye|lamb|pork|beef|ribs/i, "steak"], [/fish|hake|kingklip|salmon|trout|tuna|calamari/i, "fish"], [/bread|loaf|toast|focaccia/i, "loaf"], [/corn|mielie/i, "corn"], [/ice cream|sorbet|gelato|sundae/i, "ice"], [/pudding|sponge|brownie/i, "malva"], [/tart|cake|pie\b|cheesecake/i, "tart"], [/coffee|cappuccino|flat white|latte|espresso|\btea\b/i, "coffee"], [/pinotage|merlot|shiraz|cabernet|red wine|syrah/i, "red"], [/chenin|sauvignon|chardonnay|white wine|prosecco|bubbly|ros[eé]/i, "white"], [/juice|spritz|cocktail|soda|lemonade|water|gin|cola/i, "spritz"]];
export const guessLook = (name: string) => GUESS.find((g) => g[0].test(name))?.[1] ?? "plate";
export function cleanMenu(m: any) {
  const ids = new Set<string>();
  return (Array.isArray(m) ? m : []).slice(0, 12).map((c: any) => ({
    name: str(c?.name, 24) || "Section", kind: one(c?.kind, ["food", "drink", "dessert"] as const, /drink|wine|beer|bar|coffee/i.test(c?.name) ? "drink" : /dessert|sweet/i.test(c?.name) ? "dessert" : "food"),
    items: (Array.isArray(c?.items) ? c.items : []).slice(0, 40).map((d: any) => {
      let id = typeof d?.id === "string" && /^[a-z0-9]{4,12}$/.test(d.id) && !ids.has(d.id) ? d.id : Math.random().toString(36).slice(2, 10).padEnd(6, "0"); ids.add(id);
      const name = str(d?.name, 50) || "Dish";
      return { id, name, text: str(d?.text, 120), price: r2(num(d?.price, 0, 99999, 0)), contains: str(d?.contains, 80), alcohol: !!d?.alcohol, off: !!d?.off, look: one(d?.look, LOOKS, guessLook(name)) };
    }),
  }));
}
/** Prices always come from the saved menu, never from the tablet. */
export function priceOrder(menu: any[], want: any) {
  const all = new Map(menu.flatMap((c) => c.items.map((d: any) => [d.id, { ...d, kind: c.kind }]))), items: any[] = [];
  for (const [id, q] of Object.entries(want ?? {}).slice(0, 60)) {
    const d: any = all.get(id), n = Math.floor(Number(q)); if (!d || !(n > 0)) continue;
    if (d.off) throw new Bad(`${d.name} is not available right now.`);
    items.push({ id, name: d.name, price: d.price, n: Math.min(n, 30), look: d.look, kind: d.kind, alcohol: d.alcohol });
  }
  if (!items.length) throw new Bad("Choose something from the menu first.");
  return { items, total: r2(items.reduce((a, i) => a + i.price * i.n, 0)) };
}
export const cleanText = str;

/* ---- times ---- */
const offset = (t: number, tz: string) => { const p: any = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(t).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000; };
export function toUtc(date: string, minutes: number, tz: string) { const [y, m, d] = date.split("-").map(Number), wall = Date.UTC(y, m - 1, d, 0, minutes); let t = wall - offset(wall, tz); t = wall - offset(t, tz); return new Date(t); }
export const localDate = (t: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(t);
const mins = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3);
export function slotTimes(profile: any, date: string, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw new Bad("Pick a date.");
  const h = profile.hours[new Date(date + "T12:00:00Z").getUTCDay()]; if (!h) return [];
  const a = mins(h[0]); let b = mins(h[1]); if (b <= a) b += 1440;
  const out: { time: string; at: Date }[] = [];
  for (let t = a; t <= b - 60; t += 30) { const at = toUtc(date, t, profile.tz); if (at.getTime() > now + 10 * 60e3) out.push({ time: `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`, at }); }
  return out;
}
export const DEFAULT_HOURS = [["12:00", "21:00"], ["12:00", "22:00"], ["12:00", "22:00"], ["12:00", "22:00"], ["12:00", "22:00"], ["12:00", "23:00"], ["12:00", "23:00"]];
