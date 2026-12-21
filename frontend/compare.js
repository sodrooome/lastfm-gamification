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

// ─── Matchup renderer ──────────────────────────────────────────

function avatarHtml(user, cls) {
  const initial = escapeHtml((user.username || "?")[0].toUpperCase());
  // Initial sits underneath; the image covers it when it loads (and removes
  // itself if Last.fm's CDN fails).
  const img = user.profile_image
    ? `<img src="${escapeHtml(user.profile_image)}" alt="" onerror="this.remove()" />`
    : "";
  return `<span class="av ${cls}"><span>${initial}</span>${img}</span>`;
}

function renderMatchupUser(id, user, label, cls) {
  document.getElementById(id).innerHTML =
    avatarHtml(user, cls) +
    `<span class="matchup-name">${escapeHtml(user.username)}</span>` +
    `<span class="mono-label">${label}</span>`;
}

function topArtistsOf(user) {
  if (user.top_3_artists && user.top_3_artists.length)
    return user.top_3_artists.map((a) => a.name);
  return user.top_artist ? [user.top_artist] : [];
}

function renderTape(u1, u2) {
  const no = (i) => `<small>${String(i + 1).padStart(2, "0")}</small>`;
  const left = topArtistsOf(u1)
    .map((n, i) => `<li>${escapeHtml(n)} ${no(i)}</li>`)
    .join("");
  const right = topArtistsOf(u2)
    .map((n, i) => `<li>${no(i)} ${escapeHtml(n)}</li>`)
    .join("");
  document.getElementById("compareUsersGrid").innerHTML = `
    <div class="tape-row is-boxed">
      <span class="tape-num tape-left">${Number(u1.total_scrobbles || 0).toLocaleString()}</span>
      <span class="tape-label">SCROBBLES</span>
      <span class="tape-num">${Number(u2.total_scrobbles || 0).toLocaleString()}</span>
    </div>
    <div class="tape-row is-top">
      <ol class="tape-list tape-left">${left || "<li>Unknown</li>"}</ol>
      <span class="tape-label">TOP ARTISTS</span>
      <ol class="tape-list">${right || "<li>Unknown</li>"}</ol>
    </div>`;
}

// ─── Joint roast ────────────────────────────────────────────────

var currentCompareData = null;
var lastJointRoastText = "";

function renderSharedArtists(artists) {
  const container = document.getElementById("compareSharedLabels");
  const title = document.getElementById("compareSharedTitle");
  container.innerHTML = "";

  if (!artists || artists.length === 0) {
    title.textContent = "Zero artists in common.";
    container.innerHTML =
      `<div class="setlist-empty"><span class="quote-mark" aria-hidden="true">“</span>` +
      `<p>Yeah, your compatibility score makes total sense. Your top artists wouldn't even recognize each other in a room. It's giving main character vs. background extra energy.</p></div>`;
    return;
  }

  title.innerHTML = `<em>${artists.length}</em> artist${artists.length === 1 ? "" : "s"} in common.`;
  const list = document.createElement("ul");
  list.className = "setlist-chips";
  artists.forEach(function (artist) {
    const li = document.createElement("li");
    li.className = "setlist-chip";
    li.textContent = artist;
    list.appendChild(li);
  });
  container.appendChild(list);
}

// Idle card (button / loading / error) vs. the dark result card.
function showJointRoastDone(done) {
  toggle("jointRoastIdle", !done);
  toggle("jointRoastDone", done);
}

function resetJointRoast() {
  lastJointRoastText = "";
  showJointRoastDone(false);
  toggle("jointRoastBody", true);
  toggle("jointRoastLoading", false);
  toggle("jointRoastActions", false);
  toggle("jointRoastError", false);
  var btn = document.getElementById("generateRoastBtn");
  if (btn) {
    btn.disabled = false;
    btn.title = "";
  }
}

function showJointRoastLimitReached(btn) {
  var errorEl = document.getElementById("jointRoastError");
  errorEl.textContent =
    "You've reached your roast limit! It'll magically reset... eventually. Please try again soon.";
  showJointRoastDone(false);
  toggle("jointRoastLoading", false);
  toggle("jointRoastError", true);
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
  toggle("jointRoastActions", false);
  toggle("jointRoastError", false);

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

    var u1 = currentCompareData.user1;
    var u2 = currentCompareData.user2;
    document.getElementById("jointRoastResult").textContent = data.roast;
    document.getElementById("jointAvatars").innerHTML =
      avatarHtml(u1, "av-accent") + avatarHtml(u2, "av-light");
    document.getElementById("jointPairChip").textContent =
      `${u1.username} × ${u2.username}`;
    lastJointRoastText = data.roast;
    toggle("jointRoastLoading", false);
    toggle("jointRoastActions", true);
    showJointRoastDone(true);
    if (window.analytics) window.analytics.trackCompareRoastGenerated();
  } catch (err) {
    console.error(err);
    var errorEl = document.getElementById("jointRoastError");
    errorEl.textContent = err.message || "Something went wrong.";
    toggle("jointRoastLoading", false);
    toggle("jointRoastBody", true);
    if (btn) btn.disabled = false;
    toggle("jointRoastError", true);
  }
}

async function fetchAndRender(user1, user2) {
  toggle("compareLoading", true);
  toggle("compareError", false);
  toggle("compareResults", false);
  document.body.classList.add("has-results");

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

    // Matchup header + tale of the tape
    renderMatchupUser("matchupUser1", data.user1, "You", "av-accent");
    renderMatchupUser("matchupUser2", data.user2, "Them", "av-light");
    renderTape(data.user1, data.user2);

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
    document.body.classList.remove("has-results");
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

  // Recent roasts strip: duplicate cards for a seamless CSS marquee;
  // reduced-motion users get a plain horizontal scroller instead.
  const recentGrid = document.getElementById("compareRecentGrid");
  if (
    recentGrid &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    Array.from(recentGrid.children).forEach((card) => {
      const clone = card.cloneNode(true);
      clone.setAttribute("aria-hidden", "true");
      recentGrid.appendChild(clone);
    });
    recentGrid.parentElement.classList.add("is-marquee");
  }

  // Auto-load if both users are in the URL
  const { user1, user2 } = getUsersFromURL();
  if (user1 && user2) {
    user1Input.value = user1;
    user2Input.value = user2;
    fetchAndRender(user1, user2);
  }
});


// ─── Shareable joint roast card (drawn with share-card.js) ─────

async function buildJointShareCardCanvas(data, roastText) {
  const { canvas, ctx } = await scStartCard("Joint roast");
  const cx = SC.size / 2;
  const leftX = cx - 190;
  const rightX = cx + 190;

  await scAvatar(ctx, data.user1, leftX, 240, 72);
  await scAvatar(ctx, data.user2, rightX, 240, 72);
  ctx.fillStyle = SC.muted;
  ctx.font = `500 22px ${SC.mono}`;
  ctx.letterSpacing = "4px";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("VS", cx, 240);
  ctx.letterSpacing = "0px";

  scName(ctx, data.user1.username, leftX, 366, 320, 38);
  scName(ctx, data.user2.username, rightX, 366, 320, 38);
  scChip(ctx, `${Math.round(data.compatibility_score || 0)}% compatible`, cx, 424);

  const quoteEnd = scQuote(ctx, roastText, 474, 260);

  const statsY = quoteEnd + 56;
  scStats(
    ctx,
    [
      [Number(data.user1.total_scrobbles || 0).toLocaleString(), `${data.user1.username}`],
      [String((data.shared_artists || []).length), "Shared artists"],
      [Number(data.user2.total_scrobbles || 0).toLocaleString(), `${data.user2.username}`],
    ],
    statsY,
    260,
  );
  scFooter(ctx, "Compare yours at ", statsY + 120);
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
    const canvas = await buildJointShareCardCanvas(currentCompareData, lastJointRoastText);
    const u1 = currentCompareData.user1.username;
    const u2 = currentCompareData.user2.username;
    await scShareCanvas(
      canvas,
      `tastecheck-${u1}-vs-${u2}-roast.png`,
      "Our tastecheck.me joint roast",
      "We just got roasted together on tastecheck.me. Compare yours:",
    );
  } catch (err) {
    console.error(err);
    showToast("Couldn't generate the share image.");
  } finally {
    if (shareBtn) {
      shareBtn.disabled = false;
      shareBtn.innerHTML = originalLabel;
    }
  }
}
