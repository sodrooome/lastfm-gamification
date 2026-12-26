// frontend/wrapped/dial.js
// The star dial the journey travels on: a ring with one tick per day of the
// year. Up close only its top edge is visible, as the ground under each stop;
// zoomed out (z = 1) it's the whole year with the constellation on it.
// Plain canvas drawing, no state. Used by wrapped.js and its share image.

const DIAL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DIAL_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// First day of each month as a day of the year, 0 = January 1. 2026 isn't a leap year.
const DIAL_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
const DIAL_YEAR = 365;
const DIAL_TURN = Math.PI * 2;

// The constellation's box on the dial, as shares of its radius.
const DIAL_X = 1.43;
const DIAL_Y = 0.36;

const DIAL_FONT = '"Inter", system-ui, sans-serif';

// g: { w, h, cx, cy, R, rim, a0, day, step, z, highlight, sky }
// `sky` turns the stars on the dial, apart from the ring and its grid.
// `day` sits at angle `a0` (0 = top, clockwise) and days are `step` radians apart.
function drawDial(ctx, g, colors, specks) {
  const { cx, cy, R, rim, z } = g;
  const inner = R - rim;
  const at = (a, r) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const angle = (d) => g.a0 + (d - g.day) * g.step;
  const line = (a, r1, r2) => {
    ctx.moveTo(...at(a, r1));
    ctx.lineTo(...at(a, r2));
  };
  const label = (text, a, r, flip) => {
    ctx.save();
    ctx.translate(...at(a, r));
    ctx.rotate(flip ? a + Math.PI : a);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };

  ctx.save();
  ctx.fillStyle = colors.disc;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, DIAL_TURN);
  ctx.fill();

  if (z > 0.02) {
    ctx.globalAlpha = z;
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const q of [0.86, 0.62, 0.38]) {
      ctx.moveTo(cx + inner * q, cy);
      ctx.arc(cx, cy, inner * q, 0, DIAL_TURN);
    }
    for (let m = 0; m < 12; m++) line(angle(DIAL_STARTS[m]), inner, inner * 0.38);
    ctx.stroke();
    ctx.fillStyle = colors.song;
    ctx.beginPath();
    for (const s of specks) {
      const [x, y] = at(s.a + (g.sky || 0), s.r * (inner - 10));
      const r = Math.max(0.5, (s.size * R) / 376);
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, DIAL_TURN);
    }
    ctx.fill();
  }

  // Only the part of the ring that can be on screen
  const reach = R > g.w ? Math.asin(Math.min(1, (g.w * 0.62) / R)) : Math.PI;
  let from = Math.ceil(g.day + (-reach - g.a0) / g.step);
  let to = Math.floor(g.day + (reach - g.a0) / g.step);
  if (to - from >= DIAL_YEAR) to = from + DIAL_YEAR - 1;
  const spacing = g.step * R;
  // Close up the days are numbered; further out the months are named
  const close = Math.max(0, Math.min(1, (spacing - 26) / 12));

  ctx.globalAlpha = 1;
  ctx.strokeStyle = colors.tick;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = from; d <= to; d++) if (d % 7 === 0) line(angle(d), R, R - rim * 0.28);
  ctx.moveTo(...at(-reach, inner));
  ctx.arc(cx, cy, inner, -reach - Math.PI / 2, reach - Math.PI / 2);
  ctx.stroke();
  // Single days fade out before they'd blur into a solid band
  ctx.globalAlpha = Math.max(0, Math.min(1, spacing - 1.6));
  if (ctx.globalAlpha) {
    ctx.beginPath();
    for (let d = from; d <= to; d++) if (d % 7) line(angle(d), R, R - rim * 0.16);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (close) {
    ctx.globalAlpha = close;
    for (let d = from; d <= to; d++) {
      const day = ((d % DIAL_YEAR) + DIAL_YEAR) % DIAL_YEAR;
      const month = DIAL_STARTS.findIndex((s) => s > day) - 1;
      const picked = d === g.highlight;
      ctx.font = `${picked ? 600 : 500} ${Math.round(rim * 0.3)}px ${DIAL_FONT}`;
      ctx.fillStyle = picked ? colors.line : d < 0 || d >= DIAL_YEAR ? colors.tick : colors.mark;
      label(String(day - DIAL_STARTS[month] + 1), angle(d + 0.5), R - rim * 0.64);
    }
  }
  const firstYear = Math.floor(from / DIAL_YEAR);
  for (let y = firstYear; y <= Math.floor(to / DIAL_YEAR); y++)
    for (let m = 0; m < 12; m++) {
      const start = y * DIAL_YEAR + DIAL_STARTS[m];
      const middle = angle(y * DIAL_YEAR + (DIAL_STARTS[m] + DIAL_STARTS[m + 1]) / 2);
      if (start >= from && start <= to) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.tick;
        ctx.beginPath();
        line(angle(start), R, inner);
        ctx.stroke();
        if (close) {
          // "December 2025 | January 2026" on either side of the boundary
          ctx.globalAlpha = close;
          ctx.save();
          ctx.translate(...at(angle(start), inner - rim * 0.42));
          ctx.rotate(angle(start));
          ctx.font = `500 ${Math.round(rim * 0.32)}px ${DIAL_FONT}`;
          ctx.textAlign = "right";
          ctx.fillStyle = y === 1 && !m ? colors.mark : colors.text;
          ctx.fillText(`${DIAL_MONTHS_LONG[(m + 11) % 12]} ${2026 + (m ? y : y - 1)}`, -14, 0);
          ctx.textAlign = "left";
          ctx.fillStyle = y ? colors.text : colors.mark;
          ctx.fillText(`${DIAL_MONTHS_LONG[m]} ${2026 + y}`, 14, 0);
          ctx.restore();
        }
      }
      if (close < 1 && Math.abs(middle) <= reach) {
        // the years before and after step back; on the full dial they are this one
        ctx.globalAlpha = (1 - close) * (y ? 0.45 + 0.55 * z : 1);
        ctx.fillStyle = colors.mark;
        ctx.font = `500 ${Math.round(Math.max(9, Math.min(14, rim * 0.38)))}px ${DIAL_FONT}`;
        // "J F M" when a month is too narrow for "Jan Feb Mar"
        label(spacing * 30 < 32 ? DIAL_MONTHS[m][0] : DIAL_MONTHS[m], middle, R - rim * 0.62, Math.cos(middle) < -0.01);
      }
    }
  ctx.restore();
}
