import { $, api, html, make, put } from "./ui.js";
import { Room } from "./room.js";
const P = location.pathname.split("/").filter(Boolean), Q = new URLSearchParams(location.search);
export const stage = (o = {}) => { try { return (window.room = new Room($("#stage"), { ...o, manual: Q.has("manual") })); } catch (e) { console.error(e); throw new Error("This browser has 3D graphics turned off, so the room can’t be drawn."); } };
export const ready = () => { $("#load").classList.add("off"); window.ok = 1; };
/** Sunset, dusk, late. */
export const moods = (room, host, start) => { const el = make(html`<div class="seg" role="group" aria-label="Room lighting">${[["day", "Day"], ["sunset", "Sunset"], ["dusk", "Dusk"], ["late", "Late"]].map(([k, n]) => html`<button data-m="${k}" aria-pressed="${k === start}">${n}</button>`)}</div>`); el.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; room.setMood(b.dataset.m); for (const x of el.children) x.setAttribute("aria-pressed", x === b); }; el.pick = (k) => { for (const x of el.children) x.setAttribute("aria-pressed", x.dataset.m === k); }; host.append(el); return el; };
/** Keep the room centred in the space the panels leave free. */
export const fit = (room, el, dur) => requestAnimationFrame(() => { const on = el && !el.classList.contains("off") && !el.hidden, r = on && el.getBoundingClientRect(); room.setInsets(!on ? { t: 50 } : room.W >= 900 ? { r: room.W - r.left } : { b: room.HH - r.top, t: 50 }, dur); });
const fail = (e) => { const l = $("#load"); l.classList.remove("off"); put(l, html`<p>${e.message}</p><a href="/">See all restaurants</a>`); window.ok = 1; };
(async () => {
  try {
    if (document.fonts) await Promise.race([Promise.all([document.fonts.load('40px "Yeseva One"'), document.fonts.load("600 16px Figtree")]), new Promise((r) => setTimeout(r, 1800))]).catch(() => {});
    if (P[0] === "key") { const key = location.hash.slice(1); history.replaceState(null, "", "/key"); const d = await api("POST", "key", { key }); location.replace(d.go); return; }
    const page = { undefined: ["site", "home"], r: ["site", "restaurant"], booking: ["site", "booking"], business: ["site", "business"], table: ["table", "table"], here: ["table", "here"], service: ["service", "service"], manage: ["manage", "manage"], owner: ["owner", "owner"] }[P[0]]; if (!page) throw new Error("This page isn’t here.");
    const mod = await import(`./${page[0]}.js`); await mod[page[1]](P[1]);
  } catch (e) { console.error(e); fail(e); }
})();
