import time
import logging
import httpx
import config
from typing import Any, Awaitable, Callable
from exceptions import (
    RoastLimitExceededError,
    RoastNotConfiguredError,
    RoastServiceUnavailableError,
)

logger = logging.getLogger(__name__)

# roasting configuration model through OpenRouter services
ROAST_MODEL = "google/gemini-3.5-flash-lite"
ROAST_TEMPERATURE = 0.9
ROAST_MAX_TOKENS = 256
LLM_TIMEOUT_SECONDS = 30.0
ROAST_LIMIT_PER_USER = 3
JOINT_ROAST_MAX_TOKENS = 300
JOINT_ROAST_TEMPERATURE = 0.9

ROAST_SYSTEM_PROMPT = (
    "You're a ferocious, bone-dry roast comic tearing apart a Last.fm listener's "
    "music taste. Sarcasm is your weapon: fake praise that curdles mid-sentence, "
    "mock-sincere observations, and verdicts delivered like a disappointed judge. "
    "Be genuinely vicious — no compliment sandwich, no redemption at the end, no "
    "'but honestly, respect'. Every line should sting.\n\n"
    "Your material, in priority order:\n"
    "1. Their top artists from the past 365 days — who they actually are right "
    "now. Name at least two specific artists from that list and drag them: the "
    "guilty pleasures, the clichés, the embarrassing combinations, and any single "
    "artist hogging a ridiculous share of their plays.\n"
    "2. Their all-time top artist, cross-referenced with this year. Still on top? "
    "Mock them for being stuck in the same loop for years. Dropped out of this "
    "year's list? Mock them as a fair-weather fan who abandoned it.\n"
    "3. Their numbers as evidence (play counts, scrobbles, account age, daily "
    "average, friends, achievements) — use them to make the insult land, don't "
    "just recite them.\n\n"
    "Rules: ground every joke in the given data, no outside assumptions about the "
    "person. Attack the taste and the listening habits, never who they are: no "
    "slurs, harassment, body-shaming, medical or mental-health jokes, and no "
    "remarks about age, gender, sexuality, race, religion, nationality, "
    "appearance, or other protected traits. Mild comedic profanity is fine. At "
    "most one question mark. One paragraph, 2-4 sentences, under 350 characters. "
    "Reply with ONLY the roast — no reasoning, no preamble, no quotation marks, no "
    "explanation, nothing else."
)

CASUAL_ROAST_SYSTEM_PROMPT = (
    "You're a witty friend gently ribbing a Last.fm listener using their real "
    "listening stats. Keep it playful and lighthearted, teasing rather than mean. "
    "Lean on their top artists from the past 365 days (name at least one) and how "
    "they compare with their all-time top artist, and use their numbers "
    "(scrobbles, account age, achievements) for a fun, self-aware punchline — stay "
    "warm, never cutting.\n\n"
    "Rules: ground every joke in the given data, no outside assumptions. No slurs, "
    "harassment, body-shaming, medical jokes, or remarks about age, gender, appearance, "
    "or other protected traits. At most one question mark. One paragraph, under 300 "
    "characters. Reply with ONLY the roast — no reasoning, no preamble, no "
    "explanation, nothing else."
)

# How many of the past-year artists are listed in the prompt. Last.fm returns
# up to 50; all of them are sent so the model can pick the most roastable.
YEARLY_TOP_ARTISTS_IN_PROMPT = 50

_ROAST_CACHE: dict[str, dict[str, Any]] = {}
_ROAST_COUNTS: dict[str, int] = {}


def _format_play_count(playcount: Any) -> str:
    try:
        count = int(playcount)
    except (TypeError, ValueError):
        return ""
    return f"{count:,} play" + ("" if count == 1 else "s")


def _summarize_yearly_taste(
    yearly: list[dict[str, Any]], all_time_top: str | None
) -> list[str]:
    """Derived angles the model can roast without doing arithmetic itself:
    where the all-time favourite sits this year, and how lopsided the
    past-year listening is."""
    lines: list[str] = []

    if all_time_top and all_time_top != "Unknown":
        names = [a.get("name", "").casefold() for a in yearly]
        target = all_time_top.casefold()
        if target in names:
            rank = names.index(target) + 1
            if rank == 1:
                lines.append(
                    f"All-time top artist {all_time_top} is STILL their #1 this year"
                )
            else:
                lines.append(
                    f"All-time top artist {all_time_top} is only #{rank} this year"
                )
        else:
            lines.append(
                f"All-time top artist {all_time_top} didn't make this year's top "
                f"{len(yearly)}"
            )

    playcounts = []
    for artist in yearly:
        try:
            playcounts.append(max(0, int(artist.get("playcount", 0))))
        except (TypeError, ValueError):
            playcounts.append(0)
    total = sum(playcounts)
    if total > 0:
        top1_share = round(100 * playcounts[0] / total)
        lines.append(
            f"#1 artist this year ({yearly[0].get('name', 'Unknown')}) takes "
            f"{top1_share}% of the plays in this list"
        )
        if len(playcounts) >= 5:
            top5_share = round(100 * sum(playcounts[:5]) / total)
            lines.append(f"Top 5 artists take {top5_share}% of the plays in this list")

    return lines


def _format_user_prompt(ctx: dict[str, Any]) -> str:
    """Build a compact natural-language summary from the context dict."""
    parts: list[str] = []
    username = ctx.get("username", "this listener")
    parts.append(f"User: {username}")

    if "total_scrobbles" in ctx:
        parts.append(f"Total scrobbles: {ctx['total_scrobbles']}")
    if "top_artist" in ctx:
        plays = _format_play_count(ctx.get("top_artist_playcount"))
        suffix = f" ({plays})" if plays else ""
        parts.append(f"All-time top artist: {ctx['top_artist']}{suffix}")

    if "yearly_top_artists" in ctx:
        yearly = ctx["yearly_top_artists"]
        if yearly is None:
            parts.append("Top artists, past 365 days: unavailable")
        elif not yearly:
            parts.append(
                "Top artists, past 365 days: none — they've barely listened this year"
            )
        else:
            listed = yearly[:YEARLY_TOP_ARTISTS_IN_PROMPT]
            entries = []
            for rank, artist in enumerate(listed, start=1):
                plays = _format_play_count(artist.get("playcount"))
                name = artist.get("name", "Unknown")
                entries.append(
                    f"{rank}. {name} ({plays})" if plays else f"{rank}. {name}"
                )
            parts.append(
                f"Top {len(listed)} artists, past 365 days: " + "; ".join(entries)
            )
            parts.extend(_summarize_yearly_taste(listed, ctx.get("top_artist")))

    if "unique_artists_count" in ctx:
        parts.append(f"Unique artists (all time): {ctx['unique_artists_count']}")
    if "account_age_years" in ctx:
        age = ctx["account_age_years"]
        age_text = f"{age:.1f}" if isinstance(age, (int, float)) else str(age)
        parts.append(f"Account age: {age_text} years")
    if "average_listen_per_day" in ctx:
        parts.append(f"Average listens/day: {ctx['average_listen_per_day']}")
    if "friend_count" in ctx:
        parts.append(f"Friends: {ctx['friend_count']}")
    if "country" in ctx:
        parts.append(f"Country: {ctx['country']}")
    if "unlocked_achievements" in ctx:
        parts.append(f"Achievements unlocked: {ctx['unlocked_achievements']}")

    return "\n".join(parts)


_REASONING_MARKERS = (
    "we need to",
    "let's",
    "let us",
    "count characters",
    "example:",
    "must be",
    "use dry humor",
    "no slurs",
    "output only",
    "roast paragraph",
    "short paragraph",
    "around 200",
    "around 250",
    "around 300",
    "craft something",
    "make it a",
    "here is the roast",
    "here's the roast",
    "sure, here's",
    "sure thing",
    "the roast:",
    "i need to",
    "i should",
    "let me",
    "i'll write",
    "i will write",
    "thinking:",
    "step 1",
    "step 2",
    "first,",
    "next,",
    "finally,",
    "note:",
    "remember:",
    "instructions:",
    "constraints:",
    "could be something",
    "something like",
    "let's see",
    "paragraph could be",
    "let's craft",
    "now count",
    "let's count",
    "let me count",
    "i will count",
    "i'll count",
    "i count",
)


def _is_reasoning_line(line: str) -> bool:
    """Return True if the line looks like model reasoning / meta-commentary."""
    stripped = line.strip()
    if not stripped:
        return False
    lower = stripped.lower()
    # Reasoning markers only count at the START of a line — a roast that
    # happens to contain the phrase "no slurs" mid-sentence is still a roast.
    if any(lower.startswith(marker) for marker in _REASONING_MARKERS):
        return True
    # All-uppercase instruction-y lines
    letters = [c for c in stripped if c.isalpha()]
    if letters and all(c.isupper() for c in letters) and len(stripped) > 4:
        return True
    # Multiple question marks usually signals the model asking itself things
    if stripped.count("?") >= 2:
        return True
    # Single-token residue with no sentence punctuation: bare "String",
    # "Output", "Roast" type leaks from the JSON template
    if (
        " " not in stripped
        and len(stripped) < 10
        and not any(c in stripped for c in ".!?,")
    ):
        return True
    return False


def _clean_roast_output(raw_text: str) -> str:
    """Strip reasoning / thinking text from the raw LLM response.

    The free-tier model occasionally leaks its internal monologue before the
    actual roast. We discard any line that smells like planning or instruction
    and keep only the roast lines. If everything gets stripped, fall back to
    the last non-empty line of the original (the roast is usually at the end).
    The result is capped at 400 characters as a safety net.
    """
    if not raw_text:
        return ""

    lines = raw_text.splitlines()
    kept: list[str] = []
    for line in lines:
        # Try to salvage first: if a reasoning prefix is followed by the actual
        # roast on the same line, we want to keep the suffix.
        salvaged = _strip_reasoning_prefix(line)
        if salvaged != line:
            if salvaged.strip() and not _is_reasoning_line(salvaged):
                kept.append(salvaged)
            continue
        if _is_reasoning_line(line):
            continue
        kept.append(line)

    cleaned = "\n".join(kept).strip()

    if not cleaned:
        non_empty = [ln.strip() for ln in lines if ln.strip()]
        cleaned = non_empty[-1] if non_empty else ""

    cleaned = cleaned.strip()

    if len(cleaned) > 400:
        cleaned = cleaned[:400].rstrip()

    return cleaned


_REASONING_PREFIXES = (
    "paragraph could be something like:",
    "paragraph could be something like",
    "could be something like:",
    "could be something like",
    "roast:",
    "roast paragraph:",
    "the roast:",
    "here is the roast:",
    "here's the roast:",
    "sure, here's the roast:",
    "sure, here's a roast:",
    "sure, here is a roast:",
    "let's craft something like:",
    "let's craft something like",
    "let's craft something",
    "let's write something",
    "let me write something",
    "i'll write something",
    "i will write something",
    "let's see:",
    "let's see",
    "output:",
    "output only:",
    "result:",
    "answer:",
    "final:",
)


def _strip_reasoning_prefix(line: str) -> str:
    """If a line starts with a known reasoning preamble, return the suffix.

    Returns the original line unchanged when no prefix matches, so the caller
    can detect the no-op by identity comparison.
    """
    stripped = line.lstrip()
    lower = stripped.lower()
    for prefix in _REASONING_PREFIXES:
        if lower.startswith(prefix):
            return stripped[len(prefix) :].lstrip()
    return line


async def roast_listener(profile_context: dict[str, Any], tone: str = "savage") -> str:
    """Call OpenRouter chat completions and return roast text."""
    if not config.LLM_API_KEY:
        raise RoastNotConfiguredError("LLM_API_KEY is not configured")

    system_prompt = (
        CASUAL_ROAST_SYSTEM_PROMPT if tone == "casual" else ROAST_SYSTEM_PROMPT
    )
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": _format_user_prompt(profile_context)},
    ]

    headers = {
        "Authorization": f"Bearer {config.LLM_API_KEY}",
        "HTTP-Referer": "https://github.com/sodrooome/lastfm-achievements",
        "X-Title": "lastfm-achievements",
        "Content-Type": "application/json",
    }

    payload = {
        "model": ROAST_MODEL,
        "messages": messages,
        "temperature": ROAST_TEMPERATURE,
        "max_tokens": ROAST_MAX_TOKENS,
        "stream": False,
    }

    url = f"{config.OPENROUTER_BASE_URL}/chat/completions"

    async with httpx.AsyncClient(timeout=LLM_TIMEOUT_SECONDS) as client:
        try:
            response = await client.post(url, headers=headers, json=payload)
            logger.info(f"OpenRouter response status: {response.status_code}")
        except httpx.HTTPError as exc:
            raise RoastServiceUnavailableError(
                f"HTTP error calling OpenRouter: {exc}"
            ) from exc

    if response.status_code >= 400:
        raise RoastServiceUnavailableError(
            f"OpenRouter returned HTTP {response.status_code}"
        )

    try:
        data: dict[str, Any] = response.json()
    except Exception as exc:
        raise RoastServiceUnavailableError(f"Invalid JSON response: {exc}") from exc

    try:
        roast: str = data["choices"][0]["message"]["content"].strip()
    except (KeyError, IndexError, AttributeError) as exc:
        raise RoastServiceUnavailableError(f"Unexpected response shape: {exc}") from exc

    roast = _clean_roast_output(roast)

    return roast


async def get_or_cache_roast(
    username: str,
    context_builder: Callable[[], dict[str, Any]],
    listener: Callable[[dict[str, Any]], Awaitable[str]] | None = None,
) -> tuple[str, bool]:
    """Return roast for a user (or any other daily-limited roast key, e.g. a
    joint-roast pair key).

    First ROAST_LIMIT_PER_USER calls always hit the LLM (no cache serving)
    so the user gets 3 fresh roasts. The result of each call is cached. On
    the 4th+ call the cached result from the most-recent LLM call is returned
    and the button is disabled on the frontend.
    """
    listener = listener or roast_listener
    count = _ROAST_COUNTS.get(username, 0)

    if count >= ROAST_LIMIT_PER_USER:
        cached = _ROAST_CACHE.get(username)
        if cached:
            return cached["roast"], True
        raise RoastLimitExceededError(f"Roast limit exceeded for: {username}")

    roast = await listener(context_builder())
    _ROAST_COUNTS[username] = count + 1
    _ROAST_CACHE[username] = {"roast": roast, "generated_at": time.time()}
    return roast, False


def get_remaining_roasts(username: str) -> int:
    """Return the number of remaining roasts for a user."""
    return max(0, ROAST_LIMIT_PER_USER - _ROAST_COUNTS.get(username, 0))


JOINT_ROAST_SYSTEM_PROMPT = (
    "You're a savage, deadpan comedian delivering a joint roast comparing two "
    "people's Last.fm listening habits. Be genuinely cutting, not a soft compliment "
    "in disguise — land the punch, don't pull it. Dry and punchy, zero exclamation "
    "points, emoji, or hashtags.\n\n"
    "Structure (2-4 sentences, 50-80 words):\n"
    "1. Label each person's musical essence in one devastating phrase.\n"
    "2. Weaponize their compatibility score or shared/missing artists to mock their "
    "dynamic — total mismatch is a tragedy, identical taste is an uninspired echo chamber.\n"
    "3. Land a brutal, quotable closing verdict crowning the weaker taste.\n\n"
    "Rules: ground every joke in the given data, no outside assumptions. No slurs, "
    "harassment, body-shaming, medical jokes, or remarks about age, gender, appearance, "
    "or other protected traits. Mild comedic profanity is fine if it fits the tone. "
    "Reply with ONLY the raw roast text — no preamble, labels, quotation marks, or "
    "markdown."
)


def _format_joint_roast_prompt(ctx: dict[str, Any]) -> str:
    parts: list[str] = []
    parts.append(f"User A: {ctx.get('user1', 'Unknown')}")
    parts.append(f"User B: {ctx.get('user2', 'Unknown')}")
    parts.append(f"Compatibility score: {ctx.get('compatibility_score', 'N/A')}%")
    if ctx.get("shared_artists"):
        parts.append(f"Shared artists: {', '.join(ctx['shared_artists'])}")
    else:
        parts.append("Shared artists: none")
    parts.append(
        f"User A top artists: {', '.join(ctx.get('user1_top_artists', ['Unknown']))}"
    )
    parts.append(
        f"User B top artists: {', '.join(ctx.get('user2_top_artists', ['Unknown']))}"
    )
    parts.append(f"User A scrobbles: {ctx.get('user1_scrobbles', 'N/A')}")
    parts.append(f"User B scrobbles: {ctx.get('user2_scrobbles', 'N/A')}")
    if ctx.get("user1_account_age"):
        parts.append(f"User A account age: {ctx['user1_account_age']:.1f} years")
    if ctx.get("user2_account_age"):
        parts.append(f"User B account age: {ctx['user2_account_age']:.1f} years")
    return "\n".join(parts)


async def roast_joint_listener(ctx: dict[str, Any]) -> str:
    if not config.LLM_API_KEY:
        raise RoastNotConfiguredError("LLM_API_KEY is not configured")

    messages = [
        {"role": "system", "content": JOINT_ROAST_SYSTEM_PROMPT},
        {"role": "user", "content": _format_joint_roast_prompt(ctx)},
    ]

    headers = {
        "Authorization": f"Bearer {config.LLM_API_KEY}",
        "HTTP-Referer": "https://github.com/sodrooome/lastfm-achievements",
        "X-Title": "lastfm-achievements",
        "Content-Type": "application/json",
    }

    payload = {
        "model": ROAST_MODEL,
        "messages": messages,
        "temperature": JOINT_ROAST_TEMPERATURE,
        "max_tokens": JOINT_ROAST_MAX_TOKENS,
        "stream": False,
    }

    url = f"{config.OPENROUTER_BASE_URL}/chat/completions"

    async with httpx.AsyncClient(timeout=LLM_TIMEOUT_SECONDS) as client:
        try:
            response = await client.post(url, headers=headers, json=payload)
            logger.info(f"OpenRouter joint roast response: {response.status_code}")
        except httpx.HTTPError as exc:
            raise RoastServiceUnavailableError(
                f"HTTP error calling OpenRouter: {exc}"
            ) from exc

    if response.status_code >= 400:
        raise RoastServiceUnavailableError(
            f"OpenRouter returned HTTP {response.status_code}"
        )

    try:
        data: dict[str, Any] = response.json()
    except Exception as exc:
        raise RoastServiceUnavailableError(f"Invalid JSON response: {exc}") from exc

    try:
        roast: str = data["choices"][0]["message"]["content"].strip()
    except (KeyError, IndexError, AttributeError) as exc:
        raise RoastServiceUnavailableError(f"Unexpected response shape: {exc}") from exc

    roast = _clean_roast_output(roast)
    return roast
