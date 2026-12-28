import { expect, test } from "bun:test";
import { cleanSub, deliver, encrypt, newKeys } from "../server/push";
import { qrPng } from "../server/qr";
const un = (s: string) => Buffer.from(s, "base64url");
const sub = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };

test("messages match the published example in RFC 8291", () => {
  expect(encrypt("When I grow up, I want to be a watermelon", sub, un("DGv6ra1nlYgDCS1FRnbzlw"), un("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).toString("base64url"))
    .toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});
test("requests are signed, and an unsubscribed browser is noticed", async () => {
  const keys = await newKeys(); let seen: any, status = 201;
  const s = Bun.serve({ port: 0, async fetch(r) { seen = { h: r.headers, n: (await r.arrayBuffer()).byteLength }; return new Response("", { status }); } }), to = { ...sub, endpoint: `http://localhost:${s.port}/x` };
  expect(await deliver(to, { a: 1 }, keys, "mailto:a@b.co")).toBe("sent"); expect(seen.h.get("content-encoding")).toBe("aes128gcm"); expect(Number(seen.h.get("ttl"))).toBeGreaterThan(0); expect(seen.n).toBeGreaterThan(86);
  const [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(seen.h.get("authorization"))!, [a, b, sig] = jwt!.split("."); expect(k).toBe(keys.publicKey); expect(JSON.parse(un(b!).toString()).aud).toBe(`http://localhost:${s.port}`);
  const pub = await crypto.subtle.importKey("raw", un(k!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]); expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, un(sig!), Buffer.from(`${a}.${b}`))).toBe(true);
  status = 410; expect(await deliver(to, {}, keys, "mailto:a@b.co")).toBe("gone"); status = 500; expect(await deliver(to, {}, keys, "mailto:a@b.co")).toBe("failed"); s.stop(true);
});
test("only real push services are accepted", () => {
  const s = (endpoint: string) => cleanSub({ endpoint, keys: sub }); expect(s("https://fcm.googleapis.com/fcm/send/abc")).not.toBeNull(); expect(s("https://web.push.apple.com/abc")).not.toBeNull(); expect(s("https://updates.push.services.mozilla.com/wpush/v2/abc")).not.toBeNull();
  for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://fcm.googleapis.com.evil.test/x", "https://evilpush.apple.com.test/x", "https://fcm.googleapis.com:8080/x", "https://a@fcm.googleapis.com/x", "nope"]) expect(s(bad)).toBeNull(); expect(cleanSub({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "AA", auth: "AA" } })).toBeNull();
});
test("the QR code is a PNG", () => { const p = qrPng("https://example.com/booking/abc", true); expect(p.subarray(1, 4).toString()).toBe("PNG"); expect(p.readUInt32BE(16)).toBe(1024); expect(p.readUInt32BE(20)).toBe(512); });
