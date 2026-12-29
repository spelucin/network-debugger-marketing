// Generates the extension icons (16/32/48/128 PNG + master SVG) from an
// analytic Signed Distance Field (SDF) description using only Node's built-in
// zlib. Zero native dependencies.
//
// Visual concept — "Signal-to-Structure Decoder":
//   Left:  a luminous denim-blue beacon origin node + radiating wavefront arc
//          (an incoming marketing/analytics tracking signal).
//   Right: three crisp structured payload rows hugging the wavefront curvature
//          (the signal decoded into readable key-value parameters).
//
// Optical sizing:
//   - 16px & 32px (toolbar cut): tighter margin, bolder strokes, solid white
//     decoded bars with >=1.5px negative-space gaps for razor-sharp clarity.
//   - 48px, 128px & icon.svg (detail cut): subtle beacon halo + key/value pill
//     splits on top and bottom rows mirroring decoded parameters in the panel.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "public/icons");
mkdirSync(outDir, { recursive: true });

const SS = 8; // 8x8 = 64 supersamples per pixel

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---- Exact Euclidean Signed Distance Primitives (in 128x128 logical space) ----

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdSegment(px, py, x0, y0, x1, y1, r) {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const wx = px - x0;
  const wy = py - y0;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? clamp((wx * vx + wy * vy) / len2, 0, 1) : 0;
  return Math.hypot(wx - vx * t, wy - vy * t) - r;
}

// Symmetric right-facing circular arc centered at (cx, cy) around angle 0,
// spanning [-halfAngle, +halfAngle] with centerline radius R and cap radius r.
function sdRightArc(px, py, cx, cy, R, halfAngle, r) {
  const dx = px - cx;
  const dy = Math.abs(py - cy);
  const cosA = Math.cos(halfAngle);
  const sinA = Math.sin(halfAngle);
  // Check whether point lies within the angular sector [-halfAngle, +halfAngle]
  // Sector boundary normal check: sinA * dx - cosA * dy > 0 means angle < halfAngle
  if (sinA * dx - cosA * dy > 0) {
    return Math.abs(Math.hypot(dx, dy) - R) - r;
  }
  // Otherwise closest point on centerline is the arc endpoint (R*cosA, R*sinA)
  return Math.hypot(dx - R * cosA, dy - R * sinA) - r;
}

// Alpha-over blend in straight-alpha helper, accumulating into premultiplied buffer
function over(dst, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const inv = 1 - sa;
  dst[0] = sr * sa + dst[0] * inv;
  dst[1] = sg * sa + dst[1] * inv;
  dst[2] = sb * sa + dst[2] * inv;
  dst[3] = sa + dst[3] * inv;
}

function getSpec(isToolbar) {
  if (isToolbar) {
    const halfDeg = 50;
    return {
      pad: 2.0,
      cornerRadius: 29.0,
      dot: { cx: 22.5, cy: 64.0, r: 8.2, haloR: 0 },
      arc: {
        cx: 14.5,
        cy: 64.0,
        R: 32.0,
        halfAngle: (halfDeg * Math.PI) / 180,
        halfDeg,
        r: 6.0,
      },
      // y = 32, 64, 96 align to exact integer pixel boundaries at 16px (rows
      // 3..5, 7..9, 11..13) and 32px, giving identical crispness on all 3 bars.
      barRadius: 7.2,
      rows: [
        [{ x0: 63.0, x1: 107.0, y: 32.0, kind: "value" }],
        [{ x0: 70.5, x1: 107.0, y: 64.0, kind: "value" }],
        [{ x0: 63.0, x1: 94.0, y: 96.0, kind: "value" }],
      ],
    };
  }

  const halfDeg = 48;
  return {
    pad: 5.0,
    cornerRadius: 28.0,
    dot: { cx: 24.5, cy: 64.0, r: 7.2, haloR: 14.5 },
    arc: {
      cx: 17.5,
      cy: 64.0,
      R: 28.5,
      halfAngle: (halfDeg * Math.PI) / 180,
      halfDeg,
      r: 5.0,
    },
    barRadius: 5.3,
    rows: [
      // Top row: key pill + value bar
      [
        { x0: 59.5, x1: 69.5, y: 37.0, kind: "key" },
        { x0: 83.5, x1: 105.5, y: 37.0, kind: "value" },
      ],
      // Middle row: primary decoded event bar hugging the arc
      [{ x0: 66.5, x1: 105.5, y: 64.0, kind: "value" }],
      // Bottom row: key pill + shorter value bar (clears badge quadrant)
      [
        { x0: 59.5, x1: 67.0, y: 91.0, kind: "key" },
        { x0: 81.0, x1: 95.5, y: 91.0, kind: "value" },
      ],
    ],
  };
}

function drawIcon(size) {
  const isToolbar = size <= 32;
  const spec = getSpec(isToolbar);
  const S = size * SS;
  const pxScale = S / 128; // subpixels per logical 128-unit
  const out = Buffer.alloc(size * size * 4);

  const hw = 64 - spec.pad;
  const rimWidth = isToolbar ? 128 / size * 0.75 : Math.max(1.25, 128 / size * 0.95);

  const bgTop = [29, 36, 52]; // #1d2434 cool midnight slate
  const bgBot = [13, 16, 23]; // #0d1017 deep obsidian

  const blueTop = [110, 174, 255]; // #6eaeff luminous sky-denim
  const blueBot = [59, 130, 246]; // #3b82f6 vibrant signal blue

  const keyColor = [164, 203, 255]; // #a4cbff cool syntax-key ice blue
  const valColor = [245, 248, 253]; // #f5f8fd crisp decoded-value white

  const segments = spec.rows.flat();
  const sample = [0, 0, 0, 0];

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < SS; sy++) {
        const v = ((py * SS + sy + 0.5) / S) * 128;
        const vt = clamp((v - spec.pad) / (hw * 2), 0, 1);

        for (let sx = 0; sx < SS; sx++) {
          const u = ((px * SS + sx + 0.5) / S) * 128;
          sample[0] = 0;
          sample[1] = 0;
          sample[2] = 0;
          sample[3] = 0;

          // 1) Dark dev-tool squircle background
          const dBox = sdRoundedBox(u, v, 64, 64, hw, hw, spec.cornerRadius);
          const boxCov = clamp(0.5 - dBox * pxScale, 0, 1);
          if (boxCov > 0) {
            let br = lerp(bgTop[0], bgBot[0], vt);
            let bg = lerp(bgTop[1], bgBot[1], vt);
            let bb = lerp(bgTop[2], bgBot[2], vt);

            // Ambient denim-blue radial glow behind beacon/wavefront
            const glowDist = Math.hypot(u - 36, v - 64);
            const glow = Math.pow(1 - smoothstep(0, 66, glowDist), 1.8) * 0.18;
            br = lerp(br, 76, glow);
            bg = lerp(bg, 144, glow);
            bb = lerp(bb, 248, glow);

            over(sample, br, bg, bb, boxCov);

            // Top-lit inner rim highlight for crisp separation on dark Chrome
            const dRim = Math.abs(dBox + rimWidth * 0.5) - rimWidth * 0.5;
            const rimCov = clamp(0.5 - dRim * pxScale, 0, 1) * boxCov;
            if (rimCov > 0) {
              const rimAlpha = lerp(0.18, 0.05, vt) * rimCov;
              over(sample, 255, 255, 255, rimAlpha);
            }
          }

          // 2) Optional beacon halo (detail cut)
          if (spec.dot.haloR > 0) {
            const dHalo = sdCircle(u, v, spec.dot.cx, spec.dot.cy, spec.dot.haloR);
            if (dHalo < 0) {
              const haloT = 1 - smoothstep(spec.dot.r * 0.7, spec.dot.haloR, Math.hypot(u - spec.dot.cx, v - spec.dot.cy));
              over(sample, 88, 158, 255, haloT * 0.16 * boxCov);
            }
          }

          // 3) Beacon origin dot + radiating signal arc (denim-blue gradient)
          const dDot = sdCircle(u, v, spec.dot.cx, spec.dot.cy, spec.dot.r);
          const dArc = sdRightArc(
            u,
            v,
            spec.arc.cx,
            spec.arc.cy,
            spec.arc.R,
            spec.arc.halfAngle,
            spec.arc.r
          );
          const dSignal = Math.min(dDot, dArc);
          const sigCov = clamp(0.5 - dSignal * pxScale, 0, 1);
          if (sigCov > 0) {
            const sigT = clamp((v - 34) / 60, 0, 1);
            over(
              sample,
              lerp(blueTop[0], blueBot[0], sigT),
              lerp(blueTop[1], blueBot[1], sigT),
              lerp(blueTop[2], blueBot[2], sigT),
              sigCov
            );
          }

          // 4) Structured decoded payload rows
          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const dSeg = sdSegment(u, v, seg.x0, seg.y, seg.x1, seg.y, spec.barRadius);
            const segCov = clamp(0.5 - dSeg * pxScale, 0, 1);
            if (segCov > 0) {
              const col = seg.kind === "key" ? keyColor : valColor;
              over(sample, col[0], col[1], col[2], segCov);
            }
          }

          accR += sample[0];
          accG += sample[1];
          accB += sample[2];
          accA += sample[3];
        }
      }

      const n = SS * SS;
      const aAvg = accA / n;
      const o = (py * size + px) * 4;
      if (aAvg > 0) {
        out[o] = Math.round(clamp(accR / accA, 0, 255));
        out[o + 1] = Math.round(clamp(accG / accA, 0, 255));
        out[o + 2] = Math.round(clamp(accB / accA, 0, 255));
      }
      out[o + 3] = Math.round(clamp(aAvg * 255, 0, 255));
    }
  }

  return encodePNG(size, size, out);
}

function buildSVG() {
  const spec = getSpec(false);
  const size = 128 - spec.pad * 2;
  const x0 = spec.arc.cx + spec.arc.R * Math.cos(spec.arc.halfAngle);
  const yTop = spec.arc.cy - spec.arc.R * Math.sin(spec.arc.halfAngle);
  const yBot = spec.arc.cy + spec.arc.R * Math.sin(spec.arc.halfAngle);

  const barRects = spec.rows
    .flat()
    .map((seg) => {
      const rx = spec.barRadius;
      const x = (seg.x0 - rx).toFixed(2);
      const y = (seg.y - rx).toFixed(2);
      const w = (seg.x1 - seg.x0 + rx * 2).toFixed(2);
      const h = (rx * 2).toFixed(2);
      const fill = seg.kind === "key" ? "#a4cbff" : "#f5f8fd";
      return `  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" />`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="bg" x1="64" y1="${spec.pad}" x2="64" y2="${128 - spec.pad}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1d2434" />
      <stop offset="100%" stop-color="#0d1017" />
    </linearGradient>
    <radialGradient id="glow" cx="36" cy="64" r="66" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#4c90f8" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#4c90f8" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="rim" x1="64" y1="${spec.pad}" x2="64" y2="${128 - spec.pad}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.05" />
    </linearGradient>
    <linearGradient id="sig" x1="36" y1="34" x2="36" y2="94" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6eaeff" />
      <stop offset="100%" stop-color="#3b82f6" />
    </linearGradient>
  </defs>
  <rect x="${spec.pad}" y="${spec.pad}" width="${size}" height="${size}" rx="${spec.cornerRadius}" fill="url(#bg)" />
  <rect x="${spec.pad}" y="${spec.pad}" width="${size}" height="${size}" rx="${spec.cornerRadius}" fill="url(#glow)" />
  <rect x="${spec.pad + 0.65}" y="${spec.pad + 0.65}" width="${size - 1.3}" height="${size - 1.3}" rx="${spec.cornerRadius - 0.65}" stroke="url(#rim)" stroke-width="1.3" />
  <circle cx="${spec.dot.cx}" cy="${spec.dot.cy}" r="${spec.dot.haloR}" fill="#589eff" fill-opacity="0.12" />
  <circle cx="${spec.dot.cx}" cy="${spec.dot.cy}" r="${spec.dot.r}" fill="url(#sig)" />
  <path d="M ${x0.toFixed(2)} ${yTop.toFixed(2)} A ${spec.arc.R} ${spec.arc.R} 0 0 1 ${x0.toFixed(2)} ${yBot.toFixed(2)}" stroke="url(#sig)" stroke-width="${spec.arc.r * 2}" stroke-linecap="round" />
${barRects}
</svg>
`;
}

// ---- Minimal PNG encoder ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

writeFileSync(resolve(outDir, "icon.svg"), buildSVG(), "utf8");
console.log("✓ icon.svg");

for (const size of [16, 32, 48, 128]) {
  const png = drawIcon(size);
  writeFileSync(resolve(outDir, `icon-${size}.png`), png);
  console.log(`✓ icon-${size}.png`);
}
