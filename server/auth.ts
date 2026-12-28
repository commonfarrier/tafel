import { secret, sql } from "./db";

/** Access is by private link, so nobody has a password to remember.
 *  A link carries a signed key: kind.restaurant.table.version.signature.
 *  "seat" is the code printed on a table; scanning it gives a "guest" pass, which carries the visit
 *  in place of a version and stops working the moment staff free the table.
 *  Raising a restaurant's version cancels every link made before it. */
export type Kind = "owner" | "admin" | "staff" | "table" | "seat" | "guest";
export type Pass = { kind: Kind; rid: number; tid: number; vid?: number };
const enc = new TextEncoder();
let key: CryptoKey;

export async function initAuth() {
  key = await crypto.subtle.importKey("raw", enc.encode(await secret("signing")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
export async function mint(kind: Kind, rid: number, tid: number, ver: number) {
  const body = [kind, rid, tid, ver].join(".");
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return body + "." + mac.slice(0, 18).toBase64({ alphabet: "base64url" });
}
export async function ownerVersion() {
  return Number((await sql`select v from meta where k = 'ownerver'`)[0]?.v ?? 1);
}
export async function check(token: string | undefined): Promise<Pass | null> {
  const m = /^(owner|admin|staff|table|seat|guest)\.(\d{1,9})\.(\d{1,4})\.(\d{1,9})\.[\w-]{24}$/.exec(token ?? "");
  if (!m) return null;
  const [, kind, rid, tid, ver] = m, want = await mint(kind as Kind, +rid, +tid, +ver);
  if (!crypto.timingSafeEqual(enc.encode(want), enc.encode(token!))) return null;
  if (kind === "guest") return (await sql`select 1 from visits where id = ${+ver} and restaurant_id = ${+rid} and table_id = ${+tid} and closed_at is null`).length ? { kind, rid: +rid, tid: +tid, vid: +ver } : null;
  const now = kind === "owner" ? await ownerVersion() : (await sql`select keyver from restaurants where id = ${+rid}`)[0]?.keyver;
  return now === +ver ? { kind: kind as Kind, rid: +rid, tid: +tid } : null;
}
export const cookies = (req: Request) => Object.fromEntries((req.headers.get("cookie") ?? "").split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf("="); return [c.slice(0, i), c.slice(i + 1)]; }));

/** Which passes does this browser hold? One cookie per kind, so an admin can also open a table tablet. */
export async function passes(req: Request) {
  const c = cookies(req), out: Partial<Record<Kind, Pass>> = {};
  for (const k of ["owner", "admin", "staff", "table", "guest"] as Kind[]) { const p = await check(c["k_" + k]); if (p?.kind === k) out[k] = p; }
  return out;
}
