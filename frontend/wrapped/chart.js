// frontend/wrapped/chart.js
// The star chart on the front page: a year from January to December, with the
// typed username drawn as a constellation. Decorative, no listening data.
// Exposes renderChart(word).

const renderChart = (() => {
  const WIDE = { W: 1440, H: 470, cx: 720, cy: 860, R: 840, span: 56, rim: 46, lab: 25, floor: 405, step: 88, maxW: 940, n: 330, k: 1, drop: 34, seed: 11, month: 14, letter: 24 };
  const PHONE = { W: 390, H: 350, cx: 195, cy: 330, R: 320, span: 35, rim: 32, lab: 19, floor: 300, step: 32, maxW: 300, n: 120, k: 0.72, drop: 24, seed: 5, month: 12, letter: 18 };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  const f = (v) => Math.round(v * 10) / 10;
  const dot = (x, y, r) =>
    `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  const star = (x, y, r) => {
    let d = "";
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const q = i % 2 ? r * 0.42 : r;
      d += (i ? "L" : "M") + f(x + q * Math.cos(a)) + " " + f(y + q * Math.sin(a));
    }
    return d + "Z";
  };
  const polar = (g, deg, r) => [
    g.cx + r * Math.sin((deg * Math.PI) / 180),
    g.cy - r * Math.cos((deg * Math.PI) / 180),
  ];
  const line = ([ax, ay], [bx, by]) => `M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}`;

  function node(tag, attrs, text) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text) n.textContent = text; // the username is user input
    return n;
  }

  // Everything that doesn't depend on the username: dial, grid, background sky.
  function build(svg, g) {
    const inner = g.R - g.rim;
    const at = (d) => -g.span + (d / 365) * 2 * g.span;
    const arc = (r, s) => {
      const [a, b] = polar(g, -s, r);
      const [c, d] = polar(g, s, r);
      return `M${f(a)} ${f(b)}A${r} ${r} 0 0 1 ${f(c)} ${f(d)}`;
    };
    let ticks = "";
    let grid = "";
    let day = 0;
    const months = MONTHS.map((name, m) => {
      ticks += line(polar(g, at(day), g.R), polar(g, at(day), inner));
      grid += line(polar(g, at(day), inner), polar(g, at(day), inner * 0.58));
      if (g === WIDE)
        for (let d = 1; d < DAYS[m]; d++)
          ticks += line(
            polar(g, at(day + d), inner),
            polar(g, at(day + d), inner + (d % 7 ? 5 : 9)),
          );
      const mid = at(day + DAYS[m] / 2);
      const [x, y] = polar(g, mid, g.R - g.lab).map(f);
      day += DAYS[m];
      return node(
        "text",
        { x, y, transform: `rotate(${f(mid)} ${x} ${y})`, "font-size": g.month, class: "ch-month" },
        name,
      );
    });
    ticks += line(polar(g, g.span, g.R), polar(g, g.span, inner)) + arc(inner, 80);
    for (const q of [0.86, 0.72, 0.58]) grid += arc(Math.round(inner * q), 80);

    let s = g.seed;
    const random = () => {
      s = (s * 16807 + 11) % 2147483647;
      return s / 2147483647;
    };
    for (let i = 0; i < 8; i++) random();
    const sky = [];
    for (let tries = 0; sky.length < g.n && tries < 6000; tries++) {
      const x = random() * g.W;
      const y = random() * g.H;
      const i = sky.length;
      const kind = i < g.n * 0.05 ? "artists" : i < g.n * 0.15 ? "albums" : "songs";
      const r =
        g.k *
        (kind === "artists"
          ? 7 + random() * 8
          : kind === "albums"
            ? 4 + random() * 6
            : 0.9 + Math.pow(random(), 3) * 2.6);
      if (Math.hypot(x - g.cx, y - g.cy) > inner - r - 8) continue;
      if (y > g.H - r - 10 || x < r + 4 || x > g.W - r - 4) continue;
      const gap = kind === "songs" ? 5 : 26 * g.k;
      if (sky.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + gap)) continue;
      sky.push({ x, y, r, kind });
    }

    const parts = {};
    for (const name of ["songs", "albums", "artists", "line", "nodes"])
      parts[name] = node("path", { class: `ch-${name}` });
    parts.letters = node("g", { class: "ch-letters", "font-size": g.letter });
    // Two layers that rock around the center of the disc in opposite directions
    // (wrapped.css). The username shares a layer with the stars, so the gaps
    // cleared for its letters stay in place.
    const origin = `transform-origin: ${g.cx}px ${g.cy}px`;
    const dial = node("g", { class: "ch-dial", style: origin });
    dial.append(
      node("path", { d: grid, class: "ch-grid" }),
      node("path", { d: ticks, class: "ch-ticks" }),
      ...months,
      node("path", { d: arc(g.R - 4, g.span), pathLength: 1, class: "ch-sweep" }),
    );
    const stars = node("g", { class: "ch-sky", style: origin });
    stars.append(
      parts.songs,
      parts.albums,
      parts.artists,
      parts.line,
      parts.nodes,
      parts.letters,
    );
    svg.append(
      node("circle", { cx: g.cx, cy: g.cy, r: g.R, class: "ch-disc" }),
      dial,
      stars,
      node("path", { d: `M0 ${g.H - 0.5}H${g.W}`, class: "ch-ticks" }),
    );
    return { svg, g, inner, sky, parts };
  }

  function draw({ svg, g, inner, sky, parts }, word) {
    const letters = [...word];
    const n = letters.length;
    const gap = n > 1 ? Math.min(g.step, g.maxW / (n - 1)) : 0;
    const points = letters.map((c, i) => {
      const x = g.cx + (i - (n - 1) / 2) * gap;
      const top = g.cy - Math.sqrt(inner * inner - (x - g.cx) ** 2) + 48 * g.k;
      const h = ((c.toLowerCase().charCodeAt(0) * 7 + i * 5) % 17) / 16;
      return { c, x, y: top + (g.floor - top) * h };
    });
    // letters sit above a peak and below everything else, clear of the line
    points.forEach((q, i) => {
      q.up = n > 1 && [points[i - 1], points[i + 1]].every((o) => !o || o.y > q.y);
      q.ly = q.up ? q.y - 17 * g.k : q.y + g.drop;
    });
    const marks = { songs: "", albums: "", artists: "" };
    for (const o of sky) {
      const covered = points.some(
        (q) =>
          Math.abs(q.x - o.x) < o.r + 17 * g.k &&
          o.y > q.y - o.r - (q.up ? 40 : 15) * g.k &&
          o.y < q.y + o.r + (q.up ? 15 * g.k : g.drop + 6),
      );
      if (covered) continue;
      marks[o.kind] +=
        o.kind === "artists"
          ? star(o.x, o.y, o.r)
          : dot(o.x, o.y, o.r) + (o.kind === "albums" ? dot(o.x, o.y, 1) : "");
    }
    for (const kind in marks) parts[kind].setAttribute("d", marks[kind]);
    parts.line.setAttribute(
      "d",
      points.map((q, i) => (i ? "L" : "M") + f(q.x) + " " + f(q.y)).join(""),
    );
    parts.nodes.setAttribute("d", points.map((q) => star(q.x, q.y, 11 * g.k)).join(""));
    parts.letters.replaceChildren(
      ...points.map((q) => node("text", { x: f(q.x), y: f(q.ly) }, q.c)),
    );
    svg.setAttribute(
      "aria-label",
      `A star chart of the year, January to December, with ${word} drawn as a constellation`,
    );
  }

  const charts = [
    build(document.getElementById("chartWide"), WIDE),
    build(document.getElementById("chartPhone"), PHONE),
  ];
  return (name) => {
    const word = [...name.trim()].slice(0, 15).join("") || "tastecheck";
    for (const chart of charts) draw(chart, word);
  };
})();
