"""Collects and summarizes one listener's year.

Last.fm budget per listener: 1 profile + 3 charts + 4 quarters + 1 first track
+ 4 for last year + up to MAX_TAGGED_ARTISTS tag lookups, so 33 small requests at
most. Finished journeys and artist tags are cached in memory (single process, like
llm.py).
"""

import asyncio
import logging
import time
import httpx
from contextvars import ContextVar
from datetime import datetime, timezone
from fastapi import HTTPException
from config import LASTFM_API_KEY, LASTFM_BASE_URL
from helpers import LASTFM_UNAVAILABLE_DETAIL, raise_if_lastfm_unavailable, safe_int
from lastfm import LASTFM_TIMEOUT
from wrapped.countries import (
    COUNTRIES,
    COUNTRY_TAGS,
    country_from_tags,
    normalize_tag,
)

logger = logging.getLogger(__name__)

YEAR = 2026
CHART_LIMIT = 50  # top artists / albums / tracks: never ask Last.fm for more
MAX_TAGGED_ARTISTS = 20  # one request each, so this is the main cost driver
TAG_BUDGET_SECONDS = 12  # go on with whatever tags arrived by then
CACHE_TTL_SECONDS = 6 * 60 * 60
CACHE_MAX_ENTRIES = 500
TAG_CACHE_MAX_ENTRIES = 5000

# Shared by every visitor, so a busy day can't flood Last.fm.
_lastfm_slots = asyncio.Semaphore(4)
_journeys: dict[str, tuple[float, dict]] = {}
_in_flight: dict[str, asyncio.Task] = {}
_artist_tags: dict[str, list[tuple[str, int]]] = {}
# Last.fm calls of the journey being built, for its summary log line. Every journey
# builds in its own task, so each one sees its own counts.
_calls: ContextVar[dict] = ContextVar("wrapped_calls")

NOT_GENRES = {
    "seen-live",
    "female-vocalists",
    "female-vocalist",
    "male-vocalists",
    "favorites",
    "favourites",
    "favorite",
    "all",
    "love",
    "beautiful",
    "awesome",
    "cool",
    "spotify",
    "under-2000-listeners",
}
GENRE_ALIASES = {
    "hip hop": "hip-hop",
    "hiphop": "hip-hop",
    "kpop": "k-pop",
    "jpop": "j-pop",
    "rnb": "r&b",
    "electronica": "electronic",
    "post rock": "post-rock",
}


async def _call(client: httpx.AsyncClient, method: str, **params):
    """One Last.fm request. Returns None when it fails, so a slow or private
    endpoint costs the journey one chapter instead of the whole page."""
    query = {
        "method": method,
        "api_key": LASTFM_API_KEY,
        "format": "json",
        **params,
    }
    calls = _calls.get()
    try:
        async with _lastfm_slots:
            calls["sent"] += 1
            response = await client.get(LASTFM_BASE_URL, params=query)
        data = response.json()
    except (httpx.HTTPError, ValueError) as error:
        calls["failed"] += 1
        logger.warning(f"Wrapped: {method} failed ({type(error).__name__})")
        return None
    if not isinstance(data, dict) or "error" in data:
        calls["failed"] += 1
        code = data.get("error") if isinstance(data, dict) else "unknown"
        logger.warning(f"Wrapped: {method} returned error {code}")
        return None
    return data


def _as_list(value) -> list:
    # Last.fm sends a bare object instead of a list when there's one item
    if isinstance(value, list):
        return value
    return [value] if value else []


def _image(item: dict) -> str:
    images = [i.get("#text", "") for i in _as_list(item.get("image"))]
    return next((url for url in reversed(images) if url), "")


def _parse_chart(data: dict | None, kind: str) -> dict | None:
    if data is None:
        return None
    chart = data.get(f"top{kind}s", {})
    items = [
        {
            "name": item.get("name", ""),
            "artist": (item.get("artist") or {}).get("name", ""),
            "plays": safe_int(item.get("playcount")) or 0,
            "image": _image(item) if kind == "album" else "",
        }
        for item in _as_list(chart.get(kind))[:CHART_LIMIT]
    ]
    total = safe_int(chart.get("@attr", {}).get("total"))
    return {"total": len(items) if total is None else total, "items": items}


def _quarter_ranges() -> list[tuple[str, int, int]]:
    starts = [
        int(datetime(YEAR, month, 1, tzinfo=timezone.utc).timestamp())
        for month in (1, 4, 7, 10)
    ]
    starts.append(int(datetime(YEAR + 1, 1, 1, tzinfo=timezone.utc).timestamp()))
    labels = ("Jan to Mar", "Apr to Jun", "Jul to Sep", "Oct to Dec")
    return [(label, starts[i], starts[i + 1] - 1) for i, label in enumerate(labels)]


async def _fetch_quarters(client, username: str) -> list[dict] | None:
    """Scrobbles per quarter. limit=1 because only the total is needed."""
    ranges = _quarter_ranges()
    pages = await asyncio.gather(
        *(
            _call(
                client,
                "user.getrecenttracks",
                user=username,
                limit=1,
                **{"from": start, "to": end},
            )
            for _, start, end in ranges
        )
    )
    quarters = []
    for (label, start, end), page in zip(ranges, pages):
        total = safe_int(
            (page or {}).get("recenttracks", {}).get("@attr", {}).get("total")
        )
        if total is None:
            return None  # a partial year would show a wrong total
        quarters.append({"label": label, "plays": total, "start": start, "end": end})
    return quarters


async def _fetch_first_track(client, username: str, quarters) -> dict | None:
    """The year's first scrobble: the last one-item page of its first quarter."""
    quarter = next((q for q in quarters or [] if q["plays"]), None)
    if quarter is None:
        return None
    data = await _call(
        client,
        "user.getrecenttracks",
        user=username,
        limit=1,
        page=quarter["plays"],
        **{"from": quarter["start"], "to": quarter["end"]},
    )
    # skip the "now playing" track, which Last.fm puts on every page
    for track in _as_list((data or {}).get("recenttracks", {}).get("track")):
        played_at = safe_int((track.get("date") or {}).get("uts"))
        if played_at:
            return {
                "name": track.get("name", ""),
                "artist": (track.get("artist") or {}).get("#text", ""),
                "image": _image(track),
                "played_at": played_at,
            }
    return None


async def _fetch_last_year(client, username: str) -> dict | None:
    """Last year's scrobbles up to this same day, and its top 50s."""
    start = int(datetime(YEAR - 1, 1, 1, tzinfo=timezone.utc).timestamp())
    end = int(datetime(YEAR, 1, 1, tzinfo=timezone.utc).timestamp()) - 1
    # An unfinished year is only comparable with the same stretch of the last one.
    # Neither 2025 nor 2026 is a leap year, so that's exactly 365 days earlier.
    same_day = min(int(time.time()) - 365 * 24 * 60 * 60, end)
    page, *charts = await asyncio.gather(
        _call(
            client,
            "user.getrecenttracks",
            user=username,
            limit=1,
            **{"from": start, "to": same_day},
        ),
        # The top charts can't look at a past year, the weekly ones take any dates
        *(
            _call(
                client,
                f"user.getweekly{kind}chart",
                user=username,
                limit=CHART_LIMIT,
                **{"from": start, "to": end},
            )
            for kind in ("artist", "album", "track")
        ),
    )
    total = safe_int((page or {}).get("recenttracks", {}).get("@attr", {}).get("total"))
    if total is None or None in charts:
        return None
    artists, albums, tracks = (
        [
            item.get("name", "")
            for item in _as_list(data.get(f"weekly{kind}chart", {}).get(kind))
        ][:CHART_LIMIT]
        for data, kind in zip(charts, ("artist", "album", "track"))
    )
    return {
        "scrobbles": total,
        "artists": artists,
        "top_album": albums[0] if albums else "",
        "top_track": tracks[0] if tracks else "",
    }


def _compare_years(last: dict | None, scrobbles: dict | None, artists: dict):
    """None when there's nothing to compare, for example a first year on Last.fm."""
    if not last or not last["scrobbles"] or not scrobbles or not scrobbles["total"]:
        return None
    before = {name.lower() for name in last["artists"]}
    return {
        "year": YEAR - 1,
        "scrobbles": last["scrobbles"],
        "top_artist": last["artists"][0] if last["artists"] else "",
        "top_album": last["top_album"],
        "top_track": last["top_track"],
        "kept": sum(a["name"].lower() in before for a in artists["items"]),
        "checked": len(artists["items"]),
        "checked_before": len(last["artists"]),
    }


async def _fetch_tags(client, artist: str) -> None:
    data = await _call(client, "artist.gettoptags", artist=artist, autocorrect=1)
    if data is None:
        return
    if len(_artist_tags) >= TAG_CACHE_MAX_ENTRIES:
        _artist_tags.pop(next(iter(_artist_tags)))
    _artist_tags[artist.lower()] = [
        (tag.get("name", ""), safe_int(tag.get("count")) or 0)
        for tag in _as_list(data.get("toptags", {}).get("tag"))[:20]
    ]


async def _load_tags(client, artists: list[dict]) -> bool:
    """Fill the tag cache within the time budget. True when nothing is missing."""
    names = [a["name"] for a in artists if a["name"].lower() not in _artist_tags]
    if names:
        tasks = [asyncio.create_task(_fetch_tags(client, name)) for name in names]
        _, pending = await asyncio.wait(tasks, timeout=TAG_BUDGET_SECONDS)
        for task in pending:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return all(a["name"].lower() in _artist_tags for a in artists)


def _summarize_countries(artists: list[dict]) -> dict:
    found: dict[str, dict] = {}
    mapped = 0
    for artist in artists:
        tags = _artist_tags.get(artist["name"].lower(), [])
        code = country_from_tags([(normalize_tag(name), n) for name, n in tags])
        if code is None:
            continue
        mapped += 1
        name, lat, lon, _ = COUNTRIES[code]
        entry = found.setdefault(
            code,
            {
                "code": code,
                "name": name,
                "lat": lat,
                "lon": lon,
                "plays": 0,
                "artists": [],
            },
        )
        entry["plays"] += artist["plays"]
        entry["artists"].append(artist["name"])
    items = sorted(found.values(), key=lambda c: c["plays"], reverse=True)
    return {"items": items, "mapped": mapped, "checked": len(artists)}


def _summarize_genres(artists: list[dict]) -> list[dict]:
    """Tag weights scaled by plays, as a share of the top five."""
    scores: dict[str, float] = {}
    for artist in artists:
        for raw, weight in _artist_tags.get(artist["name"].lower(), []):
            tag = normalize_tag(raw)
            if (
                tag in NOT_GENRES
                or tag in COUNTRY_TAGS
                or tag == normalize_tag(artist["name"])
            ):
                continue
            genre = GENRE_ALIASES.get(raw.lower(), raw.lower())
            scores[genre] = scores.get(genre, 0) + weight * artist["plays"]
    top = sorted(scores.items(), key=lambda s: s[1], reverse=True)[:5]
    total = sum(score for _, score in top)
    if not total:
        return []
    return [{"name": n, "share": round(100 * score / total)} for n, score in top]


def _pick_title(
    artists: dict,
    tracks: dict | None,
    countries: dict,
    scrobbles: dict | None,
    last_year: dict | None,
) -> dict:
    """The name of the listener's constellation. First match wins."""
    items = artists["items"]
    top_50_plays = sum(a["plays"] for a in items) or 1
    top_track_plays = tracks["items"][0]["plays"] if tracks and tracks["items"] else 0
    if len(items) >= 5 and items[0]["plays"] / top_50_plays >= 0.25:
        return {
            "name": "The Devotee",
            "line": f"Many stars in the sky, and you kept steering by {items[0]['name'].rstrip('.')}.",
        }
    # From 500 scrobbles last year, so a barely used account doesn't count
    if (
        last_year
        and last_year["scrobbles"] >= 500
        and scrobbles["total"] >= 1.5 * last_year["scrobbles"]
    ):
        return {
            "name": "The Supernova",
            "line": "You burned far brighter than last year, and the whole sky noticed.",
        }
    if (
        last_year
        and min(last_year["checked"], last_year["checked_before"]) >= 30
        and last_year["kept"] <= last_year["checked"] * 0.2
    ):
        return {
            "name": "The Voyager",
            "line": "You left most of last year’s stars behind and steered by new ones.",
        }
    if len(countries["items"]) >= 7:
        return {
            "name": "The Cartographer",
            "line": "Your top artists cover more ground than most passports.",
        }
    if top_track_plays >= 100:
        return {
            "name": "The Orbiter",
            "line": "When a song has your attention, you circle it until it glows.",
        }
    if artists["total"] >= 500:
        return {
            "name": "The Wanderer",
            "line": "You rarely stayed in one place. There was always another artist.",
        }
    return {
        "name": "The Stargazer",
        "line": "You found your corner of the sky and got to know it well.",
    }


async def _build(username: str) -> tuple[dict, bool]:
    started = time.monotonic()
    calls = {"sent": 1, "failed": 0}  # the profile request below doesn't use _call()
    _calls.set(calls)
    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        # Not _call(): here the error code decides between a 404 and a 503.
        try:
            async with _lastfm_slots:
                response = await client.get(
                    LASTFM_BASE_URL,
                    params={
                        "method": "user.getinfo",
                        "user": username,
                        "api_key": LASTFM_API_KEY,
                        "format": "json",
                    },
                )
            info = response.json()
        except (httpx.HTTPError, ValueError):
            raise HTTPException(status_code=503, detail=LASTFM_UNAVAILABLE_DETAIL)
        raise_if_lastfm_unavailable(info)
        if info.get("error") == 6:
            raise HTTPException(
                status_code=404, detail="The requested user does not exist"
            )

        *charts, quarters, last = await asyncio.gather(
            *(
                _call(
                    client,
                    f"user.gettop{kind}s",
                    user=username,
                    period="12month",
                    limit=CHART_LIMIT,
                )
                for kind in ("artist", "album", "track")
            ),
            _fetch_quarters(client, username),
            _fetch_last_year(client, username),
        )
        artists, albums, tracks = (
            _parse_chart(data, kind)
            for data, kind in zip(charts, ("artist", "album", "track"))
        )
        if artists is None:
            raise HTTPException(status_code=503, detail=LASTFM_UNAVAILABLE_DETAIL)

        tagged = artists["items"][:MAX_TAGGED_ARTISTS]
        first_track, tags_complete = await asyncio.gather(
            _fetch_first_track(client, username, quarters),
            _load_tags(client, tagged),
        )

    countries = _summarize_countries(tagged)
    scrobbles = None
    if quarters is not None:
        scrobbles = {
            "total": sum(q["plays"] for q in quarters),
            "quarters": [{"label": q["label"], "plays": q["plays"]} for q in quarters],
        }
    last_year = _compare_years(last, scrobbles, artists)
    # The page shows five or six of each, so the rest of the top 50 stays here.
    journey = {
        "username": info["user"].get("name", username),
        "profile_image": _image(info["user"]),
        "year": YEAR,
        "first_track": first_track,
        "scrobbles": scrobbles,
        "artists": {**artists, "items": artists["items"][:5]},
        "albums": albums and {**albums, "items": albums["items"][:6]},
        "tracks": tracks and {**tracks, "items": tracks["items"][:5]},
        "countries": countries,
        "genres": _summarize_genres(tagged),
        "last_year": last_year,
        "title": _pick_title(artists, tracks, countries, scrobbles, last_year),
    }
    parts = {
        "albums": albums is not None,
        "tracks": tracks is not None,
        "quarters": quarters is not None,
        "last year": last is not None,
        "tags": tags_complete,
    }
    missing = [name for name, arrived in parts.items() if not arrived]
    # A lost first track doesn't stop the caching below, but it is worth knowing
    lost_first = first_track is None and scrobbles and scrobbles["total"]
    logger.info(
        f"Wrapped: built in {time.monotonic() - started:.1f}s, "
        f"{calls['sent']} calls, {calls['failed']} failed, "
        f"missing: {', '.join(missing + ['first track'] * bool(lost_first)) or 'nothing'}"
    )
    return journey, not missing


async def _build_and_cache(key: str, username: str) -> dict:
    journey, complete = await _build(username)
    if complete:  # don't pin a journey that lost chapters to a timeout
        if len(_journeys) >= CACHE_MAX_ENTRIES:
            _journeys.pop(next(iter(_journeys)))
        _journeys[key] = (time.monotonic(), journey)
    return journey


async def get_journey(username: str) -> dict:
    key = username.strip().lower()
    cached = _journeys.get(key)
    if cached and time.monotonic() - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]
    _journeys.pop(key, None)

    # Reloading while it builds joins the same work instead of starting again.
    task = _in_flight.get(key)
    if task is None:
        task = asyncio.create_task(_build_and_cache(key, username.strip()))
        _in_flight[key] = task
        task.add_done_callback(lambda _: _in_flight.pop(key, None))
    return await asyncio.shield(task)
