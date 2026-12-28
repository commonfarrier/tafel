import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

/** Web Push without a library: messages are encrypted for one browser (RFC 8291) and signed so its push service knows who sent them (RFC 8292). */
export type Sub = { endpoint: string; p256dh: string; auth: string };
export type Keys = { publicKey: string; jwk: JsonWebKey };
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url"), un = (s: string) => Buffer.from(s, "base64url");

export async function newKeys(): Promise<Keys> {
  const k = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { publicKey: b64(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey))), jwk: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
/** Only the real push services: the address comes from the visitor, so it must never point the server anywhere else. */
const SERVICES = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
export function cleanSub(s: any): Sub | null {
  try {
    const u = new URL(String(s?.endpoint)), p = un(String(s?.keys?.p256dh)), a = un(String(s?.keys?.auth));
    return u.protocol === "https:" && !u.port && !u.username && SERVICES.test(u.hostname) && u.href.length < 1000 && p.length === 65 && p[0] === 4 && a.length === 16 ? { endpoint: u.href, p256dh: b64(p), auth: b64(a) } : null;
  } catch { return null; }
}
export function encrypt(text: string, sub: Pick<Sub, "p256dh" | "auth">, salt: Uint8Array = randomBytes(16), priv?: Uint8Array) {
  const e = createECDH("prime256v1"); if (priv) e.setPrivateKey(priv); else e.generateKeys();
  const me = e.getPublicKey(), you = un(sub.p256dh), kdf = (ikm: Uint8Array, s: Uint8Array, info: string | Uint8Array, n: number) => new Uint8Array(hkdfSync("sha256", ikm, s, info, n));
  const ikm = kdf(e.computeSecret(you), un(sub.auth), Buffer.concat([Buffer.from("WebPush: info\0"), you, me]), 32);
  const c = createCipheriv("aes-128-gcm", kdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16), kdf(ikm, salt, "Content-Encoding: nonce\0", 12));
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, 65]), me, c.update(text, "utf8"), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}
/** "sent", "gone" when the browser has unsubscribed, or "failed". */
export async function deliver(sub: Sub, data: unknown, keys: Keys, contact: string, ttl = 86400): Promise<"sent" | "gone" | "failed"> {
  const enc = (o: unknown) => b64(Buffer.from(JSON.stringify(o))), body = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey("jwk", keys.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]), sig = b64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(body))));
  try {
    const r = await fetch(sub.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000), headers: { authorization: `vapid t=${body}.${sig}, k=${keys.publicKey}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(ttl), urgency: "high" }, body: encrypt(JSON.stringify(data), sub) });
    if (r.ok) return "sent"; if (r.status !== 404 && r.status !== 410) console.error("Push refused:", new URL(sub.endpoint).host, r.status, (await r.text()).slice(0, 200)); return r.status === 404 || r.status === 410 ? "gone" : "failed";
  } catch (e: any) { console.error("Push failed:", new URL(sub.endpoint).host, e?.message); return "failed"; }
}
