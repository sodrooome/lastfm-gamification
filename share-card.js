// frontend/share-card.js
// Shared drawing kit for the 1080×1080 PNG share images: the solo roast card
// (app.js) and the joint roast card (compare.js). Colors and fonts mirror the
// night-card tokens in revamp.css — keep them in sync by hand.

const SC = {
  size: 1080,
  night: "#17171a",
  night3: "#26262a",
  rail: "#2e2e33",
  accent: "#e5533d",
  hi: "#f7f3ea",
  quote: "#f3efe6",
  muted: "#a7a196",
  sans: '"Inter", system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
  serif: '"Fraunces", Georgia, serif',
};

// Same flame path as the .brand-mark in the site header (24×24 viewBox).
const SC_MARK = new Path2D(
  "M12 2c1 4 6 6.5 6 12a6 6 0 0 1-12 0c0-3 1.5-5 3-6.5.3 2 1.3 3 2.5 3.5C11 8 11 5 12 2Z",
);

function scLoadImage(src, crossOrigin) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

// Canvas only uses web fonts that are already loaded, and the italic serif
// usually isn't until something on the page asks for it.
function scLoadFonts() {
  return Promise.all(
    [
      `500 40px ${SC.serif}`,
      `italic 400 40px ${SC.serif}`,
      `400 20px ${SC.mono}`,
      `500 20px ${SC.mono}`,
      `400 20px ${SC.sans}`,
      `600 20px ${SC.sans}`,
    ].map((f) => document.fonts.load(f).catch(() => {})),
  );
}

// Background + brand row (flame mark, wordmark, mono eyebrow on the right).
async function scStartCard(eyebrow) {
  await scLoadFonts();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SC.size;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = SC.night;
  ctx.fillRect(0, 0, SC.size, SC.size);

  ctx.save();
  ctx.translate(92, 70);
  ctx.scale(32 / 24, 32 / 24);
  ctx.fillStyle = SC.accent;
  ctx.fill(SC_MARK);
  ctx.restore();

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = SC.hi;
  ctx.font = `600 24px ${SC.sans}`;
  ctx.fillText("tastecheck.me", 132, 88);

  ctx.textAlign = "right";
  ctx.fillStyle = SC.muted;
  ctx.font = `400 16px ${SC.mono}`;
  ctx.letterSpacing = "3px";
  ctx.fillText(eyebrow.toUpperCase(), SC.size - 96, 88);
  ctx.letterSpacing = "0px";

  return { canvas, ctx };
}

// Avatar cropped like `object-fit: cover`, or a serif monogram when the
// Last.fm CDN refuses CORS. Coral ring either way.
async function scAvatar(ctx, user, cx, cy, r) {
  let img = null;
  if (user.profile_image) {
    try {
      img = await scLoadImage(user.profile_image, "anonymous");
    } catch (_) {
      img = null;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) {
    const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = SC.night3;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = SC.hi;
    ctx.font = `500 ${Math.round(r * 0.9)}px ${SC.serif}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((user.username || "?").charAt(0).toUpperCase(), cx, cy);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = SC.accent;
  ctx.stroke();
}

function scName(ctx, text, x, y, maxWidth, size) {
  ctx.fillStyle = SC.hi;
  ctx.font = `500 ${size}px ${SC.serif}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text || "", x, y, maxWidth);
}

// Coral pill with mono uppercase text, like .chip-accent.
function scChip(ctx, text, cx, cy) {
  ctx.font = `500 18px ${SC.mono}`;
  ctx.letterSpacing = "2px";
  const label = text.toUpperCase();
  const w = ctx.measureText(label).width + 44;
  ctx.fillStyle = SC.accent;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - 20, w, 40, 20);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, cx, cy + 1);
  ctx.letterSpacing = "0px";
}

function scWrap(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Coral serif quote mark, then the roast in italic serif, shrunk step by step
// until it fits maxHeight (roast length varies a lot). Returns the y just
// below the last line so the next block can flow from it.
function scQuote(ctx, text, top, maxHeight) {
  const cx = SC.size / 2;
  ctx.fillStyle = SC.accent;
  ctx.font = `500 100px ${SC.serif}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("“", cx, top + 84);

  let size = 44;
  let lines, lineHeight;
  do {
    ctx.font = `italic 400 ${size}px ${SC.serif}`;
    lines = scWrap(ctx, text, 860);
    lineHeight = size * 1.32;
    if (lines.length * lineHeight <= maxHeight || size <= 22) break;
    size -= 2;
  } while (true);

  ctx.fillStyle = SC.quote;
  ctx.textBaseline = "middle";
  let y = top + 72 + lineHeight / 2;
  for (const line of lines) {
    ctx.fillText(line, cx, y);
    y += lineHeight;
  }
  return y - lineHeight / 2;
}

// Three [value, label] columns with rail dividers: mono figures, mono labels.
function scStats(ctx, stats, y, gap) {
  const startX = SC.size / 2 - gap;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  stats.forEach(([value, label], i) => {
    const x = startX + i * gap;
    const maxW = gap - 28;
    ctx.fillStyle = SC.hi;
    ctx.font = `500 28px ${SC.mono}`;
    ctx.fillText(value, x, y, maxW);
    ctx.fillStyle = SC.muted;
    ctx.font = `400 14px ${SC.mono}`;
    ctx.letterSpacing = "2px";
    ctx.fillText(label.toUpperCase(), x, y + 38, maxW);
    ctx.letterSpacing = "0px";
    if (i > 0) {
      ctx.fillStyle = SC.rail;
      ctx.fillRect(x - gap / 2, y - 22, 2, 70);
    }
  });
}

// 12-segment XP bar, like .seg-bar on the profile page.
function scSegBar(ctx, pct, y) {
  const segs = 12;
  const gap = 6;
  const total = 480;
  const w = (total - gap * (segs - 1)) / segs;
  const on = Math.round((Math.max(0, Math.min(100, pct || 0)) / 100) * segs);
  let x = SC.size / 2 - total / 2;
  for (let i = 0; i < segs; i++) {
    ctx.fillStyle = i < on ? SC.accent : SC.rail;
    ctx.beginPath();
    ctx.roundRect(x, y, w, 8, 4);
    ctx.fill();
    x += w + gap;
  }
}

function scFooter(ctx, prefix, y) {
  const brand = "tastecheck.me";
  ctx.font = `400 18px ${SC.sans}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const prefixW = ctx.measureText(prefix).width;
  ctx.font = `600 18px ${SC.sans}`;
  const startX = SC.size / 2 - (prefixW + ctx.measureText(brand).width) / 2;
  ctx.fillStyle = SC.hi;
  ctx.fillText(brand, startX + prefixW, y);
  ctx.font = `400 18px ${SC.sans}`;
  ctx.fillStyle = SC.muted;
  ctx.fillText(prefix, startX, y);
}

// Native share sheet when the browser can share files, else a download.
// Resolves false if the user dismissed the share sheet.
async function scShareCanvas(canvas, filename, title, text) {
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas export failed"))),
      "image/png",
    ),
  );
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text });
    } catch (err) {
      if (err && err.name === "AbortError") return false;
      throw err;
    }
    return true;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}
