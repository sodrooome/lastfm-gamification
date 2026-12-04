// frontend/compare.js
// Compare two Last.fm profiles and render compatibility score + user cards.

// API_BASE comes from config.js (shared with app.js), loaded before this script.

// ─── Helpers ───────────────────────────────────────────────────

function toggle(id, show) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle("d-none", !show);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function showToast(msg) {
  let toast = document.getElementById("toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.remove("show"), 2500);
}

function getUsersFromURL() {
  const params = new URLSearchParams(window.location.search);
  return {
    user1: params.get("user1"),
    user2: params.get("user2"),
  };
}

// ─── Sample joint roasts (hero card) ───────────────────────────

const SAMPLE_ROASTS = [
  "Auraselena, the soundtrack to a bland anime, meets Bagassp, a man who smells exclusively of Hot Topic. A 67% compatibility score is generous, considering one thinks Hindia is edgy and the other listens to actual Slipknot. Bagassp, you're obviously suffering more.",
  "User A is an emo relic, User B a nu-metal tourist. Their 71% compatibility is a statistical anomaly, likely due to a shared, inexplicable Maroon 5 phase they both desperately want to forget. One listens to actual music, the other just screams about it.",
];

// Every roast is rendered up front and stacked in one grid cell (see
// .compare-sample-text), so only the active one is visible.
function initSampleRoasts() {
  const bubble = document.getElementById("compareExampleBubble");
  const textEl = document.getElementById("compareSampleText");
  if (!bubble || !textEl) return;

  const quotes = SAMPLE_ROASTS.map(function (text) {
    const el = document.createElement("span");
    el.className = "compare-sample-quote";
    el.textContent = text;
    textEl.appendChild(el);
    return el;
  });

  let idx = 0;
  let intervalId = null;
  const ROTATE_MS = 7000;

  function show(i) {
    quotes.forEach(function (el, n) {
      el.classList.toggle("is-active", n === i);
    });
  }
  function start() {
    intervalId = setInterval(function () {
      idx = (idx + 1) % quotes.length;
      show(idx);
    }, ROTATE_MS);
  }
  function stop() {
    clearInterval(intervalId);
  }

  show(0);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  start();
  bubble.addEventListener("mouseenter", stop);
  bubble.addEventListener("mouseleave", start);
}

// ─── Score count-up animation ──────────────────────────────────

function animateScore(element, target, duration) {
  const startTime = performance.now();
  function update(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    // ease-out cubic for a natural deceleration
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = Math.round(target * eased);
    element.textContent = value + "%";
    if (progress < 1) requestAnimationFrame(update);
  }
  requestAnimationFrame(update);
}

// ─── User card renderer ────────────────────────────────────────

function renderUserCard(userData, actLabel) {
  const card = document.createElement("div");
  card.className = "compare-user-card";

  const initial = (userData.username || "?")[0].toUpperCase();
  const avatarHtml = userData.profile_image
    ? `<img src="${escapeHtml(userData.profile_image)}" alt="${escapeHtml(userData.username)}" class="compare-user-avatar" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" />` +
      `<div class="compare-user-avatar fallback" style="display:none">${escapeHtml(initial)}</div>`
    : `<div class="compare-user-avatar fallback">${escapeHtml(initial)}</div>`;

  const actHtml = actLabel
    ? `<p class="compare-user-act">${escapeHtml(actLabel)}</p>`
    : "";

  const topArtists =
    userData.top_3_artists && userData.top_3_artists.length
      ? userData.top_3_artists
      : userData.top_artist
        ? [{ name: userData.top_artist }]
        : [];

  const topArtistsHtml = topArtists.length
    ? `<ul class="compare-user-artist-list">` +
      topArtists
        .map((artist, i) => `<li>${i + 1}. ${escapeHtml(artist.name)}</li>`)
        .join("") +
      `</ul>`
    : `<p class="compare-user-stat-value">Unknown</p>`;

  card.innerHTML = `
    <div class="compare-user-head">
      ${avatarHtml}
      <div class="compare-user-id">
        <p class="compare-user-name">${escapeHtml(userData.username)}</p>
        ${actHtml}
      </div>
    </div>
    <div class="compare-user-stats">
      <div class="compare-user-stat">
        <p class="compare-user-stat-label">Scrobbles</p>
        <p class="compare-user-stat-value">${Number(userData.total_scrobbles || 0).toLocaleString()}</p>
      </div>
      <div class="compare-user-stat">
        <p class="compare-user-stat-label">Top Artists</p>
        ${topArtistsHtml}
      </div>
    </div>
  `;

  return card;
}

// ─── Joint roast ────────────────────────────────────────────────

var currentCompareData = null;
var lastJointRoastText = "";

function renderSharedArtists(artists) {
  const container = document.getElementById("compareSharedLabels");
  container.innerHTML = "";

  if (!artists || artists.length === 0) {
    const empty = document.createElement("p");
    empty.className = "compare-shared-empty";
    empty.textContent =
      "Yeah, your compatibility score makes total sense. Your top artists wouldn't even recognize each other in a room. It's giving main character vs. background extra energy.";
    container.appendChild(empty);
    return;
  }

  artists.forEach(function (artist) {
    const label = document.createElement("span");
    label.className = "compare-shared-label";
    label.textContent = artist;
    container.appendChild(label);
  });
}

// Result/limit states show a rule under the title and drop the consent copy;
// idle/loading/error show the consent copy instead.
function setJointRoastHasOutput(hasOutput) {
  var card = document.getElementById("compareJointRoast");
  if (card) card.classList.toggle("has-output", hasOutput);
  toggle("jointRoastConsent", !hasOutput);
}

function resetJointRoast() {
  lastJointRoastText = "";
  toggle("jointRoastBody", true);
  toggle("jointRoastLoading", false);
  toggle("jointRoastResult", false);
  toggle("jointRoastActions", false);
  toggle("jointRoastError", false);
  setJointRoastHasOutput(false);
  var btn = document.getElementById("generateRoastBtn");
  if (btn) btn.disabled = false;
}

function showJointRoastLimitReached(btn) {
  var resultEl = document.getElementById("jointRoastResult");
  resultEl.innerHTML =
    `<div class="roast-limit-hint">` +
    `<p class="roast-limit-hint-title">You've reached your roast limit!</p>` +
    `<p class="roast-limit-hint-body">You've officially broken our limit meter! It'll magically reset... eventually. Please try again soon.</p>` +
    `</div>`;
  setJointRoastHasOutput(true);
  toggle("jointRoastLoading", false);
  toggle("jointRoastResult", true);
  toggle("jointRoastActions", false);
  // Limit state keeps the (disabled) generate button visible under the hint.
  toggle("jointRoastBody", true);
  if (btn) {
    btn.disabled = true;
    btn.title = "You've used all 3 roasts";
  }
}

async function generateJointRoast() {
  if (!currentCompareData) return;

  if (window.analytics) window.analytics.trackCompareRoastClicked();

  var btn = document.getElementById("generateRoastBtn");
  if (btn) btn.disabled = true;
  toggle("jointRoastBody", false);
  toggle("jointRoastLoading", true);
  toggle("jointRoastResult", false);
  toggle("jointRoastActions", false);
  toggle("jointRoastError", false);
  setJointRoastHasOutput(false);

  try {
    var res = await fetch(API_BASE + "/compare/roast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user1: currentCompareData.user1.username,
        user2: currentCompareData.user2.username,
        compatibility_score: currentCompareData.compatibility_score || 0,
        shared_artists: currentCompareData.shared_artists || [],
        user1_top_artists: (currentCompareData.user1.top_3_artists || []).map(
          function (a) {
            return a.name;
          },
        ),
        user2_top_artists: (currentCompareData.user2.top_3_artists || []).map(
          function (a) {
            return a.name;
          },
        ),
        user1_scrobbles: currentCompareData.user1.total_scrobbles || 0,
        user2_scrobbles: currentCompareData.user2.total_scrobbles || 0,
      }),
    });

    if (res.status === 429) {
      showJointRoastLimitReached(btn);
      return;
    }

    if (!res.ok) {
      var detail = "";
      try {
        var err = await res.json();
        detail = err.detail || "";
      } catch (_) {}
      throw new Error(
        detail || "Roast generation failed. Please try again later.",
      );
    }

    var data = await res.json();
    if (
      typeof data.remaining === "number" &&
      data.remaining === 0 &&
      data.cached
    ) {
      showJointRoastLimitReached(btn);
      return;
    }

    var resultEl = document.getElementById("jointRoastResult");
    resultEl.textContent = data.roast;
    lastJointRoastText = data.roast;
    setJointRoastHasOutput(true);
    toggle("jointRoastLoading", false);
    toggle("jointRoastResult", true);
    toggle("jointRoastActions", true);
    if (window.analytics) window.analytics.trackCompareRoastGenerated();
  } catch (err) {
    console.error(err);
    var errorEl = document.getElementById("jointRoastError");
    errorEl.textContent = err.message || "Something went wrong.";
    toggle("jointRoastLoading", false);
    toggle("jointRoastError", true);
  }
}

async function fetchAndRender(user1, user2) {
  toggle("compareLoading", true);
  toggle("compareError", false);
  toggle("compareResults", false);
  toggle("compareExampleBubble", false);
  toggle("compareSupportLine", false);
  toggle("compareHow", false);
  toggle("compareRecent", false);

  try {
    const res = await fetch(
      `${API_BASE}/compare/${encodeURIComponent(user1)}/${encodeURIComponent(user2)}`,
    );

    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          "One or both users not found. Check the usernames and try again.",
        );
      }
      if (res.status === 503) {
        throw new Error("Last.fm isn't responding right now. Please try again later.");
      }
      throw new Error("Server error. Please try again later.");
    }

    const data = await res.json();

    // Update URL so the comparison is shareable
    const params = new URLSearchParams();
    params.set("user1", user1);
    params.set("user2", user2);
    window.history.pushState({}, "", `?${params.toString()}`);

    // Show results container
    toggle("compareResults", true);

    // Animate the compatibility score from 0 to target
    const scoreEl = document.getElementById("compareScoreValue");
    animateScore(scoreEl, data.compatibility_score || 0, 900);

    document.getElementById("compareScoreTagline").textContent =
      data.compatibility_tagline || "";

    // Render user cards
    const grid = document.getElementById("compareUsersGrid");
    grid.innerHTML = "";
    grid.appendChild(renderUserCard(data.user1, "You"));

    const divider = document.createElement("div");
    divider.className = "compare-users-divider";
    const vsBadge = document.createElement("span");
    vsBadge.className = "compare-users-vs";
    vsBadge.textContent = "VS";
    divider.appendChild(vsBadge);
    grid.appendChild(divider);

    grid.appendChild(renderUserCard(data.user2, "Them"));

    // Render shared artists
    renderSharedArtists(data.shared_artists);

    // Store compare data for joint roast
    currentCompareData = data;

    // Reset joint roast card
    resetJointRoast();

    if (window.analytics)
      window.analytics.trackCompareCompleted(data.compatibility_score || 0);
  } catch (err) {
    console.error(err);
    if (window.analytics) window.analytics.trackCompareFailed();
    const errorEl = document.getElementById("compareError");
    errorEl.textContent = err.message || "Failed to compare profiles";
    toggle("compareError", true);
    toggle("compareExampleBubble", true);
    toggle("compareSupportLine", true);
  } finally {
    toggle("compareLoading", false);
  }
}

// ─── Init ──────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  const user1Input = document.getElementById("user1Input");
  const user2Input = document.getElementById("user2Input");
  const compareBtn = document.getElementById("compareBtn");

  function doCompare() {
    const u1 = user1Input.value.trim();
    const u2 = user2Input.value.trim();
    if (!u1 || !u2) {
      showToast("Fill in both usernames first");
      return;
    }
    if (window.analytics) window.analytics.trackCompareClicked();
    fetchAndRender(u1, u2);
  }

  compareBtn.addEventListener("click", doCompare);

  user1Input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doCompare();
  });
  user2Input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doCompare();
  });

  initSampleRoasts();

  // Generate joint roast button (and "Share" on the result state)
  const generateRoastBtn = document.getElementById("generateRoastBtn");
  if (generateRoastBtn) {
    generateRoastBtn.addEventListener("click", generateJointRoast);
  }
  const shareJointRoastBtn = document.getElementById("shareJointRoastBtn");
  if (shareJointRoastBtn) {
    shareJointRoastBtn.addEventListener("click", shareJointRoastCard);
  }

  // Recent roasts strip: auto-marquee with reduced-motion fallback
  const recentGrid = document.getElementById("compareRecentGrid");
  const fadeLeft = document.getElementById("compareFadeLeft");
  const fadeRight = document.getElementById("compareFadeRight");

  if (recentGrid && fadeLeft && fadeRight) {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    if (!prefersReducedMotion && recentGrid.parentElement) {
      // Duplicate cards for seamless loop
      const cards = Array.from(
        recentGrid.querySelectorAll(".compare-recent-card"),
      );
      cards.forEach((card) => {
        recentGrid.appendChild(card.cloneNode(true));
      });
      recentGrid.parentElement.classList.add("is-marquee");
    } else {
      const updateFades = () => {
        const atStart = recentGrid.scrollLeft <= 4;
        const atEnd =
          recentGrid.scrollLeft + recentGrid.clientWidth >=
          recentGrid.scrollWidth - 4;
        fadeLeft.style.opacity = atStart ? "0" : "1";
        fadeRight.style.opacity = atEnd ? "0" : "1";
      };
      recentGrid.addEventListener("scroll", updateFades, { passive: true });
      window.addEventListener("resize", updateFades);
      updateFades();
    }
  }

  // Auto-load if both users are in the URL
  const { user1, user2 } = getUsersFromURL();
  if (user1 && user2) {
    user1Input.value = user1;
    user2Input.value = user2;
    fetchAndRender(user1, user2);
  }
});


// ─── Shareable joint roast card ────────────────────────────────
// Client-side 1080×1080 PNG, same visual recipe as the solo card in app.js
// (ink background, brand-red avatar rings, Georgia quote mark). Kept
// self-contained because compare.html doesn't load app.js.

const JOINT_CARD_SIZE = 1080;
const JOINT_CARD_INK = "#181d26";
const JOINT_CARD_BRAND_RED = "#e8503a";
const JOINT_CARD_ACH_ACCENT = "#d9291c";

function jointLoadImage(src, crossOrigin) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

function jointDrawImageCover(ctx, img, x, y, w, h) {
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx, sy, sw, sh;
  if (imgRatio > boxRatio) {
    sh = img.height;
    sw = sh * boxRatio;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    sw = img.width;
    sh = sw / boxRatio;
    sx = 0;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function jointWrapText(ctx, text, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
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

// Joint roasts run longer than solo ones, so the quote gets a taller budget
// and shrinks step by step until it fits.
function jointFitText(ctx, text, maxWidth, maxHeight) {
  let fontSize = 38;
  const minFontSize = 20;
  let lines, lineHeight;
  do {
    ctx.font = `400 ${fontSize}px "DM Sans", sans-serif`;
    lines = jointWrapText(ctx, text, maxWidth);
    lineHeight = fontSize * 1.35;
    if (lines.length * lineHeight <= maxHeight || fontSize <= minFontSize)
      break;
    fontSize -= 2;
  } while (true);
  return { fontSize, lines, lineHeight };
}

async function drawJointAvatar(ctx, user, cx, cy, r) {
  let img = null;
  if (user.profile_image) {
    try {
      img = await jointLoadImage(user.profile_image, "anonymous");
    } catch (_) {
      img = null;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (img) {
    jointDrawImageCover(ctx, img, cx - r, cy - r, r * 2, r * 2);
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.15)";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = '600 60px "DM Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((user.username || "?").charAt(0).toUpperCase(), cx, cy);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = JOINT_CARD_BRAND_RED;
  ctx.stroke();
}

async function buildJointShareCardCanvas(data, roastText) {
  const size = JOINT_CARD_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const centerX = size / 2;

  ctx.fillStyle = JOINT_CARD_INK;
  ctx.fillRect(0, 0, size, size);

  // ── Brand row ──
  try {
    const logo = await jointLoadImage("/assets/icon-180.png");
    ctx.drawImage(logo, 96, 64, 30, 30);
  } catch (err) {
    console.error(err);
  }
  ctx.fillStyle = "#ffffff";
  ctx.font = '500 20px "DM Sans", sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("tastecheck.me", 136, 79);

  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = '500 14px "DM Sans", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText("JOINT ROAST", size - 96, 79);

  // ── Two avatars + "vs" ──
  const avatarY = 240;
  const avatarR = 72;
  const avatarOffset = 190;
  const leftX = centerX - avatarOffset;
  const rightX = centerX + avatarOffset;
  await drawJointAvatar(ctx, data.user1, leftX, avatarY, avatarR);
  await drawJointAvatar(ctx, data.user2, rightX, avatarY, avatarR);

  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = "italic 400 40px Georgia, 'Times New Roman', serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("vs", centerX, avatarY);

  const nameY = avatarY + avatarR + 42;
  ctx.fillStyle = "#ffffff";
  ctx.font = '500 30px "DM Sans", sans-serif';
  ctx.fillText(data.user1.username || "", leftX, nameY, 300);
  ctx.fillText(data.user2.username || "", rightX, nameY, 300);

  // ── Compatibility pill ──
  const pillText = `${Math.round(data.compatibility_score || 0)}% compatible`;
  ctx.font = '500 18px "DM Sans", sans-serif';
  const pillW = ctx.measureText(pillText).width + 44;
  const pillR = 18;
  const pillY = nameY + 62;
  ctx.fillStyle = JOINT_CARD_BRAND_RED;
  ctx.beginPath();
  ctx.roundRect(centerX - pillW / 2, pillY - pillR, pillW, pillR * 2, pillR);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(pillText, centerX, pillY);

  // ── Roast quote ──
  const quoteTop = pillY + 130;
  ctx.font = "600 100px Georgia, 'Times New Roman', serif";
  ctx.fillStyle = JOINT_CARD_ACH_ACCENT;
  ctx.globalAlpha = 0.9;
  ctx.textBaseline = "alphabetic";
  ctx.fillText("“", centerX, quoteTop);
  ctx.globalAlpha = 1;

  const { fontSize, lines, lineHeight } = jointFitText(
    ctx,
    roastText,
    860,
    260,
  );
  ctx.fillStyle = "#ffffff";
  ctx.font = `400 ${fontSize}px "DM Sans", sans-serif`;
  ctx.textBaseline = "middle";
  let lineY = quoteTop + 50;
  for (const line of lines) {
    ctx.fillText(line, centerX, lineY);
    lineY += lineHeight;
  }

  // ── Stats row (flows from the quote, not anchored to the bottom) ──
  const statsY = lineY + 40;
  const sharedCount = (data.shared_artists || []).length;
  const stats = [
    [Number(data.user1.total_scrobbles || 0).toLocaleString(), `${data.user1.username} scrobbles`],
    [String(sharedCount), "Shared artists"],
    [Number(data.user2.total_scrobbles || 0).toLocaleString(), `${data.user2.username} scrobbles`],
  ];
  const statGap = 260;
  const statsStartX = centerX - statGap;
  stats.forEach((stat, i) => {
    const x = statsStartX + i * statGap;
    const maxW = statGap - 24;
    ctx.font = '600 26px "DM Sans", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(stat[0], x, statsY, maxW);
    ctx.font = '500 13px "DM Sans", sans-serif';
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fillText(stat[1].toUpperCase(), x, statsY + 34, maxW);

    if (i > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.2)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - statGap / 2, statsY - 20);
      ctx.lineTo(x - statGap / 2, statsY + 20);
      ctx.stroke();
    }
  });

  // ── Footer ──
  const footerY = statsY + 100;
  ctx.font = '400 16px "DM Sans", sans-serif';
  ctx.textAlign = "left";
  const prefix = "Compare yours at ";
  const brand = "tastecheck.me";
  const prefixW = ctx.measureText(prefix).width;
  const startX = centerX - (prefixW + ctx.measureText(brand).width) / 2;
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fillText(prefix, startX, footerY);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(brand, startX + prefixW, footerY);

  return canvas;
}

async function shareJointRoastCard() {
  if (!lastJointRoastText || !currentCompareData) return;

  const shareBtn = document.getElementById("shareJointRoastBtn");
  const originalLabel = shareBtn ? shareBtn.innerHTML : "";
  if (shareBtn) {
    shareBtn.disabled = true;
    shareBtn.textContent = "Generating…";
  }

  try {
    const canvas = await buildJointShareCardCanvas(
      currentCompareData,
      lastJointRoastText,
    );
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Canvas export failed"))),
        "image/png",
      );
    });
    const u1 = currentCompareData.user1.username;
    const u2 = currentCompareData.user2.username;
    const file = new File([blob], `tastecheck-${u1}-vs-${u2}-roast.png`, {
      type: "image/png",
    });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "Our tastecheck.me joint roast",
        text: "We just got roasted together on tastecheck.me — compare yours:",
      });
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    if (shareBtn) {
      shareBtn.disabled = false;
      shareBtn.innerHTML = originalLabel;
    }
  } catch (err) {
    if (shareBtn) {
      shareBtn.disabled = false;
      shareBtn.innerHTML = originalLabel;
    }
    if (err && err.name === "AbortError") return; // user closed the share sheet
    console.error(err);
    showToast("Couldn't generate the share image.");
  }
}
