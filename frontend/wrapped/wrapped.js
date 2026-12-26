// frontend/wrapped/wrapped.js
// 2026 Wrapped: a year told as a flight over a star dial (dial.js). The dial is
// the ground under every stop and turns through the year as you travel; the
// finale zooms out to show all of it, with the stops as a constellation.
// Uses API_BASE (config.js), track() (tracking.js) and the sc* canvas helpers
// (share-card.js).

const $ = (id) => document.getElementById(id);
const stage = $("stage");
const sky = $("sky");
const skyCtx = sky.getContext("2d");
const ground = $("ground"); // the dial, in front of the text so it can scroll under
const groundCtx = ground.getContext("2d");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let journey = null;
let chapters = []; // one <section> per chapter
let index = 0;
let stars = []; // [{ x: 0..1, y: -1..1 }], one per chapter
let dust = [];
let specks = []; // the small stars on the full dial
// Everything that moves during the flight (dial, flame, text, final zoom-out) is
// computed from `camera`, so it can't drift apart. 2.5 = halfway from stop 2 to 3.
let camera = 0;
let velocity = 0; // stops per ms, kept when a new move interrupts the last one
let stiffness = 0; // spring frequency, per ms
let zoom = 0; // 0 = on the ground, 1 = the whole dial in view
// Zooming from the constellation into one of its stops: { to, t: 0..1, then }.
// It has its own timeline, because flying there would rush past every stop.
let dive = null;
const DIVE_MS = 1050;
let travel = 0; // how far the background has scrolled, in stops
let lastCamera = 0;
let hovered = -1; // the stop under the pointer, in the finale
let view = { w: 0, h: 0, slide: 0 };
let drag = null; // the finger, while it's down
let arriving = false; // the current stop hasn't been focused / counted up yet
let firstDay = 0; // day of the year of the first scrobble, 0 = January 1
let frame = 0;
let colors = {};
let dawn = 0; // 0 = night, 1 = the sun is up

// ─── Helpers ───────────────────────────────────────────────────

// All text goes through textContent: artist and track names are user content.
function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function icon(name) {
  const node = el("i", `fa-solid fa-${name}`);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function svgEl(tag, attrs, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  if (text) node.textContent = text;
  return node;
}

const fmt = (n) => n.toLocaleString("en-US");
// Names can bring their own full stop ("Occasionally.").
const stop = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);
const count = (n, word) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;

// Same username, same sky.
function seededRandom(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Chapter building blocks ───────────────────────────────────

function heading(text, em, size = "h2") {
  const h = el("h2", size, text);
  if (em) h.append(el("em", "", em));
  h.tabIndex = -1;
  return h;
}

function head(eyebrow, title, body, figure) {
  return el(
    "div",
    "wr-head",
    el("span", "eyebrow", eyebrow),
    figure || null,
    title,
    body ? el("p", "body", body) : null,
  );
}

function figure(value) {
  const node = el("span", "wr-figure", "0"); // counted up on arrival
  node.dataset.value = value;
  return node;
}

function countUp(node) {
  const end = Number(node.dataset.value);
  node.dataset.counted = "true";
  if (reducedMotion.matches) {
    node.textContent = fmt(end);
    return;
  }
  const start = performance.now();
  requestAnimationFrame(function step(now) {
    const t = clamp((now - start) / 1100, 0, 1);
    node.textContent = fmt(Math.round(end * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(step);
  });
}

function cover(url) {
  const box = el("span", "wr-cover");
  const fallback = () => {
    box.replaceChildren(icon("compact-disc"));
  };
  if (!url) {
    fallback();
    return box;
  }
  const img = el("img");
  img.alt = "";
  img.onerror = fallback;
  img.src = url;
  box.append(img);
  return box;
}

function itemText(name, sub) {
  return el("div", "wr-item", el("b", "", name), sub ? el("span", "", sub) : null);
}

// Number one wears the profile page's Pro badge: a gold ring with a pill on it.
const topBadge = () => el("span", "pro-badge wr-no1", icon("star"), "No. 1");

function rankedList(items, mark) {
  const top = items[0].plays || 1;
  const list = el("ol", "night-inset wr-list");
  items.forEach((item, i) => {
    const share = item.plays / top;
    list.append(
      el(
        "li",
        "",
        i ? el("span", "wr-rank", String(i + 1)) : topBadge(),
        mark === "sky" ? moon(share) : null,
        mark === "sky" ? sun(share) : null,
        itemText(item.name, item.artist),
        el("span", "wr-plays", count(item.plays, "play")),
        mark === "trail" ? trail(share) : null,
      ),
    );
  });
  return list;
}

// Artists get a moon as full as their plays, compared with number one. In Sunrise
// it's a sun that has risen as far instead; wrapped.css shows one of the two.
function moon(share) {
  const r = 13;
  const bulge = r * Math.abs(1 - 2 * share);
  const svg = svgEl("svg", { viewBox: "-14 -14 28 28", class: "wr-moon", "aria-hidden": "true" });
  svg.append(
    svgEl("circle", { r }),
    svgEl("path", { d: `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${bulge} ${r} 0 0 ${share > 0.5 ? 1 : 0} 0 ${-r}Z` }),
  );
  return svg;
}

function sun(share) {
  const box = el("span", "wr-sun", icon("sun"));
  box.style.setProperty("--set", (1 - share).toFixed(3)); // 0 = fully up
  return box;
}

// A comet that got as far as the plays, compared with number one.
function trail(share) {
  const line = el("i");
  line.style.width = `${share * 100}%`;
  return el("span", "wr-trail", line);
}

// Last year and this one as worlds, their areas in proportion to the scrobbles:
// the bigger year is a ringed planet, the smaller one its moon.
function yearWorlds(d, last) {
  const years = [
    { year: d.year, plays: d.scrobbles.total, look: "world is-now" },
    { year: last.year, plays: last.scrobbles, look: "world is-last" },
  ].sort((a, b) => b.plays - a.plays);
  const [big, small] = years;
  const svg = svgEl("svg", {
    viewBox: "0 0 640 440",
    class: "wr-worlds",
    role: "img",
    "aria-label": years.map((y) => `${y.year}: ${count(y.plays, "scrobble")}`).join(", "),
  });
  const label = (y, x, top, size, className) => [
    svgEl("text", { x, y: top, "font-size": Math.max(14, size * 0.42), class: `${className} is-year` }, String(y.year)),
    svgEl("text", { x, y: top + size * 0.95, "font-size": size, class: className }, fmt(y.plays)),
  ];

  const R = 125;
  const planet = svgEl("g", { class: big.look, transform: "translate(235 200)" });
  // Half an ellipse each: the far side goes behind the planet, the near side in front
  const rings = (sweep) => {
    const g = svgEl("g", { class: "rings", transform: "rotate(-14)" });
    for (const [q, width] of [
      [1.36, 7],
      [1.56, 14],
      [1.79, 5],
    ])
      g.append(
        svgEl("path", {
          d: `M${-R * q} 0A${R * q} ${R * q * 0.29} 0 0 ${sweep} ${R * q} 0`,
          "stroke-width": width,
        }),
      );
    return g;
  };
  const bands = svgEl("g", { class: "bands", transform: "rotate(-14)" });
  for (const y of [-0.72, -0.5, 0.62, 0.8]) {
    const half = R * Math.sqrt(1 - y * y);
    bands.append(svgEl("path", { d: `M${-half} ${R * y}Q0 ${R * (y + 0.12)} ${half} ${R * y}` }));
  }
  planet.append(
    rings(1),
    svgEl("circle", { r: R }),
    bands,
    rings(0),
    ...label(big, 0, -R * 0.36, 42, "on-world"),
  );

  const r = clamp(R * Math.sqrt(small.plays / big.plays), 20, 105);
  const inside = r >= 58; // else the number goes above the moon
  const moon = svgEl("g", {
    class: small.look,
    transform: `translate(${628 - Math.max(r, 60)} ${428 - r})`,
  });
  moon.append(svgEl("circle", { r }));
  for (const [x, y, q] of [
    [-0.5, -0.58, 0.13],
    [0.42, 0.62, 0.17],
    [-0.4, 0.66, 0.1],
    [0.64, -0.46, 0.09],
  ])
    moon.append(svgEl("circle", { cx: x * r, cy: y * r, r: q * r, class: "crater" }));
  moon.append(
    ...(inside
      ? label(small, 0, -r * 0.14, clamp(r * 0.38, 24, 38), "on-world")
      : label(small, 0, -r - 48, 34, "on-sky")),
  );
  svg.append(planet, moon);
  return svg;
}

// Who was on top, then and now.
function yearTable(d, last) {
  const cell = (tag, className, attrs, ...children) => {
    const node = el(tag, className, ...children);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const year = (value, className) =>
    cell("th", "", { scope: "col" }, el("i", `wr-dot ${className}`), String(value));
  const body = el("tbody");
  const first = (chart) => (chart && chart.items.length ? chart.items[0].name : "");
  for (const [label, before, after] of [
    ["Artist", last.top_artist, first(d.artists)],
    ["Album", last.top_album, first(d.albums)],
    ["Track", last.top_track, first(d.tracks)],
  ]) {
    if (!before || !after) continue;
    const same = before.toLowerCase() === after.toLowerCase();
    body.append(
      el(
        "tr",
        "",
        cell("th", "", { scope: "row" }, label),
        same
          ? cell("td", "", { colspan: 2 }, el("b", "", after), " both years")
          : el("td", "", before),
        same ? null : el("td", "", el("b", "", after)),
      ),
    );
  }
  const table = el(
    "table",
    "wr-then",
    el(
      "thead",
      "",
      el("tr", "", cell("th", "", { scope: "col" }, "Top"), year(last.year, "is-last"), year(d.year, "is-now")),
    ),
    body,
  );
  return el(
    "div",
    "wr-years",
    body.children.length ? table : null,
    last.checked && last.checked_before
      ? el(
          "p",
          "wr-note",
          `${last.kept} of your top ${last.checked} artists were in last year’s top ${last.checked_before} too.`,
        )
      : null,
  );
}

// Countries as stars placed by latitude and longitude.
function starMap(countries) {
  const svg = svgEl("svg", {
    viewBox: "0 0 360 150",
    class: "wr-map",
    role: "img",
    "aria-label": `Map of ${countries.map((c) => c.name).join(", ")}`,
  });
  for (let x = 30; x < 360; x += 30)
    svg.append(svgEl("line", { x1: x, x2: x, y1: 0, y2: 150, class: "grid" }));
  for (let y = 15; y < 150; y += 30)
    svg.append(svgEl("line", { x1: 0, x2: 360, y1: y, y2: y, class: "grid" }));
  const at = (c) => [c.lon + 180, 85 - c.lat];
  svg.append(
    svgEl("polyline", { points: countries.map((c) => at(c).join()).join(" ") }),
  );
  countries.forEach((c, i) => {
    const [x, y] = at(c);
    const r = Math.min(5, 1.8 + c.artists.length * 0.5);
    svg.append(svgEl("circle", { cx: x, cy: y, r, class: i ? "" : "is-top" }));
    if (i < 3) svg.append(svgEl("text", { x: x + r + 2, y: y - r }, c.code));
  });
  return svg;
}

// ─── Chapters ──────────────────────────────────────────────────

// Every stop is a scrolling section with its text (`wr-body`) and, for some, a
// scene standing on the dial (`wr-scene`, drawn by sizeScenes). A stop without
// data is skipped, so a private or slow Last.fm endpoint shortens the journey
// instead of breaking it.
function buildChapters(d) {
  const list = [];
  const add = (body, layout, children, scene) => {
    const node = el(
      "section",
      `wr-chapter is-${layout}`,
      scene ? svgEl("svg", { class: "wr-scene", ...scene.attrs }) : null,
      el("div", "wr-body", ...children),
    );
    node.dataset.body = body;
    node.drawScene = scene && scene.draw;
    list.push(node);
  };
  const picture = (label) => ({ role: "img", "aria-label": label });

  if (d.first_track) {
    const t = d.first_track;
    const day = new Date(t.played_at * 1000).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      timeZone: "UTC", // the year is counted in UTC too
    });
    add(
      "star",
      "departure",
      [
        head(
          "Departure",
          heading("It started with ", "one song.", "display"),
          `${d.username}, this was your first scrobble of ${d.year}.`,
        ),
        el(
          "div",
          "wr-first",
          el("b", "", t.name),
          el("span", "body", t.artist),
          el("span", "mono-label", day),
        ),
      ],
      {
        attrs: { "aria-hidden": "true" },
        draw: (svg, g, copyEnds) => drawRecord(svg, g, copyEnds, t.image),
      },
    );
  }

  if (d.scrobbles && d.scrobbles.total) {
    const { total, quarters } = d.scrobbles;
    const peak = quarters.reduce((a, b) => (b.plays > a.plays ? b : a));
    add(
      "orbit",
      "center",
      [
        head(
          "Distance traveled",
          heading(total === 1 ? "scrobble this year" : "scrobbles this year"),
          `You burned brightest from ${peak.label.replace(" to ", " through ")}.`,
          figure(total),
        ),
      ],
      {
        attrs: picture(quarters.map((q) => `${q.label}: ${fmt(q.plays)}`).join(", ")),
        draw: (svg, g, copyEnds) => drawQuarters(svg, g, copyEnds, quarters, peak),
      },
    );
  }

  const top = d.artists.items[0];
  add("moon", "split", [
    head(
      "Artists",
      heading(d.artists.total === 1 ? "artist kept you company" : "artists kept you company"),
      stop(`None shone brighter than ${top.name}`),
      figure(d.artists.total),
    ),
    rankedList(d.artists.items, "sky"),
  ]);

  if (d.albums && d.albums.items.length) {
    const grid = el("ol", "wr-albums");
    grid.dataset.count = d.albums.items.length;
    d.albums.items.forEach((a, i) => {
      grid.append(
        el(
          "li",
          "",
          i ? cover(a.image) : el("div", "wr-top-cover", cover(a.image), topBadge()),
          el(
            "div",
            "wr-item",
            el("b", "", a.name),
            el("span", "", a.artist),
            el("span", "", count(a.plays, "play")),
          ),
        ),
      );
    });
    add("planet", "split", [
      head(
        "Albums",
        heading(d.albums.total === 1 ? "album in your orbit" : "albums in your orbit"),
        stop(`You kept returning to ${d.albums.items[0].name}`),
        figure(d.albums.total),
      ),
      grid,
    ]);
  }

  if (d.tracks && d.tracks.items.length) {
    const t = d.tracks.items[0];
    add("comet", "split", [
      head(
        "Tracks",
        heading(d.tracks.total === 1 ? "track played" : "different tracks played"),
        `${t.name} came around ${count(t.plays, "time")}.`,
        figure(d.tracks.total),
      ),
      rankedList(d.tracks.items, "trail"),
    ]);
  }

  const places = d.countries.items;
  if (places.length) {
    const chips = el("div", "wr-places");
    for (const c of places.slice(0, 8)) {
      const chip = el("span", "chip chip-night", `${c.name} ${c.artists.length}`);
      chip.title = c.artists.join(", ");
      chips.append(chip);
    }
    add("globe", "split", [
      head(
        "Countries",
        heading(places.length === 1 ? "country on your map" : "countries on your map"),
        stop(
          `Most of your listening came from ${places[0].name}, led by ${places[0].artists[0]}`,
        ),
        figure(places.length),
      ),
      el(
        "div",
        "wr-atlas",
        starMap(places),
        chips,
        el(
          "p",
          "wr-note",
          `Based on Last.fm tags. We could place ${d.countries.mapped} of your top ${d.countries.checked} artists.`,
        ),
      ),
    ]);
  }

  if (d.genres.length) {
    add(
      "galaxy",
      "center",
      [
        head(
          "Atmosphere",
          heading("Your sky sounded like ", `${d.genres[0].name}.`, "display"),
          "Genres from your top artists. The thicker the layer, the more you heard it.",
        ),
      ],
      {
        attrs: picture(d.genres.map((g) => `${g.name} ${g.share}%`).join(", ")),
        draw: (svg, g, copyEnds) => drawLayers(svg, g, copyEnds, d.genres),
      },
    );
  }

  if (d.last_year && d.scrobbles) {
    const last = d.last_year;
    const now = d.scrobbles.total;
    const gap = now - last.scrobbles;
    const ratio = now / last.scrobbles;
    const percent = Math.round(Math.abs(ratio - 1) * 100);
    const then = `this point in ${last.year}`;
    const change = (text) => el("strong", gap > 0 ? "wr-up" : "wr-down", text);
    add("twin", "years", [
      head(
        "A year apart",
        heading(
          gap
            ? `${gap > 0 ? "more" : "fewer"} scrobble${Math.abs(gap) === 1 ? "" : "s"} than last year`
            : "scrobbles, the same as last year",
        ),
        ratio >= 3
          ? el("span", "", "That’s ", change(`${ratio.toFixed(1)} times`), ` what you had by ${then}.`)
          : percent
            ? el("span", "", change(`${gap > 0 ? "Up" : "Down"} ${percent}%`), ` on ${then}.`)
            : `Almost exactly where you were by ${then}.`,
        figure(Math.abs(gap) || now),
      ),
      yearWorlds(d, last),
      yearTable(d, last),
    ]);
  }

  const stats = el("dl", "wr-stats");
  for (const [value, label] of summaryStats(d))
    stats.append(el("div", "", el("dt", "mono-label", label), el("dd", "", value)));
  const button = (className, glyph, label, onClick) => {
    const b = el("button", className, glyph && icon(glyph), label);
    b.type = "button";
    b.addEventListener("click", () => onClick(b));
    return b;
  };
  const profile = el("a", "btn btn-night", icon("user"), "See my full profile");
  profile.href = `../index.html?user=${encodeURIComponent(d.username)}`;
  add("star", "finale", [
    el("div", "wr-dial"),
    el(
      "div",
      "wr-verdict",
      head(
        `${d.username}’s constellation`,
        heading("", d.title.name, "display"),
        d.title.line,
      ),
      stats,
      el(
        "div",
        "wr-actions",
        button("btn btn-accent", "arrow-up-from-bracket", "Share my constellation", shareJourney),
        profile,
      ),
      el(
        "div",
        "wr-again",
        button("", null, "Back", () => goTo(index - 1)),
        button("is-replay", "rotate-left", "Replay the journey", () => diveInto(0)),
      ),
      el(
        "p",
        "wr-note",
        `${list.length ? "Pick any stop on the dial to go back to it. " : ""}Artists, albums, tracks, countries and genres cover your past 365 days. Scrobbles count from January 1, UTC.`,
      ),
    ),
  ]);
  return list;
}

function summaryStats(d) {
  return [
    d.scrobbles && [fmt(d.scrobbles.total), "Scrobbles"],
    [fmt(d.artists.total), "Artists"],
    d.albums && [fmt(d.albums.total), "Albums"],
    d.tracks && [fmt(d.tracks.total), "Tracks"],
    d.countries.items.length && [String(d.countries.items.length), "Countries"],
  ]
    .filter(Boolean)
    .slice(0, 3);
}

// ─── Scenes standing on the dial ───────────────────────────────

// Called after layout, because the scenes fill whatever room is left between
// the text and the ground. `g` is the stop's ground, see stopGround().
function sizeScenes() {
  chapters.forEach((node, i) => {
    if (!node.drawScene) return;
    const g = stopGround(i);
    const svg = node.querySelector(".wr-scene");
    const body = node.querySelector(".wr-body");
    const text = body.lastElementChild;
    node.turn = view.w / g.R; // how far the scene rides along per stop
    svg.setAttribute("viewBox", `0 0 ${view.w} ${view.h}`);
    svg.style.transformOrigin = `${g.cx}px ${g.top + g.R}px`;
    svg.replaceChildren();
    node.drawScene(svg, g, body.offsetTop + text.offsetTop + text.offsetHeight);
  });
}

// The first song as a record, rising behind the horizon like a sun.
function drawRecord(svg, g, copyEnds, image) {
  const room = g.top - (isWide() ? 84 : copyEnds + 8);
  const r = clamp(room / (isWide() ? 2 : 2.12), 48, isWide() ? Math.min(270, view.w * 0.19) : view.w * 0.35);
  const at = { cx: g.px, cy: g.top - r * 0.85 };
  const rise = svgEl("g", { class: "wr-rise" });
  const disc = svgEl("g", { class: "wr-record" });
  disc.style.transformOrigin = `${at.cx}px ${at.cy}px`;
  rise.append(
    svgEl("circle", { ...at, r: r * 1.27, class: "ring is-far" }),
    svgEl("circle", { ...at, r: r * 1.14, class: "ring" }),
    svgEl("circle", { ...at, r, class: "disc" }),
  );
  for (let q = 0.52; q < 0.97; q += 0.075)
    rise.append(svgEl("circle", { ...at, r: r * q, class: "groove" }));
  const label = r * 0.415;
  disc.append(svgEl("circle", { ...at, r: label, class: "label" }));
  if (image) {
    const clip = svgEl("clipPath", { id: "wrLabel" });
    clip.append(svgEl("circle", { ...at, r: label }));
    const img = svgEl("image", {
      href: image,
      x: at.cx - label,
      y: at.cy - label,
      width: label * 2,
      height: label * 2,
      preserveAspectRatio: "xMidYMid slice",
      "clip-path": "url(#wrLabel)",
    });
    img.addEventListener("error", () => img.remove());
    disc.append(clip, img);
  }
  rise.append(disc, svgEl("circle", { ...at, r: r * 0.035, class: "hole" }));
  svg.append(rise);
}

// One slice of a ring around the dial's center, from radius r1 to r2.
function ringSlice(g, a1, a2, r1, r2) {
  const cy = g.top + g.R;
  const p = (a, r) => `${g.cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}`;
  return `M${p(a1, r1)}L${p(a1, r2)}A${r2} ${r2} 0 0 1 ${p(a2, r2)}L${p(a2, r1)}A${r1} ${r1} 0 0 0 ${p(a1, r1)}Z`;
}

// The four quarters as towers on the ring, each over its own months and as tall
// as its scrobbles.
function drawQuarters(svg, g, copyEnds, quarters, peak) {
  const labels = isWide() ? 64 : 52;
  const tall = Math.max(40, g.top - copyEnds - labels - 20);
  const gap = isWide() ? 12 : 6;
  // px from the middle of the screen to a day of the year
  const reach = (day) => (day - g.day) * g.spacing;
  quarters.forEach((q, i) => {
    const a1 = (reach(DIAL_STARTS[i * 3]) + gap / 2) / g.R;
    const a2 = (reach(DIAL_STARTS[i * 3 + 3]) - gap / 2) / g.R;
    const height = Math.max(6, (q.plays / peak.plays) * tall);
    const a = (a1 + a2) / 2;
    const r = g.R + height + 14;
    const x = g.cx + r * Math.sin(a);
    const y = g.top + g.R - r * Math.cos(a);
    const labelled = svgEl("g", { transform: `rotate(${(a * 180) / Math.PI} ${x} ${y})`, "text-anchor": "middle" });
    labelled.append(
      svgEl("text", { x, y, class: "name" }, q.label),
      svgEl("text", { x, y: y - (isWide() ? 20 : 17), class: "value" }, fmt(q.plays)),
    );
    svg.append(
      svgEl("path", { d: ringSlice(g, a1, a2, g.R - 6, g.R + height), class: q === peak ? "tower is-peak" : "tower" }),
      labelled,
    );
  });
}

// One layer of air per genre, as thick as its share.
function drawLayers(svg, g, copyEnds, genres) {
  const cy = g.top + g.R;
  const thick = Math.max(120, g.top - copyEnds - 20);
  const sum = genres.reduce((n, x) => n + x.share, 0) || 1;
  let r = g.R;
  const layers = genres.map((genre, i) => {
    const depth = (genre.share / sum) * thick;
    const name = `${genre.name} ${genre.share}%`;
    const size = clamp(Math.min(depth * 0.56, 112, (view.w * 1.7) / name.length), 11, 112);
    const middle = r + depth / 2;
    r += depth;
    const layer = svgEl("g", { class: `layer is-${i}` });
    layer.append(
      svgEl("circle", { cx: g.cx, cy, r }),
      svgEl("text", { x: g.cx, y: cy - middle + size * 0.32, "font-size": size, "text-anchor": "middle" }, name),
    );
    return layer;
  });
  svg.append(...layers.reverse());
}

// Let the scene in view come up from behind the horizon.
function rise() {
  const scene = chapters[index] && chapters[index].querySelector(".wr-rise");
  if (!scene) return;
  scene.classList.remove("is-rising");
  scene.getBoundingClientRect(); // restarts the CSS animation
  scene.classList.add("is-rising");
}

// ─── Sunrise / Dark / Night ────────────────────────────────────

const MODES = [
  ["sunrise", "Sunrise", "sun"],
  ["dark", "Dark", "moon"],
  ["night", "Night", "star"],
];
const root = document.documentElement;
const isDay = () => root.dataset.sky === "sunrise";
let fadeEnds = 0;

function setMode(mode) {
  if (root.dataset.sky === mode) return;
  // CSS fades the colors, drawSky() lights up the horizon
  root.dataset.sky = mode;
  root.dataset.theme = mode === "sunrise" ? "light" : "dark";
  try {
    localStorage.setItem("wrappedSky", mode);
  } catch (e) {}
  markMode();
  fadeEnds = performance.now() + 2000;
  if (!journey) return;
  if (isDay()) rise();
  refreshSky();
}

function markMode() {
  for (const b of document.querySelectorAll(".wr-modes button"))
    b.setAttribute("aria-pressed", b.dataset.mode === root.dataset.sky);
}

function modeSwitch() {
  const group = el("div", "wr-modes");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Sky");
  for (const [mode, label, glyph] of MODES) {
    const button = el("button", "", icon(glyph), el("span", "", label));
    button.type = "button";
    button.title = label;
    button.dataset.mode = mode;
    button.setAttribute("aria-pressed", mode === root.dataset.sky);
    button.addEventListener("click", () => setMode(mode));
    group.append(button);
  }
  return group;
}

// ─── Sky ───────────────────────────────────────────────────────

function chartSky(username, bodies) {
  const n = bodies.length;
  const random = seededRandom(username.toLowerCase());
  stars = bodies.map((body, i) => ({
    body,
    x: n === 1 ? 0.5 : (i + (i && i < n - 1 ? random() * 0.5 - 0.25 : 0)) / (n - 1),
    // alternate above and below the middle so the line always zigzags
    y: (i % 2 ? 1 : -1) * (0.25 + random() * 0.75),
  }));
  dust = Array.from({ length: 170 }, () => ({
    x: random(),
    y: random(),
    depth: 0.15 + random() * 0.85,
    phase: random() * Math.PI * 2,
  }));
  const points = stars.map((s) => [(s.x - 0.5) * DIAL_X, s.y * DIAL_Y]);
  specks = Array.from({ length: 210 }, () => ({
    a: random() * Math.PI * 2,
    r: Math.sqrt(random()),
    size: 0.8 + Math.pow(random(), 3) * 3,
  })).filter((s) =>
    points.every(
      ([x, y]) =>
        Math.hypot(x - s.r * 0.88 * Math.sin(s.a), y + s.r * 0.88 * Math.cos(s.a)) > 0.1,
    ),
  );
}

function readColors() {
  const css = getComputedStyle(stage);
  const get = (name) => css.getPropertyValue(name).trim();
  const next = {
    accent: get("--accent"),
    dim: get("--on-night-dim"),
    disc: get("--disc"),
    grid: get("--disc-grid"),
    tick: get("--disc-tick"),
    mark: get("--disc-mark"),
    song: get("--disc-song"),
    text: get("--disc-text"),
    line: get("--disc-line"),
  };
  if (next.dim !== colors.dim) paintSprite(dotSprite, next.dim, 0.8);
  if (next.accent !== colors.accent) paintSprite(glowSprite, next.accent, 0);
  colors = next;
}

// Soft discs painted once and stamped many times: much cheaper on phones than
// building every star and every ring of the sun's glow as a path each frame.
const dotSprite = document.createElement("canvas");
const glowSprite = document.createElement("canvas");
dotSprite.width = dotSprite.height = 16;
glowSprite.width = glowSprite.height = 256;

function paintSprite(sprite, color, solid) {
  const ctx = sprite.getContext("2d");
  const r = sprite.width / 2;
  const fade = ctx.createRadialGradient(r, r, r * solid, r, r, r);
  fade.addColorStop(0, "rgba(0, 0, 0, 1)");
  if (!solid) fade.addColorStop(0.5, "rgba(0, 0, 0, 0.32)");
  fade.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.globalCompositeOperation = "copy";
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, r * 2, r * 2);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, r * 2, r * 2);
}

function stamp(ctx, sprite, x, y, r) {
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
}

function resizeSky() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  // `slide` is how far the text travels between two stops
  view = { w, h, slide: Math.min(w, 560) };
  for (const [canvas, ctx] of [
    [sky, skyCtx],
    [ground, groundCtx],
  ]) {
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  measureDial();
  sizeScenes();
}

// Four-pointed star, also used on the share image.
function drawStar(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
  ctx.fill();
}

// The other stops on the way. Each fits in a circle of radius r.
const BODIES = {
  star: drawStar,
  orbit(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + r * 0.57, y - r * 0.57, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  },
  moon(ctx, x, y, r) {
    // outer edge the long way round, then back along a shallower curve
    ctx.beginPath();
    ctx.arc(x, y, r * 0.9, -Math.PI * 0.4, Math.PI * 0.4, true);
    ctx.quadraticCurveTo(
      x - r * 0.55,
      y,
      x + r * 0.9 * Math.cos(Math.PI * 0.4),
      y - r * 0.9 * Math.sin(Math.PI * 0.4),
    );
    ctx.fill();
  },
  planet(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.1, r * 0.32, -0.4, 0, Math.PI * 2);
    ctx.stroke();
  },
  comet(ctx, x, y, r) {
    const hx = x + r * 0.45;
    const hy = y + r * 0.45;
    ctx.beginPath();
    ctx.arc(hx, hy, r * 0.42, 0, Math.PI * 2);
    ctx.fill();
    for (const [dx, dy, length] of [
      [-0.3, -0.3, 1],
      [0.12, -0.55, 0.65],
      [-0.55, 0.12, 0.65],
    ]) {
      ctx.beginPath();
      ctx.moveTo(hx + dx * r, hy + dy * r);
      ctx.lineTo(hx + (dx - length) * r, hy + (dy - length) * r);
      ctx.stroke();
    }
  },
  globe(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.38, r * 0.85, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.85, y);
    ctx.lineTo(x + r * 0.85, y);
    ctx.stroke();
  },
  // last year's outline behind this year's disc
  twin(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x + r * 0.32, y + r * 0.2, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - r * 0.42, y - r * 0.3, r * 0.52, Math.PI * 0.42, Math.PI * 2.02);
    ctx.stroke();
  },
  galaxy(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    for (const turn of [0, Math.PI]) {
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const angle = turn + (i / 20) * Math.PI * 1.25;
        const reach = r * (0.3 + (i / 20) * 0.7);
        const px = x + Math.cos(angle) * reach;
        const py = y + Math.sin(angle) * reach * 0.8;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
  },
};

function drawBody(ctx, body, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.2, r * 0.13);
  ctx.lineCap = "round";
  BODIES[body](ctx, x, y, r, color);
  ctx.restore();
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (t) => t * t * (3 - 2 * t);

// Position `u` along a Catmull-Rom spline through the points: a curve that
// passes every stop without a corner, so the flame never changes direction
// abruptly.
function along(points, u) {
  const last = points.length - 1;
  u = clamp(u, 0, last);
  const i = Math.min(Math.floor(u), Math.max(0, last - 1));
  const t = u - i;
  const p1 = points[i];
  const p2 = points[Math.min(last, i + 1)];
  const p0 = points[Math.max(0, i - 1)];
  const p3 = points[Math.min(last, i + 2)];
  const axis = (k) =>
    0.5 *
    (2 * p1[k] +
      (p2[k] - p0[k]) * t +
      (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t +
      (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
  return [axis(0), axis(1)];
}

// The curve from stop i - 1 to stop i, leaving room for their icons, up to `t`.
function drawRoute(ctx, points, i, gap, t = 1) {
  const [ax, ay] = points[i - 1];
  const [bx, by] = points[i];
  const start = gap / Math.hypot(bx - ax, by - ay);
  const end = Math.min(t, 1 - start);
  if (end <= start) return;
  ctx.beginPath();
  for (let k = 0; k <= 20; k++) {
    const [x, y] = along(points, i - 1 + start + ((end - start) * k) / 20);
    if (k) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.stroke();
}

function drawFlame(ctx, x, y, size, tilt = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(size / 24, size / 24);
  ctx.translate(-12, -11);
  ctx.fillStyle = colors.accent || SC.accent;
  ctx.fill(SC_MARK);
  ctx.restore();
}

// ─── The dial ──────────────────────────────────────────────────

const isWide = () => view.w > 900;
const isPhone = () => view.w <= 640; // same breakpoints as wrapped.css
const between = (a, b, t) => a + (b - a) * t;
// For sizes that change a lot: even steps look even at any scale
const scaleBetween = (a, b, t) => a * Math.pow(b / a, t);

// The ground at one stop. `top` is the horizon, `px` where the flame stands,
// `spacing` the room for one day in px, `day` the day under the flame. `flame` and
// `needle` are 0 where they'd point at a date that says nothing about the scene.
function stopGround(i) {
  const { w, h } = view;
  const wide = isWide();
  const legs = Math.max(1, chapters.length - 2);
  // Distance traveled shows the whole year, so its middle is in the middle. The
  // stops after it carry on from there: the dial never turns back.
  const half = DIAL_YEAR / 2;
  const orbit = chapters.findIndex((c) => c.dataset.body === "orbit");
  const day =
    orbit >= 0 && i > orbit
      ? between(half, DIAL_YEAR, clamp((i - orbit) / Math.max(1, legs - orbit), 0, 1))
      : between(firstDay, DIAL_YEAR, clamp(i / legs, 0, 1));
  const base = {
    cx: w / 2,
    px: w / 2,
    R: w * (wide ? 1.8 : 2.3),
    top: h - (isPhone() ? 116 : 144),
    rim: 38,
    spacing: wide ? 12 : 9,
    day,
    flame: 1,
    needle: 1,
  };
  const { body } = chapters[i].dataset;
  if (body === "star")
    return {
      ...base,
      top: h - (wide ? Math.min(220, h * 0.27) : isPhone() ? 144 : 164),
      px: wide ? w * 0.7 : w / 2,
      rim: wide ? 52 : 40,
      spacing: wide ? 58 : 38,
      flame: 0, // the record is the light here, the needle marks its day
    };
  // the last night of the year, one tick before the next
  if (body === "twin")
    return {
      ...base,
      top: h - (wide ? Math.min(190, h * 0.24) : isPhone() ? 144 : 164),
      rim: wide ? 48 : 40,
      spacing: wide ? 46 : 38,
      flame: 0,
    };
  if (body === "orbit") {
    // Towers fan out as they rise, so leave room for the outer ones to lean. A
    // flatter dial on small screens keeps that lean small.
    const R = wide ? base.R : w * 5;
    const reach = Math.min(440, (w / 2 - 12) / (1 + (h * 0.45) / R));
    return { ...base, R, spacing: (reach * 2) / DIAL_YEAR, day: half, flame: 0, needle: 0 };
  }
  // tighter curve, so the layers of air read as an atmosphere
  if (body === "galaxy")
    return { ...base, R: w * (wide ? 0.625 : 1.436), top: h - (isPhone() ? 112 : 128), rim: 34, flame: 0, needle: 0 };
  return base;
}

// Where the finale's layout leaves room for the full dial.
let dial = { cx: 0, cy: 0, R: 1, box: null };
function measureDial() {
  const box = document.querySelector(".wr-dial");
  const body = box.offsetParent;
  const R = box.offsetWidth / 2;
  dial = { cx: body.offsetLeft + box.offsetLeft + R, cy: body.offsetTop + box.offsetTop + R, R, box };
}

// The dial right now: between two stops, or between a stop and the full view.
function groundNow(at, now) {
  const a = stopGround(Math.floor(at));
  const b = stopGround(Math.ceil(at));
  const t = at - Math.floor(at);
  const cx = between(a.cx, b.cx, t);
  const near = {
    R: scaleBetween(a.R, b.R, t),
    top: between(a.top, b.top, t),
    px: between(a.px, b.px, t),
    rim: between(a.rim, b.rim, t),
    day: between(a.day, b.day, t),
    step: scaleBetween(a.spacing / a.R, b.spacing / b.R, t),
  };
  const z = zoom;
  const scrolled = chapters[chapters.length - 1].scrollTop;
  const R = scaleBetween(near.R, dial.R, z);
  const top = between(near.top, dial.cy - dial.R - scrolled, z);
  // zoomed out January is at the top; turn there the short way round
  const late = near.day > DIAL_YEAR / 2 ? near.day - DIAL_YEAR : near.day;
  const pointer = Math.asin(clamp((near.px - cx) / near.R, -1, 1));
  // The full dial rocks like the front page's chart (wr-rock in wrapped.css): the
  // ring 5 degrees each way in 24s, the stars on it 2 degrees the other way
  const rock = reducedMotion.matches ? 0 : z * Math.sin((now / 24000) * DIAL_TURN);
  return {
    w: view.w,
    h: view.h,
    cx: between(cx, dial.cx, z),
    cy: top + R,
    R,
    rim: scaleBetween(near.rim, dial.R * 0.117, z),
    a0: between(pointer, (late / DIAL_YEAR) * DIAL_TURN, z) + rock * 0.0873,
    sky: rock * -0.0349,
    day: near.day,
    step: scaleBetween(near.step, DIAL_TURN / DIAL_YEAR, z),
    z,
    flame: between(between(a.flame, b.flame, t), 1, z),
    needle: between(a.needle, b.needle, t) * clamp(1 - z * 3, 0, 1),
    highlight: journey.first_track ? firstDay : null,
    // where the flame stands on the rim
    foot: [near.px, near.top + near.R * (1 - Math.cos(pointer))],
    pointer,
  };
}

function drawSky(now, at) {
  const { w, h } = view;
  const still = reducedMotion.matches;
  const ctx = skyCtx;
  ctx.clearRect(0, 0, w, h);

  // daybreak: the horizon lights up while the mode changes to or from Sunrise
  const g = groundNow(at, now);
  const glow = Math.sin(Math.PI * smooth(dawn));
  if (glow > 0.01) {
    ctx.globalAlpha = glow * 0.75;
    stamp(ctx, glowSprite, g.foot[0], g.foot[1], Math.max(w, h) * 0.8);
  }

  const visible = w < 641 ? 100 : dust.length;
  for (let i = 0; i < visible; i++) {
    const s = dust[i];
    // always drifting, nearer stars faster; wraps just outside the screen
    const wide = w + 8;
    const drift = still ? 0 : now * 0.007 * s.depth;
    const x = ((((s.x * wide - travel * 90 * s.depth - drift) % wide) + wide) % wide) - 4;
    const y = s.y * h + (still ? 0 : Math.sin(now / 4200 + s.phase) * 7 * s.depth);
    const twinkle = still ? 0 : Math.sin(now / 1400 + s.phase) * 0.12;
    ctx.globalAlpha =
      (0.1 + s.depth * 0.35 + twinkle * s.depth) * (1 - dawn * 0.6);
    stamp(ctx, dotSprite, x, y, 0.5 + s.depth);
  }
  ctx.globalAlpha = 1;

  drawGround(groundCtx, g, now);
}

function drawGround(ctx, g, now) {
  const still = reducedMotion.matches;
  ctx.clearRect(0, 0, view.w, view.h);
  drawDial(ctx, g, colors, specks);

  if (g.needle) {
    const at0 = (r) => [g.cx + r * Math.sin(g.pointer), g.cy - r * Math.cos(g.pointer)];
    ctx.globalAlpha = g.needle;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(...at0(g.R + 5));
    ctx.lineTo(...at0(g.R - g.rim));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const points = dialPoints(g);
  dial.box.style.transform = `rotate(${g.sky}rad)`; // the buttons follow their stops
  drawConstellation(ctx, points, g.R, clamp((g.z - 0.35) / 0.65, 0, 1), now);

  // The flame rides the rim, then settles on the last star
  const [lx, ly] = points[points.length - 1];
  const bob = still ? 0 : Math.sin(now / 700) * 2.5;
  ctx.globalAlpha = g.flame;
  drawFlame(
    ctx,
    between(g.foot[0], lx, g.z),
    between(g.foot[1] - 20, ly - 32, g.z) + bob,
    28,
    clamp(velocity * -110, -0.4, 0.4),
  );
  ctx.globalAlpha = 1;
}

function dialPoints(g) {
  const cos = Math.cos(g.sky || 0);
  const sin = Math.sin(g.sky || 0);
  return stars.map((s) => {
    const x = (s.x - 0.5) * DIAL_X * g.R;
    const y = s.y * DIAL_Y * g.R;
    return [g.cx + x * cos - y * sin, g.cy + x * sin + y * cos];
  });
}

function drawConstellation(ctx, points, R, shown, now) {
  if (!shown) return;
  const still = reducedMotion.matches;
  const size = clamp(R * 0.048, 9, 17);
  ctx.save();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = clamp(R * 0.008, 1.5, 3);
  // the line draws itself from the first stop to the last
  const lead = shown * (points.length - 1);
  for (let i = 1; i < points.length; i++) {
    const lit = clamp(lead - i + 1, 0, 1);
    if (lit) drawRoute(ctx, points, i, size + 5, lit);
  }
  points.forEach(([x, y], i) => {
    const star = stars[i];
    star.grow = (star.grow || 0) + ((i === hovered ? 1 : 0) - (star.grow || 0)) * (still ? 1 : 0.12);
    // Orbits and galaxies turn, everything else floats and rocks
    const turns = star.body === "orbit" || star.body === "galaxy";
    ctx.save();
    ctx.globalAlpha = smooth(clamp(lead - i + 1, 0, 1));
    ctx.translate(x, y + (still ? 0 : Math.sin(now / 1700 + i * 2.3) * 2));
    if (!still) ctx.rotate(turns ? now / 2600 : Math.sin(now / 1300 + i * 1.7) * 0.22);
    drawBody(ctx, star.body, 0, 0, size * (1 + star.grow * 0.45), colors.mark);
    ctx.restore();
  });
  ctx.restore();
}

// Text slides with the camera, scenes ride along on the dial. Only transform and
// opacity change, so the browser moves finished layers instead of laying out again.
function placeChapters() {
  chapters.forEach((node, i) => {
    const offset = i - camera;
    let opacity = clamp(1.15 - Math.abs(offset) * 1.9, 0, 1);
    let move = `translate3d(${offset * view.slide}px, 0, 0)`;
    let turn = offset * (node.turn || 0);
    let near = opacity > 0;
    if (dive) {
      // the text zooms with the dial: one grows away as the other comes forward
      const leaving = i === chapters.length - 1;
      const q = 1 - zoom;
      // both layers exist from the first frame, so none has to be made mid-zoom
      near = leaving || i === dive.to;
      opacity = leaving ? clamp(1 - q * 2, 0, 1) : near ? clamp((q - 0.4) / 0.6, 0, 1) : 0;
      move = `scale(${leaving ? 1 + q * 0.16 : 0.92 + q * 0.08})`;
      turn = 0;
    }
    if (near) {
      node.style.opacity = opacity;
      node.querySelector(".wr-body").style.transform = move;
      if (node.drawScene) node.querySelector(".wr-scene").style.transform = `rotate(${turn}rad)`;
    }
    if (near === node.classList.contains("is-near")) return;
    node.classList.toggle("is-near", near);
    if (!near) node.scrollTop = 0; // out of sight, ready for the next visit
  });
  $("scrim").style.opacity = clamp(chapters[index].scrollTop / 60, 0, 1);
  $("nav").style.opacity = clamp(1 - zoom * 2.5, 0, 1);
  $("nav").classList.toggle("is-away", index === chapters.length - 1);
}

// ─── The little map in the header ──────────────────────────────

let miniPoints = [];
function buildMini() {
  miniPoints = stars.map((s) => [9 + s.x * 132, 24 + s.y * 11]);
  const steps = (stars.length - 1) * 12;
  let d = "";
  for (let k = 0; k <= steps; k++) {
    const [x, y] = along(miniPoints, k / 12);
    d += `${k ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  // dashes by stop, not by length, so the line ends exactly under the flame
  $("mini").replaceChildren(
    svgEl("path", { d, class: "route" }),
    svgEl("path", { d: "", class: "done" }),
    ...miniPoints.map(([cx, cy]) => svgEl("circle", { cx, cy, r: 3 })),
    svgEl("path", { d: "M12 2c1 4 6 6.5 6 12a6 6 0 0 1-12 0c0-3 1.5-5 3-6.5.3 2 1.3 3 2.5 3.5C11 8 11 5 12 2Z", class: "flame" }),
  );
  placeMini.last = null;
}

function placeMini() {
  const lead = dive ? between(dive.to, stars.length - 1, zoom) : clamp(camera, 0, stars.length - 1);
  if (placeMini.last === lead) return;
  placeMini.last = lead;
  const [, done, ...rest] = $("mini").children;
  const flame = rest.pop();
  let d = "";
  const steps = Math.ceil(lead * 12);
  for (let k = 0; k <= steps; k++) {
    const [x, y] = along(miniPoints, Math.min(lead, k / 12));
    d += `${k ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  done.setAttribute("d", d);
  rest.forEach((c, i) => c.classList.toggle("on", i <= lead + 0.05));
  const [x, y] = along(miniPoints, lead);
  flame.setAttribute("transform", `translate(${x - 8.4} ${y - 19}) scale(0.7)`);
}

// What the camera shows: the position along the stops, and how far it has zoomed
// out to the full dial. The last leg of the flight is the zoom-out; a dive goes
// straight from the full dial to any stop.
function framing() {
  if (dive) {
    const t = dive.t;
    return { at: dive.to, z: 1 - t * t * t * (t * (t * 6 - 15) + 10) };
  }
  const legs = chapters.length - 2;
  return {
    at: clamp(camera, 0, Math.max(0, legs)),
    z: legs < 0 ? 1 : smooth(clamp(camera - legs, 0, 1)),
  };
}

// Real buttons over the stops drawn on the full dial.
function buildStops() {
  const buttons = chapters.slice(0, -1).map((node, i) => {
    const name = node.querySelector(".eyebrow").textContent;
    const button = el("button");
    button.type = "button";
    button.title = name;
    button.setAttribute("aria-label", `Go back to ${name}`);
    button.style.left = `${50 + (stars[i].x - 0.5) * DIAL_X * 50}%`;
    button.style.top = `${50 + stars[i].y * DIAL_Y * 50}%`;
    button.style.width = `min(48px, ${(DIAL_X * 50) / (chapters.length - 1)}%)`;
    const hover = (on) => () => {
      hovered = on ? i : -1;
      if (reducedMotion.matches) refreshSky();
    };
    button.addEventListener("pointerenter", hover(true));
    button.addEventListener("pointerleave", hover(false));
    button.addEventListener("focus", hover(true));
    button.addEventListener("blur", hover(false));
    button.addEventListener("click", () => diveInto(i));
    return button;
  });
  document.querySelector(".wr-dial").replaceChildren(...buttons);
}

function diveInto(i) {
  if (dive) return;
  goTo(i);
  hovered = -1;
  if (reducedMotion.matches) return;
  dive = { to: i, t: 0, then: null };
  camera = lastCamera = i;
  velocity = 0;
}

function advanceDive(dt) {
  dive.t = Math.min(1, dive.t + dt / DIVE_MS);
  if (dive.t < 1) return;
  const { then } = dive;
  dive = null;
  if (then !== null) goTo(then);
}

function render(now) {
  const { at, z } = framing();
  zoom = z;
  travel += camera - lastCamera;
  lastCamera = camera;
  drawSky(now, at);
  placeChapters();
  placeMini();
  if (arriving && !dive && Math.abs(index - camera) < 0.4) arrive();
}

// Critically damped spring, solved exactly for the elapsed time: it starts
// gently, never overshoots from rest, keeps its speed when interrupted, and
// looks the same at 30, 60 or 120 frames per second.
function flyTowards(target, dt) {
  const gap = camera - target;
  const push = (velocity + stiffness * gap) * dt;
  const decay = Math.exp(-stiffness * dt);
  camera = target + (gap + push) * decay;
  velocity = (velocity - stiffness * push) * decay;
  if (Math.abs(camera - target) < 0.0004 && Math.abs(velocity) < 0.00001) {
    camera = target;
    velocity = 0;
  }
}

let lastTick = 0;
function tick(now) {
  const dt = clamp(now - lastTick, 0, 50);
  lastTick = now;
  if (dive) advanceDive(dt);
  else if (!drag || !drag.active) flyTowards(index, dt);
  if (dawn !== Number(isDay()))
    dawn = clamp(dawn + (isDay() ? dt : -dt) / 2600, 0, 1);
  if (now < fadeEnds + 100) readColors(); // the CSS tokens are mid-fade
  render(now);
  frame = requestAnimationFrame(tick);
}

// Reduced motion gets a still sky, redrawn only when something changes.
function refreshSky() {
  if (!journey) return;
  if (reducedMotion.matches) {
    stopSky();
    dawn = Number(isDay());
    readColors();
    camera = index;
    velocity = 0;
    dive = null;
    render(0);
  } else if (!frame) {
    lastTick = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

function stopSky() {
  cancelAnimationFrame(frame);
  frame = 0;
}

// ─── Navigation ────────────────────────────────────────────────

function goTo(next) {
  if (next < 0 || next >= chapters.length) return;
  if (dive) {
    dive.then = next; // finish the zoom first
    return;
  }
  index = next;
  arriving = true;
  stiffness = 0.0075; // about 0.9s
  const last = index === chapters.length - 1;
  chapters.forEach((node, i) => node.classList.toggle("is-active", i === index));
  $("stopLabel").textContent = `Stop ${index + 1} of ${chapters.length}`;
  $("back").disabled = index === 0;
  $("next").textContent =
    index >= chapters.length - 2 ? "Reveal my constellation" : "Next stop";

  refreshSky();
  if (last) track("wrapped_completed", { title: journey.title.name });
}

// Once the stop is mostly in view: move focus to it and count its number up.
function arrive() {
  arriving = false;
  const active = chapters[index];
  active.querySelector("h2").focus({ preventScroll: true });
  const number = active.querySelector(".wr-figure");
  if (number && !number.dataset.counted) countUp(number);
}

function startJourney(data) {
  journey = data;
  chapters = buildChapters(data);
  $("chapters").replaceChildren(...chapters);
  firstDay = data.first_track
    ? clamp(Math.floor((data.first_track.played_at * 1000 - Date.UTC(data.year, 0, 1)) / 864e5), 0, 364)
    : 0;
  chartSky(
    data.username,
    chapters.map((c) => c.dataset.body),
  );
  buildStops();
  buildMini();
  index = 0;
  camera = 0;
  velocity = 0;
  drag = null;
  dive = null;
  travel = lastCamera = 0;
  hovered = -1;
  dawn = Number(isDay());
  document.body.classList.add("is-journey");
  stage.classList.remove("d-none");
  scrollTo(0, 0);
  readColors();
  resizeSky();
  goTo(0);
  rise();
  // web fonts can change how much room the text leaves for the scenes
  document.fonts.ready.then(() => {
    if (!journey) return;
    resizeSky();
    render(performance.now());
  });
}

function leaveJourney() {
  journey = null;
  stopSky();
  stage.classList.add("d-none");
  document.body.classList.remove("is-journey");
  history.replaceState({}, "", location.pathname);
  $("wrUser").focus();
}

$("next").addEventListener("click", () => goTo(index + 1));
$("back").addEventListener("click", () => goTo(index - 1));
$("close").addEventListener("click", leaveJourney);

document.addEventListener("keydown", (e) => {
  if (!journey || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowRight" && index < chapters.length - 1) goTo(index + 1);
  else if (e.key === "ArrowLeft") goTo(index - 1);
  else if (e.key === "Escape") leaveJourney();
});

// ─── Swiping ───────────────────────────────────────────────────

// The camera follows the finger 1:1, and letting go hands its speed to the
// spring. `touch-action: pan-y` in wrapped.css leaves vertical scrolling to the
// browser, which then ends our gesture with a pointercancel.
stage.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" || !e.isPrimary) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false };
});

stage.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.active) {
    const dx = Math.abs(e.clientX - drag.x);
    const dy = Math.abs(e.clientY - drag.y);
    if (Math.max(dx, dy) < 8) return;
    // not a swipe, or still on the long flight back to the start
    if (dy > dx || dive || Math.abs(camera - index) > 1) {
      drag = null;
      return;
    }
    // start from here, so the first 8px don't turn into a jump
    drag = { ...drag, active: true, x: e.clientX, camera, lastX: e.clientX, at: e.timeStamp };
    velocity = 0;
    if (!reducedMotion.matches) stage.setPointerCapture(e.pointerId);
    return;
  }
  const dt = e.timeStamp - drag.at;
  if (dt > 0) {
    const speed = (drag.lastX - e.clientX) / view.slide / dt;
    velocity += (speed - velocity) * Math.min(1, dt / 40);
    drag.lastX = e.clientX;
    drag.at = e.timeStamp;
  }
  if (reducedMotion.matches) return;
  // one stop per swipe, with some give at both ends of the journey
  const wanted = clamp(
    drag.camera - (e.clientX - drag.x) / view.slide,
    index - 1,
    index + 1,
  );
  const inside = clamp(wanted, 0, chapters.length - 1);
  camera = inside + (wanted - inside) * 0.25;
});

function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { active, x, at } = drag;
  drag = null;
  if (!active) return;
  if (e.timeStamp - at > 80) velocity = 0; // the finger rested before lifting
  const pulled = reducedMotion.matches
    ? (x - e.clientX) / view.slide
    : camera - index;
  if (reducedMotion.matches) velocity = 0;
  // where the flick would carry it, not only where it was let go
  const aim = e.type === "pointercancel" ? 0 : pulled + velocity * 180;
  const step = aim > 0.25 ? 1 : aim < -0.25 ? -1 : 0;
  if (step && chapters[index + step]) goTo(index + step);
  else stiffness = 0.0075;
}
stage.addEventListener("pointerup", release);
stage.addEventListener("pointercancel", release);

addEventListener("resize", () => {
  if (!journey) return;
  resizeSky(); // clears the canvas, so draw again right away
  if (reducedMotion.matches) refreshSky();
  else render(performance.now());
});
reducedMotion.addEventListener("change", refreshSky);
// Without the animation loop, the dial still has to follow scrolled text.
// Scroll events don't bubble, hence the capture.
stage.addEventListener("scroll", () => journey && reducedMotion.matches && render(0), true);

// ─── Share image ───────────────────────────────────────────────

async function buildShareCanvas(d) {
  const { canvas, ctx } = await scStartCard(`${d.year} Wrapped`);
  const mid = SC.size / 2;

  // The full dial, always in the Night colors like the rest of the card
  const g = {
    w: SC.size, h: SC.size, cx: mid, cy: 326, R: 194, rim: 24,
    a0: 0, day: 0, step: DIAL_TURN / DIAL_YEAR, z: 1, highlight: null,
  };
  const night = {
    disc: "#1c2450", grid: "#3b4684", tick: "#a9b0d8", mark: SC.hi,
    song: "#d9d6cf", text: "#c9cce3", line: "#ff6b57",
  };
  drawDial(ctx, g, night, specks);
  const points = dialPoints(g);
  ctx.strokeStyle = night.line;
  ctx.lineWidth = 2.5;
  for (let i = 1; i < points.length; i++) drawRoute(ctx, points, i, 17);
  points.forEach(([x, y], i) => drawBody(ctx, stars[i].body, x, y, 12, SC.hi));
  const [fx, fy] = points[points.length - 1];
  drawFlame(ctx, fx, fy - 26, 24);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = SC.muted;
  ctx.font = `400 22px ${SC.sans}`;
  ctx.fillText(`${d.username} is`, mid, 558, 860);
  scName(ctx, d.title.name, mid, 618, 860, 76);

  const lines = [
    ["Top artist", d.artists.items[0].name],
    d.tracks && d.tracks.items[0] && ["Top track", d.tracks.items[0].name],
  ].filter(Boolean);
  lines.forEach(([label, value], i) => {
    const y = 704 + i * 78;
    ctx.fillStyle = SC.muted;
    ctx.font = `400 14px ${SC.mono}`;
    ctx.letterSpacing = "2px";
    ctx.fillText(label.toUpperCase(), mid, y);
    ctx.letterSpacing = "0px";
    ctx.fillStyle = SC.hi;
    ctx.font = `600 26px ${SC.sans}`;
    ctx.fillText(value, mid, y + 30, 860);
  });

  scStats(ctx, summaryStats(d), 896, 260);
  scFooter(ctx, "Chart yours at ", 1010);
  return canvas;
}

async function shareJourney(button) {
  button.disabled = true;
  try {
    const canvas = await buildShareCanvas(journey);
    const shared = await scShareCanvas(
      canvas,
      `tastecheck-${journey.year}-${journey.username}.png`,
      `My ${journey.year} Wrapped`,
      `I’m ${journey.title.name}. Chart your ${journey.year} at tastecheck.me`,
    );
    if (shared) track("wrapped_shared");
  } catch (err) {
    console.error(err);
    showToast("Couldn’t make the image. Please try again.");
  } finally {
    button.disabled = false;
  }
}

// ─── Front page ────────────────────────────────────────────────

const ERRORS = {
  404: "We couldn’t find that Last.fm user. Check the spelling and try again.",
  503: "Last.fm isn’t responding right now. Please try again later.",
};
const HELP = $("wrHelp").textContent;

// Same snackbar as app.js, created up front so screen readers announce it.
const toast = el("div", "toast");
toast.id = "toast";
toast.setAttribute("role", "alert");
document.body.append(toast);

function showToast(msg) {
  toast.replaceChildren(icon("circle-exclamation"), el("span", "", msg));
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 4000);
}

function setCharting(username) {
  const busy = !!username;
  document.body.classList.toggle("is-charting", busy);
  $("wrUser").readOnly = busy;
  $("wrSubmit").disabled = busy;
  $("wrSubmit").replaceChildren(icon(busy ? "spinner fa-spin" : "arrow-right"));
  $("wrHelp").textContent = busy ? `Charting ${username}’s year…` : HELP;
}

// `searched`: typed into the search bar, not opened from a ?user= link
async function load(username, searched) {
  const report = (result) => {
    if (searched && window.analytics) window.analytics.trackWrappedSearch(result);
    searched = false; // once per search
  };
  $("wrUser").value = username;
  renderChart(username);
  setCharting(username);
  try {
    const res = await fetch(
      `${API_BASE}/wrapped/2026/${encodeURIComponent(username)}`,
    );
    if (!res.ok) {
      report({ 404: "not_found", 503: "lastfm_unavailable" }[res.status] || "error");
      showToast(ERRORS[res.status] || "Something went wrong. Please try again.");
      return;
    }
    const data = await res.json();
    if (!data.artists.items.length) {
      report("no_scrobbles");
      showToast("No scrobbles in the past year, so there’s no journey to chart yet.");
      return;
    }
    report("found");
    history.replaceState({}, "", `?user=${encodeURIComponent(data.username)}`);
    startJourney(data);
    track("wrapped_started");
  } catch (err) {
    console.error(err);
    report("error");
    showToast("Something went wrong. Please try again.");
  } finally {
    setCharting("");
  }
}

$("wrUser").addEventListener("input", () => renderChart($("wrUser").value));
$("wrForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const username = $("wrUser").value.trim();
  if (username) {
    load(username, true);
    return;
  }
  showToast("Enter your Last.fm username first");
  $("wrUser").focus();
});

$("navModes").append(modeSwitch());
$("topModes").append(modeSwitch());
const linkedUser = (new URLSearchParams(location.search).get("user") || "").trim();
if (linkedUser) load(linkedUser);
else renderChart("");
