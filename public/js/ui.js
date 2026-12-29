/* Shared interface helpers. html`` escapes everything put into it unless it is wrapped in raw(). */
export const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";"), RAW = Symbol();
export const raw = (s) => ({ [RAW]: s });
const val = (v) => (Array.isArray(v) ? v.map(val).join("") : v?.[RAW] !== undefined ? v[RAW] : v === false || v == null ? "" : esc(v));
export const html = (a, ...v) => raw(a.reduce((o, s, i) => o + s + (i < v.length ? val(v[i]) : ""), ""));
export const put = (el, h) => { (typeof el === "string" ? $(el) : el).innerHTML = val(h); };
export const make = (h) => { const t = document.createElement("template"); t.innerHTML = val(h).trim(); return document.importNode(t.content, true).firstElementChild; };
const I = { left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", x: "M6 6l12 12M18 6L6 18", undo: "M9 7L4 12l5 5M4 12h10a5 5 0 010 10h-2", turn: "M20 12a8 8 0 11-3-6.2M20 4v5h-5", copy: "M9 9h10v10H9zM5 15V5h10", plus: "M12 5v14M5 12h14", bin: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16", camera: "M4 8h4l2-3h4l2 3h4v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z", up: "M12 19V5M6 11l6-6 6 6", star: "M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" };
export const icon = (n) => raw(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${I[n]}"/></svg>`);
export async function api(method, path, body) {
  let r; try { r = await fetch("/api/" + path, { method, headers: body instanceof Blob ? { "content-type": body.type } : body ? { "content-type": "application/json" } : method === "GET" ? {} : { "content-type": "application/json" }, body: body instanceof Blob ? body : method === "GET" ? undefined : JSON.stringify(body ?? {}) }); } catch { throw Object.assign(new Error("No connection. Check the Wi-Fi and try again."), { status: 0 }); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong. Please try again."), { status: r.status }); return d;
}
let tt; export function toast(m) { let t = $("#toast"); if (!t) document.body.append((t = make(html`<div id="toast" role="status"></div>`))); t.textContent = m; t.className = "on"; clearTimeout(tt); tt = setTimeout(() => (t.className = ""), 4200); }
/** Run an action from a button: it is disabled meanwhile, and a problem is shown in plain words. */
export async function doing(b, f) { if (b?.disabled) return; if (b) b.disabled = true; try { return await f(); } catch (e) { toast(e.message); return null; } finally { if (b) b.disabled = false; } }
/** Live updates: calls back when something changed, and after every reconnect. */
export function live(query, cb) { let ws, wait = 800, t, ping, queued = {}; const st = { ok: false }, fire = (w) => { clearTimeout(queued[w]); queued[w] = setTimeout(() => cb(w), 60); }; const open = () => { ws = new WebSocket(location.origin.replace("http", "ws") + "/live?" + query); ws.onopen = () => { st.ok = true; wait = 800; clearInterval(ping); ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000); fire("open"); }; ws.onmessage = (e) => e.data !== "pong" && fire(e.data); ws.onclose = () => { st.ok = false; clearInterval(ping); fire("lost"); clearTimeout(t); t = setTimeout(open, (wait = Math.min(10000, wait * 1.6))); }; }; open(); addEventListener("online", () => { if (!st.ok) { clearTimeout(t); open(); } }); return st; }

/* ---- colour: every restaurant's pages are tinted from its own room ---- */
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), hex = (a) => "#" + a.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (h) => { const [r, g, b] = rgb(h).map((v) => ((v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; }, ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
export function theme(c) {
  const bg = mix(c.dado, "#0e070b", .74); let hot = c.accent; for (let i = 0; i < 12 && ratio(hot, bg) < 5; i++) hot = mix(hot, "#ffffff", .12); let ink = mix(c.dado, "#170a10", .62); const page = mix(mix(c.wall, c.accent, .25), "#fff8f1", .74); let mark = c.accent; for (let i = 0; i < 14 && ratio(mark, page) < 4.6; i++) mark = mix(mark, "#1a0a10", .12);
  const s = document.documentElement.style, v = { bg, card: mix(bg, c.dado, .3), lift: mix(bg, c.dado, .62), hot, onhot: ratio(hot, "#1c0c12") > 4.5 ? "#1c0c12" : "#ffffff", text: mix("#ffffff", c.accent, .1), soft: mix(mix("#ffffff", c.accent, .28), bg, .22), page, ink, mark }; for (const k in v) s.setProperty("--" + k, v[k]); $('meta[name="theme-color"]')?.setAttribute("content", bg); return v;
}
export const money = (n, cur = "R") => cur + Number(n).toLocaleString("en-ZA", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const clock = (t, tz) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(t);
export const dayName = (t, tz) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(t);
export const isoDay = (t, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(t);
export const ago = (s) => { s = Math.max(0, Math.round(s)); return s < 3600 ? `${(s / 60) | 0}:${String(s % 60).padStart(2, "0")}` : `${(s / 3600) | 0}h ${((s % 3600) / 60) | 0}m`; };
export function openNow(p, t = Date.now()) { const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: p.tz }).format(t)), hm = clock(t, p.tz), h = p.hours[wd], y = p.hours[(wd + 6) % 7]; if (y && y[1] <= y[0] && hm < y[1]) return `Open until ${y[1]}`; if (h && hm >= h[0] && (hm < h[1] || h[1] <= h[0])) return `Open until ${h[1]}`; if (h && hm < h[0]) return `Opens today at ${h[0]}`; for (let i = 1; i < 8; i++) { const n = p.hours[(wd + i) % 7]; if (n) return `Opens ${i === 1 ? "tomorrow" : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][(wd + i) % 7]} at ${n[0]}`; } return "Closed for now"; }

/* ---- a restaurant can have several rooms; table ids are unique across all of them ---- */
export const tablesOf = (L) => L.rooms.flatMap((r) => r.tables), roomAt = (L, id) => Math.max(0, L.rooms.findIndex((r) => r.tables.some((t) => t.id === id)));
/** "4", or "4 (Terrace)" when there is more than one room. */
export const tableName = (L, id) => { const r = L.rooms[roomAt(L, id)], t = r.tables.find((t) => t.id === id); return !t ? String(id) : L.rooms.length > 1 ? `${t.name} (${r.name})` : t.name; };
/** A row of buttons under the header for moving between rooms. Hidden while there is nothing to choose. */
export function roomStrip(host, onPick) { const el = make(html`<nav class="rooms" aria-label="Rooms"></nav>`); let was = ""; host.append(el); el.onclick = (e) => { const b = e.target.closest("button"); if (b) onPick(b.dataset.v); }; return { el, set(list, at) { const k = JSON.stringify([list, at]); if (k === was) return; was = k; el.hidden = !list.length; put(el, list.map((r) => html`<button data-v="${r.v}" class="${r.cls ?? ""}" aria-pressed="${String(r.v) === String(at)}">${r.text}</button>`)); $("[aria-pressed=true]", el)?.scrollIntoView({ inline: "nearest", block: "nearest" }); } }; }

/** Number pins that follow tables in the 3D room. */
export class Pins {
  constructor(room, host, onTap) { this.room = room; this.el = make(html`<nav class="pins" aria-label="Tables"></nav>`); host.append(this.el); this.m = new Map(); this.el.onclick = (e) => { const b = e.target.closest("button"); if (b) onTap(+b.dataset.id); }; const f = room.onFrame; room.onFrame = (dt) => { f?.(dt); this.move(); }; }
  set(list) { const keep = new Set(list.map((l) => l.id)); for (const [id, b] of this.m) if (!keep.has(id)) { b.remove(); this.m.delete(id); } for (const l of list) { let b = this.m.get(l.id); if (!b) { b = make(html`<button data-id="${l.id}"><span></span></button>`); this.el.append(b); this.m.set(l.id, b); } b.className = l.cls ?? ""; b.setAttribute("aria-label", l.label); b.disabled = !!l.off; if (b.firstChild.textContent !== String(l.text)) b.firstChild.textContent = l.text; } }
  show(v) { this.el.classList.toggle("off", !v); }
  move() { if (this.el.classList.contains("off")) return; for (const [id, b] of this.m) { const e = this.room.tables.get(id); if (!e) { b.style.visibility = "hidden"; continue; } const p = this.room.project(e.t.x, 1.15, e.t.z); b.style.visibility = p.on ? "" : "hidden"; b.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`; } }
}
/** Modal sheet. Resolves when closed. */
/** A booking has been checked in: a full-screen tick with who has arrived. Resolves when it closes. */
export function arrived({ title, lines = [], note = "", buttons = [["Done", ""]], ms = 7000 }) {
  $(".arrived")?.remove(); const el = make(html`<section class="arrived" role="alertdialog" aria-label="${title}"><div class="seal" aria-hidden="true">${Array.from({ length: 16 }, (_, i) => html`<i style="--i:${i}"></i>`)}<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54"/><path d="M36 62l17 17 32-36"/></svg></div><h1>${title}</h1>${lines.map((l) => html`<p>${l}</p>`)}${note ? html`<p class="warn">${note}</p>` : ""}<div class="row">${buttons.map(([t, v], i) => html`<button class="btn ${i === buttons.length - 1 ? "hot" : ""}" data-v="${v}">${t}</button>`)}</div></section>`); document.body.append(el); $(".btn:last-child", el).focus({ preventScroll: true }); try { navigator.vibrate?.([40, 60, 90]); } catch {}
  return new Promise((done) => { const end = (v) => { clearTimeout(t); el.classList.add("off"); setTimeout(() => el.remove(), 400); done(v); }, t = ms ? setTimeout(() => end(""), ms) : 0; el.onclick = (e) => { const b = e.target.closest("button"); if (b) end(b.dataset.v); }; });
}
/** What staff need to know when a group is bigger than its table. */
export const extraSeats = (L, b) => { const n = seatsOf(L, b), k = b.party - n, many = b.x?.length; return k > 0 ? `Add ${k} ${k === 1 ? "seat" : "seats"}: ${many ? "these tables have" : "this table has"} ${n}.` : ""; };
export const seatsOf = (L, b) => tablesOf(L).filter((t) => t.id === b.t || b.x?.includes(t.id)).reduce((a, t) => a + t.seats, 0);
/** "Table 2", or "Tables 2, 3 and 4" once staff have added more to a booking. */
export const tableList = (L, b) => { const ids = [b.t, ...(b.x ?? [])], at = roomAt(L, b.t), same = ids.every((id) => roomAt(L, id) === at), n = ids.map((id) => (same && ids.length > 1 ? tablesOf(L).find((t) => t.id === id)?.name ?? id : tableName(L, id))), last = n.pop(); return n.length ? `Tables ${n.join(", ")} and ${last}${same && L.rooms.length > 1 ? ` (${L.rooms[at].name})` : ""}` : `Table ${last}`; };
export const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
export function sheet(content, { label = "Details", cls = "" } = {}) { const d = make(html`<dialog class="modal ${cls}" aria-label="${label}"><button class="x" data-close aria-label="Close">${icon("x")}</button><div class="in"></div></dialog>`); put($(".in", d), content); document.body.append(d); d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); }); d.addEventListener("close", () => d.remove()); d.showModal(); return d; }
export async function stayAwake() { const f = async () => { try { await navigator.wakeLock?.request("screen"); } catch {} }; f(); document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && f()); }
