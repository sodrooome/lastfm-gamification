/// <reference path="./achievements-data.js" />

let currentUsername = null;
let currentProfileData = null;

// ─── Roast loading animation ───
const ROAST_STATUS_MESSAGES = [
  "Analyzing your scrobbles…",
  "Judging your taste in music…",
  "Consulting with music elitist…",
  "Finding your most embarrassing track…",
  "Calculating how much time you've wasted…",
  "Preparing the roast…",
];

var roastProgressInterval = null;
var roastStatusInterval = null;
var roastStatusIdx = 0;

// ─── Hero example bubble ───
const SOCIAL_PROOF_SEARCHED = 350;
const SOCIAL_PROOF_ROASTED = 230;

// A real casual roast, used with the listener's permission. The hero card
// alternates it with each savage one below.
const HERO_CASUAL =
  "With 143k scrobbles and 11 years logged, you abandoned your 6,294-play Arctic Monkeys phase so hard they tumbled to #11 while The Dillinger Escape Plan took the crown.";
const HERO_SAVAGE = [
  {
    text: "5,909 scrobbles in over two years? That’s barely 8 songs a day. Did you just discover music last week? DAY6 as your top artist with only 662 unique artists screams \"stuck in a K-hole,\" not \"explorer.\" Your \"loved ones\" are probably just your mom.",
  },
  {
    text: "30,000 scrobbles in 2.5 years, mostly Slipknot? You're not \"obsessive,\" you're a sonic masochist. 431 unique artists? That's not exploring, that's barely dipping a toe outside your angsty comfort zone. And with three friends, I'm guessing they're all just as committed to their nü-metal induced hearing loss.",
  },
  {
    text: "34,752 scrobbles in 13 years are a testament to chronic underachievement, averaging a pathetic 7 songs daily. Counterparts as your top artist isn't a personality, it's a beige wall. You have \"Obsessive Listener\" and \"Explorer\" achievements, yet only 750 unique artists? That's not exploring, that's just circling the same five blocks",
  },
];

function startRoastLoadingAnimation() {
  var loadingFill = document.getElementById("roastLoadingFill");
  var loadingStatus = document.getElementById("roastLoadingStatus");
  if (!loadingFill || !loadingStatus) return;

  loadingFill.style.width = "0%";
  roastStatusIdx = 0;
  loadingStatus.textContent = ROAST_STATUS_MESSAGES[0];

  var progress = 0;
  roastProgressInterval = setInterval(function () {
    progress += 2;
    if (progress >= 80) {
      clearInterval(roastProgressInterval);
      progress = 80;
    }
    loadingFill.style.width = progress + "%";
  }, 60);

  roastStatusInterval = setInterval(function () {
    roastStatusIdx = (roastStatusIdx + 1) % ROAST_STATUS_MESSAGES.length;
    loadingStatus.textContent = ROAST_STATUS_MESSAGES[roastStatusIdx];
  }, 800);
}

function stopRoastLoadingAnimation() {
  clearInterval(roastProgressInterval);
  clearInterval(roastStatusInterval);
  var loadingFill = document.getElementById("roastLoadingFill");
  if (loadingFill) loadingFill.style.width = "100%";
}

// ─── Helpers ───────────────────────────────────────────────────

function getUsernameFromURL() {
  const params = new URLSearchParams(window.location.search);
  return params.get("user");
}

function toggle(id, show) {
  document.getElementById(id).classList.toggle("d-none", !show);
}

function showError(msg) {
  const el = document.getElementById("error");
  el.innerText = msg;
  toggle("error", true);
}

function showUserNotFound(username) {
  document.getElementById("unfGhostName").textContent = username;
  document.getElementById("unfTitleName").textContent = username;
  toggle("userNotFound", true);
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

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ─── View switching ────────────────────────────────────────────

function showDashboard() {
  document.getElementById("landingView").classList.add("d-none");
  document.getElementById("dashboardView").classList.remove("d-none");
}

// ─── Entry points ──────────────────────────────────────────────

// Called by the landing "View Profile" button
async function loadUser(usernameParam) {
  const usernameInput = document.getElementById("usernameInput");
  const username = usernameParam || usernameInput.value.trim();
  if (!username) {
    showToast("Enter your Last.fm username first");
    return;
  }

  // Transition to dashboard shell, sync nav input
  showDashboard();
  document.getElementById("usernameInputDash").value = username;

  await _fetchAndRender(username);
}

// Called by the dashboard nav "View" button
async function loadUserFromDash() {
  const val = document.getElementById("usernameInputDash").value.trim();
  if (!val) {
    showToast("Enter your Last.fm username first");
    return;
  }

  // Keep landing input in sync (for URL-based reload)
  document.getElementById("usernameInput").value = val;

  await _fetchAndRender(val);
}

// ─── Core fetch + render ───────────────────────────────────────

async function _fetchAndRender(username) {
  toggle("loading", true);
  toggle("profile", false);
  toggle("error", false);
  toggle("userNotFound", false);

  try {
    const res = await fetch(`${API_BASE}/user/${username}`);

    if (!res.ok) {
      if (res.status === 404) {
        if (window.analytics) window.analytics.trackProfileSearched(false);
        showUserNotFound(username);
        return;
      }
      if (res.status === 503) {
        showError("Last.fm isn't responding right now. Please try again later.");
        return;
      }
      throw new Error("Server error");
    }

    const data = await res.json();

    if (window.analytics) window.analytics.trackProfileSearched(true);

    currentUsername = username;
    currentProfileData = data;
    renderProfile(data);
    const params = new URLSearchParams(window.location.search);
    params.set("user", username);
    window.history.pushState({}, "", `?${params.toString()}`);
  } catch (err) {
    console.error(err);
    showError("Failed to load user");
  } finally {
    toggle("loading", false);
  }
}

// ─── Profile renderer ──────────────────────────────────────────

function renderProfile(data) {
  toggle("profile", true);

  // ── Avatar ──
  document.getElementById("avatar").src =
    data.profile_image ||
    "https://lastfm.freetls.fastly.net/i/u/avatar170s/818148bf682d429dc215c1705eb27b98.png";

  // ── Last.fm plan (gold ring, badge and timeline row) ──
  document.querySelector(".id-card").classList.toggle("is-pro", !!data.is_pro);
  toggle("proBadge", !!data.is_pro);
  document.getElementById("planLabel").innerText = data.is_pro ? "Pro" : "Free";

  // ── Username ──
  document.getElementById("username").innerText = data.username;
  document.getElementById("statsTitle").innerText = "Listening stats";

  // ── Level ──
  document.getElementById("level").innerText = `Level ${data.level}`;
  document.getElementById("statsProgress").innerText =
    data.level === 10
      ? "Max level"
      : `${Math.round(data.progress_pct)}% to Lv ${data.level + 1}`;

  document.getElementById("progressFill").style.width = `${data.progress_pct}%`;
  document.getElementById("progressLabel").innerText =
    `${data.current_xp} / ${data.max_xp} XP`;

  // ── Scrobbles + top artist ──
  const scrobblesFormatted = Number(data.total_scrobbles).toLocaleString();
  document.getElementById("statScrobbles").innerText = scrobblesFormatted;

  document.getElementById("statTopArtist").innerText = data.top_artist;
  // Last.fm sends the string "None" when no country is set
  document.getElementById("statCountry").innerText =
    data.country && data.country !== "None" ? data.country : "-";

  document.getElementById("statAvgListen").innerText = Math.round(
    data.average_listen,
  );

  // ── Joined date ──
  if (data.joined_date) {
    const date = new Date(data.joined_date * 1000);
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const formatted = `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
    document.getElementById("joinedDate").innerText = formatted;
  } else {
    document.getElementById("joinedDate").innerText = "";
  }

  // ── "Data fetched" timestamp ──
  const timestamp = data.last_active_play;
  if (timestamp) {
    const playedDate = new Date(timestamp * 1000);

    const formattedDate = playedDate.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    document.getElementById("fetchedDate").innerText = `${formattedDate}`;
  } else {
    // When last_active_play is NULL, user is currently (maybe) listening to a song
    document.getElementById("fetchedDate").innerText = "Now Playing";
  }

  // ── Achievements ──
  const daily = data.achievements.filter((a) => a.type === "daily");
  const lifetime = data.achievements.filter((a) => a.type === "lifetime");

  const lifetimeUnlocked = lifetime.filter((a) => a.unlocked).length;
  document.getElementById("statAchievements").innerText = lifetimeUnlocked;
  document.getElementById("lifetimeTotal").innerText = lifetime.length;
  const bar = document.getElementById("lifetimeBar");
  bar.style.setProperty("--segs", lifetime.length || 1);
  bar.innerHTML = lifetime
    .map((_, i) => `<span${i < lifetimeUnlocked ? ' class="on"' : ""}></span>`)
    .join("");
  document.getElementById("dailyCount").innerText =
    `${daily.filter((a) => a.unlocked).length} / ${daily.length}`;
  document.getElementById("statFriends").innerText = data.friend_count;

  renderDailyAchievements(daily);
  // Show "Start Scrobbling" CTA only when every daily achievement is locked
  const allDailyLocked = daily.length > 0 && daily.every((a) => !a.unlocked);
  toggle("dailyScrobbleCta", allDailyLocked);
  if (!window._dailyScrobbleCtaBound) {
    window._dailyScrobbleCtaBound = true;
    document
      .getElementById("dailyScrobbleCta")
      ?.addEventListener("click", () => {
        if (window.analytics) window.analytics.trackStartScrobblingClicked();
      });
  }
  renderLifetimeAchievements(lifetime);

  // ── How-it-works link ──
  const howLink = document.getElementById("dashHowLink");
  if (howLink) {
    howLink.href = "how-to.html?user=" + encodeURIComponent(data.username);
  }
}

const ACHIEVEMENT_ICONS = {
  "Welcome to the Club, Folks!": "fa-solid fa-door-open",
  "A New Journey Ahead": "fa-solid fa-route",
  "Obsessive Listener, Huh": "fa-solid fa-headphones",
  "Even AI Can't Stop Me": "fa-solid fa-robot",
  "No Life? Pure Life": "fa-solid fa-infinity",
  "Your Loved Ones": "fa-solid fa-heart",
  Explorer: "fa-solid fa-compass",
  "How About Touch Some Grass?": "fa-solid fa-seedling",
  "Are You an Elitist or Identity Crisis?": "fa-solid fa-mask",
  LGTM: "fa-solid fa-circle-check",
  "Spotify Wasn't Even Born Yet": "fa-solid fa-hourglass-half",
  "The Completion": "fa-solid fa-clipboard-check",
  "Scrobble of the Day": "fa-solid fa-sun",
  "Having Fun with Yourself?": "fa-solid fa-repeat",
  "How about Take a Break": "fa-solid fa-pause",
};

function achievementIcon(name) {
  const iconClass = ACHIEVEMENT_ICONS[name];
  if (!iconClass) return null;
  return `<i class="${iconClass}" aria-hidden="true"></i>`;
}

// ─── Achievement renderers ─────────────────────────────────────

const LOCK_SVG =
  '<svg class="ach-row-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" role="img" aria-label="Locked"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>';

function _achIconHtml(a) {
  return (
    a.icon ||
    achievementIcon(a.name) ||
    `<i class="fa-solid fa-star" aria-hidden="true"></i>`
  );
}

// Compact row (daily list + "still locked" grid).
function _achRow(a, no) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `ach-row ${a.unlocked ? "is-unlocked" : "is-locked"}`;
  btn.setAttribute("aria-haspopup", "dialog");
  btn.innerHTML = `${_achIconHtml(a)}<span class="ach-row-name">${escapeHtml(a.name)}</span>${a.unlocked ? "" : LOCK_SVG}`;
  btn.addEventListener("click", () => openAchievementModal(a, btn, no));
  return btn;
}

function renderDailyAchievements(list) {
  const container = document.getElementById("dailyAchievements");
  container.innerHTML = "";
  list.forEach((a, i) => container.appendChild(_achRow(a, i + 1)));
  if (list.length === 0)
    container.innerHTML = `<p class="small">No daily achievements.</p>`;
}

// Unlocked → big accent tiles; locked → compact rows under "Still locked".
function renderLifetimeAchievements(list) {
  const unlockedEl = document.getElementById("achievements");
  const lockedEl = document.getElementById("achievementsLocked");
  unlockedEl.innerHTML = "";
  lockedEl.innerHTML = "";

  let lockedCount = 0;
  list.forEach((a, i) => {
    const no = i + 1;
    if (!a.unlocked) {
      lockedCount++;
      lockedEl.appendChild(_achRow(a, no));
      return;
    }
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "ach-tile";
    tile.setAttribute("aria-haspopup", "dialog");
    tile.innerHTML = `
      <span class="badge-card-top">
        <span class="badge-icon">${_achIconHtml(a)}</span>
        <span class="badge-no">${String(no).padStart(2, "0")}</span>
      </span>
      <h3>${escapeHtml(a.name)}</h3>`;
    tile.addEventListener("click", () => openAchievementModal(a, tile, no));
    unlockedEl.appendChild(tile);
  });

  document.getElementById("lockedLabel").textContent =
    `Still locked · ${lockedCount}`;
  toggle("lockedBlock", lockedCount > 0);
}

// ─── Achievement detail dialog (mobile: bottom sheet, desktop: modal) ───

const ACH_DIALOG = document.getElementById("achievementModal");
const ACH_DIALOG_TITLE = document.getElementById("achievementModalTitle");
const ACH_DIALOG_REQ = ACH_DIALOG.querySelector(".ach-dialog-requirement");
const ACH_DIALOG_DATE = ACH_DIALOG.querySelector(".ach-dialog-date");
const ACH_DIALOG_STATUS = ACH_DIALOG.querySelector("[data-status-chip]");
const ACH_DIALOG_ICON = document.getElementById("achModalIcon");
const ACH_DIALOG_REQ_LABEL = document.getElementById("achReqLabel");
const ACH_DIALOG_XP = document.getElementById("achModalXp");
const ACH_DIALOG_FOOT = document.getElementById("achModalFoot");
const ACH_DIALOG_CLOSE_BTN = ACH_DIALOG.querySelector(".ach-dialog-close");

// Two-tier locked tease: default phrase for locked lifetime achievements,
// with bespoke overrides for the two near-impossible tier achievements.
const ACHIEVEMENT_LOCKED_TEASE = {
  "No Life? Pure Life": "This wasn't a phase, it was a pilgrimage.",
  LGTM: "Good luck with that.",
  "Spotify Wasn't Even Born Yet":
    "You were here before Spotify had a business plan.",
  "Are You an Elitist or Identity Crisis?":
    "Your algorithm has given up trying to categorize you.",
  "The Completion": "You did the bare minimum. We're still proud of you.",
  "Scrobble of the Day": "Come on, just one song won't hurt",
  "Having Fun with Yourself?": "Somebody's avoiding their group chat.",
  "How about Take a Break": "Tutorial: Locate grass. Touch grass. Remain quiet",
};
const DEFAULT_LOCKED_TEASE = "Do you think you can make it?";

let achDialogReturnFocus = null;

function openAchievementModal(ach, triggerEl, no) {
  if (window.analytics)
    window.analytics.trackAchievementDialogOpened(
      ach.name,
      ach.type,
      ach.unlocked,
    );
  const description =
    (typeof ACHIEVEMENT_DESCRIPTIONS !== "undefined" &&
      ACHIEVEMENT_DESCRIPTIONS[ach.name]) ||
    "Requirement details unavailable.";

  ACH_DIALOG_TITLE.textContent = ach.name;
  ACH_DIALOG_REQ.textContent = description;

  const isDaily = ach.type === "daily";
  const typeLabel = isDaily ? "Daily · resets each day" : "Lifetime";
  ACH_DIALOG.classList.toggle("is-unlocked", !!ach.unlocked);
  ACH_DIALOG_ICON.innerHTML = _achIconHtml(ach);
  ACH_DIALOG_ICON.classList.toggle("is-locked", !ach.unlocked);
  ACH_DIALOG_STATUS.innerHTML = ach.unlocked
    ? `<span class="mono-label">${isDaily ? "Daily" : "Lifetime"}${no ? ` · No.${String(no).padStart(2, "0")}` : ""}</span>`
    : `<span class="chip">Locked</span><span class="chip">${typeLabel}</span>`;
  ACH_DIALOG_REQ_LABEL.textContent = ach.unlocked
    ? "How you earned it"
    : "How to unlock";

  // Daily achievements grant 0 XP (backend calculate_xp skips type "daily").
  ACH_DIALOG_XP.textContent = isDaily
    ? ""
    : ach.unlocked
      ? "+150 XP earned"
      : "+150 XP on unlock";
  ACH_DIALOG_XP.classList.toggle("d-none", isDaily);
  const lifetime = (currentProfileData?.achievements || []).filter(
    (a) => a.type === "lifetime",
  );
  ACH_DIALOG_FOOT.innerHTML =
    ach.unlocked && !isDaily && lifetime.length
      ? `${lifetime.filter((a) => a.unlocked).length} of ${lifetime.length} collected`
      : !ach.unlocked && isDaily
        ? `<a class="text-link" href="https://www.last.fm/about/trackmymusic" target="_blank" rel="noopener noreferrer">Start scrobbling</a>`
        : "";

  if (ach.unlocked && ach.unlocked_date) {
    const d = new Date(ach.unlocked_date);
    ACH_DIALOG_DATE.textContent = !isNaN(d)
      ? d.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : "";
  } else if (ach.unlocked) {
    ACH_DIALOG_DATE.textContent = "";
  } else {
    // Locked: two-tier tease, bespoke phrase for the absurd-tier achievements,
    // default aspirational phrase for everything else.
    ACH_DIALOG_DATE.textContent =
      ACHIEVEMENT_LOCKED_TEASE[ach.name] || DEFAULT_LOCKED_TEASE;
  }

  achDialogReturnFocus = triggerEl || null;
  if (!ACH_DIALOG.open) ACH_DIALOG.showModal();
}

function closeAchievementModal() {
  if (ACH_DIALOG.open) ACH_DIALOG.close();
}

ACH_DIALOG_CLOSE_BTN.addEventListener("click", closeAchievementModal);

ACH_DIALOG.addEventListener("click", (e) => {
  if (e.target === ACH_DIALOG) closeAchievementModal();
});

ACH_DIALOG.addEventListener("close", () => {
  if (
    achDialogReturnFocus &&
    typeof achDialogReturnFocus.focus === "function"
  ) {
    achDialogReturnFocus.focus();
    achDialogReturnFocus = null;
  }
});

// ─── Keyboard support ──────────────────────────────────────────

function _bindEnter(inputId, handler) {
  const el = document.getElementById(inputId);
  if (el)
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handler();
    });
}

// ─── Roast Me — consent + result dialogs ───────────────────────

let _roastConsentBound = false;
let _roastResultBound = false;
let lastRoastText = null;
let selectedRoastTone = "casual";

function _selectRoastTone(tone) {
  selectedRoastTone = tone;
  const cards = { casual: "toneCardCasual", savage: "toneCardSavage" };
  for (const [cardTone, id] of Object.entries(cards)) {
    const card = document.getElementById(id);
    if (!card) continue;
    const isSelected = cardTone === tone;
    card.classList.toggle("is-selected", isSelected);
    card.setAttribute("aria-checked", String(isSelected));
  }
}

function openRoastConsent() {
  if (!currentUsername) return;
  const dialog = document.getElementById("roastConsentDialog");
  if (!dialog) return;

  if (!_roastConsentBound) {
    _roastConsentBound = true;
    const closeBtn = dialog.querySelector(".ach-dialog-close");
    if (closeBtn) closeBtn.addEventListener("click", () => dialog.close());
    const cancelBtn = document.getElementById("roastConsentCancel");
    if (cancelBtn) cancelBtn.addEventListener("click", () => dialog.close());
    const confirmBtn = document.getElementById("roastConsentConfirm");
    if (confirmBtn) confirmBtn.addEventListener("click", confirmRoast);
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    document
      .getElementById("toneCardCasual")
      ?.addEventListener("click", () => _selectRoastTone("casual"));
    document
      .getElementById("toneCardSavage")
      ?.addEventListener("click", () => _selectRoastTone("savage"));
  }

  if (!dialog.open) dialog.showModal();
}

// Reflects `remaining` (roasts left today) in the result dialog's status
// chip and keeps the Retake button in sync — same "X left" chip recipe as
// the achievement dialog's status pill, same disabled state as the main
// Roast Me button once exhausted.
function updateRoastRemainingUI(remaining) {
  const chip = document.getElementById("roastRemainingChip");
  const retakeBtn = document.getElementById("roastResultRetake");
  if (!chip || !retakeBtn || typeof remaining !== "number") return;

  const exhausted = remaining <= 0;
  chip.textContent = exhausted
    ? "Roast limit reached"
    : `${remaining} roast${remaining === 1 ? "" : "s"} left today`;
  chip.classList.toggle("is-exhausted", exhausted);
  toggle("roastRemainingChip", true);

  toggle("roastResultRetake", true);
  retakeBtn.disabled = exhausted;
  retakeBtn.title = exhausted ? "You've used all 3 roasts" : "";
}

async function confirmRoast() {
  const consentDialog = document.getElementById("roastConsentDialog");
  if (consentDialog && consentDialog.open) consentDialog.close();

  const loadingDialog = document.getElementById("roastLoadingDialog");
  const resultDialog = document.getElementById("roastResultDialog");
  if (resultDialog && resultDialog.open) resultDialog.close();
  const resultText = document.getElementById("roastResultText");
  const closeBtn = document.getElementById("roastResultClose");
  const shareBtn = document.getElementById("roastResultShare");
  const retakeBtn = document.getElementById("roastResultRetake");
  if (!resultDialog || !resultText || !closeBtn) return;

  if (!_roastResultBound) {
    _roastResultBound = true;
    closeBtn.addEventListener("click", () => resultDialog.close());
    resultDialog.addEventListener("click", (e) => {
      if (e.target === resultDialog) resultDialog.close();
    });
    if (shareBtn) shareBtn.addEventListener("click", shareRoastCard);
    // Retake re-rolls the same tone without re-showing consent — the user
    // already consented once this session.
    if (retakeBtn) retakeBtn.addEventListener("click", confirmRoast);
  }

  const toneLabel = selectedRoastTone === "savage" ? "Savage" : "Casual";
  document.getElementById("roastToneChip").textContent = toneLabel;
  document.getElementById("roastLoadingTone").textContent = `${toneLabel} mode`;

  resultText.textContent = "Roasting…";
  closeBtn.disabled = true;
  lastRoastText = null;
  toggle("roastResultShare", false);
  toggle("roastRemainingChip", false);
  toggle("roastResultRetake", false);
  if (!loadingDialog.open) loadingDialog.showModal();
  startRoastLoadingAnimation();

  const roastButton = document.getElementById("roastButton");

  try {
    const res = await fetch(
      `${API_BASE}/roast/${encodeURIComponent(currentUsername)}?consent=true&tone=${selectedRoastTone}`,
    );

    stopRoastLoadingAnimation();

    if (res.status === 200) {
      const data = await res.json();
      if (
        typeof data.remaining === "number" &&
        data.remaining === 0 &&
        data.cached
      ) {
        resultText.innerHTML =
          `<div class="roast-limit-hint">` +
          `<p class="roast-limit-hint-title">You've reached your roast limit!</p>` +
          `<p class="roast-limit-hint-body">You've officially broken our limit meter! It'll magically reset... eventually. Please try again soon.</p>` +
          `</div>`;
        if (roastButton) {
          roastButton.disabled = true;
          roastButton.classList.add("is-limit-reached");
          roastButton.title = "You've used all 3 roasts";
        }
        updateRoastRemainingUI(0);
      } else {
        resultText.textContent = data.roast;
        lastRoastText = data.roast;
        toggle("roastResultShare", true);
        updateRoastRemainingUI(data.remaining);
      }
    } else if (res.status === 429) {
      resultText.innerHTML =
        `<div class="roast-limit-hint">` +
        `<p class="roast-limit-hint-title">You've reached your roast limit!</p>` +
        `<p class="roast-limit-hint-body">You've officially broken our limit meter! It'll magically reset... eventually. Please try again soon.</p>` +
        `</div>`;
      if (roastButton) {
        roastButton.disabled = true;
        roastButton.classList.add("is-limit-reached");
        roastButton.title = "You've used all 3 roasts";
      }
      updateRoastRemainingUI(0);
    } else if (res.status === 400) {
      resultText.textContent = "Consent required, please try again";
    } else {
      // 503 is shared by an AI outage and a Last.fm outage; the backend's
      // detail says which one it was.
      let detail = "";
      try {
        detail = (await res.json()).detail || "";
      } catch (_) {}
      resultText.textContent = detail.startsWith("Last.fm")
        ? "Last.fm isn't responding right now. Please try again later."
        : "Couldn't roast you right now, the AI is busy. Please try again later.";
    }

    loadingDialog.close();
    if (!resultDialog.open) resultDialog.showModal();
  } catch (err) {
    stopRoastLoadingAnimation();
    resultText.textContent =
      "Couldn't roast you right now, the AI is busy. Please try again later.";
    loadingDialog.close();
    if (!resultDialog.open) resultDialog.showModal();
  } finally {
    closeBtn.disabled = false;
  }
}

// ─── Share Card (client-side canvas export, drawn with share-card.js) ───

async function buildShareCardCanvas(profileData, roastText) {
  const { canvas, ctx } = await scStartCard("Roast");
  const cx = SC.size / 2;

  await scAvatar(ctx, profileData, cx, 250, 80);
  scName(ctx, profileData.username, cx, 390, 820, 52);
  scChip(ctx, `Level ${profileData.level}`, cx, 450);

  const quoteEnd = scQuote(ctx, roastText, 500, 210);

  const statsY = quoteEnd + 56;
  scStats(
    ctx,
    [
      [Number(profileData.total_scrobbles).toLocaleString(), "Scrobbles"],
      [profileData.top_artist || "Unknown", "Top artist"],
      [`${Math.round(profileData.average_listen)}/day`, "Avg listens"],
    ],
    statsY,
    240,
  );
  scSegBar(ctx, profileData.progress_pct, statsY + 92);
  scFooter(ctx, "Get roasted at ", statsY + 150);
  return canvas;
}

async function shareRoastCard() {
  if (!lastRoastText || !currentProfileData) return;

  const shareBtn = document.getElementById("roastResultShare");
  const originalLabel = shareBtn ? shareBtn.innerHTML : "";
  if (shareBtn) {
    shareBtn.disabled = true;
    shareBtn.textContent = "Generating…";
  }

  try {
    const canvas = await buildShareCardCanvas(currentProfileData, lastRoastText);
    await scShareCanvas(
      canvas,
      `tastecheck-${currentUsername}-roast.png`,
      "My tastecheck.me roast",
      "I just got roasted on tastecheck.me. Check yours:",
    );
    if (shareBtn) shareBtn.innerHTML = originalLabel;
  } catch (err) {
    console.error(err);
    if (shareBtn) {
      shareBtn.textContent = "Couldn't generate image";
      setTimeout(() => {
        shareBtn.innerHTML = originalLabel;
      }, 2000);
    }
  } finally {
    if (shareBtn) shareBtn.disabled = false;
  }
}

// ─── Init ──────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  _bindEnter("usernameInput", () => loadUser());
  _bindEnter("usernameInputDash", loadUserFromDash);
  document
    .getElementById("usernameSubmit")
    ?.addEventListener("click", () => loadUser());

  const roastButton = document.getElementById("roastButton");
  if (roastButton) {
    roastButton.addEventListener("click", () => {
      if (window.analytics) window.analytics.trackRoastMeClicked();
      openRoastConsent();
    });
  }

  const username = getUsernameFromURL();
  if (username) {
    document.getElementById("usernameInput").value = username;
    // Jump straight to dashboard if arriving via URL
    loadUser(username);
  }

  // ─── Back/forward navigation ───
  // pushState in _fetchAndRender updates the URL but doesn't trigger a
  // re-render on its own — listen for popstate so Back/Forward actually
  // switches the displayed profile (or returns to the landing view).
  window.addEventListener("popstate", () => {
    const urlUsername = getUsernameFromURL();
    if (urlUsername) {
      if (urlUsername === currentUsername) return;
      document.getElementById("usernameInput").value = urlUsername;
      document.getElementById("usernameInputDash").value = urlUsername;
      showDashboard();
      _fetchAndRender(urlUsername);
    } else {
      document.getElementById("landingView").classList.remove("d-none");
      document.getElementById("dashboardView").classList.add("d-none");
      currentUsername = null;
      currentProfileData = null;
    }
  });

  // ─── Example bubble rotation ───
  (function initExampleBubble() {
    var bubble = document.getElementById("example-bubble");
    var textEl = document.getElementById("example-text");
    if (!bubble || !textEl) return;

    var pills = document.querySelectorAll("#exampleHeat .heat-pill");

    // Casual, savage, casual, savage… so an odd index is always savage.
    // Every roast is rendered up front and stacked in one grid cell (see
    // .sample-text), so only the active one is visible.
    var quotes = HERO_SAVAGE.flatMap(function (ex) {
      return [HERO_CASUAL, ex.text];
    }).map(function (text) {
      var el = document.createElement("span");
      el.textContent = text;
      textEl.appendChild(el);
      return el;
    });

    var idx = 0;
    var intervalId = null;
    var ROTATE_MS = 7000;
    var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function show(i) {
      idx = i;
      quotes.forEach(function (el, n) {
        el.classList.toggle("is-active", n === i);
      });
      pills.forEach(function (el, n) {
        el.setAttribute("aria-pressed", String(n === i % 2));
      });
      bubble.classList.toggle("is-savage", i % 2 === 1);
    }

    function stop() {
      clearInterval(intervalId);
    }
    function start() {
      stop(); // hover and focus can both ask for a start
      if (still) return;
      intervalId = setInterval(function () {
        show((idx + 1) % quotes.length);
      }, ROTATE_MS);
    }

    show(0);
    start();

    // Picking a heat shows that tone's roast.
    pills.forEach(function (el, n) {
      el.addEventListener("click", function () {
        show(idx - (idx % 2) + n);
      });
    });
    bubble.addEventListener("mouseenter", stop);
    bubble.addEventListener("mouseleave", start);
    bubble.addEventListener("focusin", stop);
    bubble.addEventListener("focusout", start);
  })();

  // ─── Social proof stats ───
  (function initSocialProof() {
    var searchedEl = document.getElementById("statProofSearched");
    var roastedEl = document.getElementById("statProofRoasted");
    // One arcade tile per digit plus a coral "+" tile; screen readers get
    // the plain number instead of the separate tiles. Each digit tile is a
    // slot-machine reel: a strip of 0-9 twice, then up to the final digit,
    // which the CSS scrolls to (--n) once .is-rolled is added below.
    function renderScore(el, value) {
      if (!el) return;
      var text = value + "+";
      el.replaceChildren();
      text.split("").forEach(function (ch, i) {
        var tile = document.createElement("span");
        tile.setAttribute("aria-hidden", "true");
        if (ch === "+") {
          tile.className = "score-tile is-plus";
          tile.textContent = ch;
        } else {
          var d = Number(ch);
          var reel = document.createElement("span");
          reel.className = "score-reel";
          reel.textContent = "01234567890123456789" + "0123456789".slice(0, d + 1);
          tile.className = "score-tile";
          tile.style.setProperty("--n", 20 + d);
          tile.style.setProperty("--i", i);
          tile.appendChild(reel);
        }
        el.appendChild(tile);
      });
      var sr = document.createElement("span");
      sr.className = "sr-only";
      sr.textContent = text;
      el.appendChild(sr);
    }
    renderScore(searchedEl, SOCIAL_PROOF_SEARCHED);
    renderScore(roastedEl, SOCIAL_PROOF_ROASTED);
    // Wait a frame so the reels start at 0 before they spin.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        document.querySelectorAll(".score-row").forEach(function (row) {
          row.classList.add("is-rolled");
        });
      });
    });
  })();
});
