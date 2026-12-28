import { crc32, deflateSync } from "node:zlib";
import qrcode from "../public/vendor/qrcode.js";

/** A QR code as a PNG. `wide` puts it in a 2:1 frame, the shape Android shows in a notification without cropping. */
export function qrPng(text: string, wide = false) {
  const q = (qrcode as any)(0, "M"); q.addData(text); q.make(); const n = q.getModuleCount(), h = wide ? 512 : 640, w = wide ? 1024 : 640, s = Math.floor(h / (n + 8)), x0 = (w - s * n) >> 1, y0 = (h - s * n) >> 1, px = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) { const o = y * (w + 1), r = Math.floor((y - y0) / s); px[o] = 0; if (r >= 0 && r < n) for (let c = 0; c < n; c++) if (q.isDark(r, c)) px.fill(20, o + 1 + x0 + c * s, o + 1 + x0 + (c + 1) * s); }
  const part = (type: string, d: Uint8Array) => { const b = Buffer.concat([Buffer.from(type), d]), a = Buffer.alloc(4), z = Buffer.alloc(4); a.writeUInt32BE(d.length); z.writeUInt32BE(crc32(b)); return Buffer.concat([a, b, z]); }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(px)), part("IEND", Buffer.alloc(0))]);
}
