import httpx
from config import LASTFM_API_KEY, LASTFM_BASE_URL

# Connecting to Last.fm can take 2-3s on a slow network path, close to httpx's
# 5s default, so give it explicit headroom: 10s to connect, 15s overall.
LASTFM_TIMEOUT = httpx.Timeout(15.0, connect=10.0)


async def fetch_user_information(username: str):
    params = {
        "method": "user.getinfo",
        "user": username,
        "api_key": LASTFM_API_KEY,
        "format": "json",
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)
        return response.json()


async def fetch_user_top_artists(username: str, period: str = "overall"):
    params = {
        "method": "user.gettopartists",
        "user": username,
        "period": period,
        "api_key": LASTFM_API_KEY,
        "format": "json",
        "page": 1,
        "limit": 5,
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)
        return response.json()


async def fetch_user_top_artists_12month(username: str, limit=50):
    params = {
        "method": "user.gettopartists",
        "user": username,
        "period": "12month",
        "api_key": LASTFM_API_KEY,
        "format": "json",
        "page": 1,
        "limit": limit,
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)
        data = response.json()
        return [
            artist["name"] for artist in data.get("topartists", {}).get("artist", [])
        ]


async def fetch_user_top_artists_with_playcount(
    username: str, period: str = "12month", limit: int = 50
):
    """Top artists for a period with their play counts, for the roast prompt.

    "12month" is Last.fm's rolling past-365-days window. Returns a list of
    {"name": str, "playcount": int}, ranked; an empty list when the user has
    no plays in that window. Returns None when Last.fm errors (e.g. a private
    profile), so callers can tell "no data" apart from "no listening".
    """
    params = {
        "method": "user.gettopartists",
        "user": username,
        "period": period,
        "api_key": LASTFM_API_KEY,
        "format": "json",
        "page": 1,
        "limit": limit,
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)

    data = response.json()
    if response.status_code != 200 or "error" in data:
        return None

    artists = []
    for artist in data.get("topartists", {}).get("artist", []):
        try:
            playcount = int(artist.get("playcount", 0))
        except (TypeError, ValueError):
            playcount = 0
        artists.append({"name": artist.get("name", ""), "playcount": playcount})
    return artists


async def fetch_user_recent_tracks(username: str):
    params = {
        "method": "user.getrecenttracks",
        # 200 is Last.fm's max page size for this endpoint; below 100 the
        # "100+ scrobbles today" daily achievement could never trigger.
        "limit": 200,
        "user": username,
        "api_key": LASTFM_API_KEY,
        "format": "json",
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)

    data = response.json()

    if response.status_code != 200 or "error" in data:
        # handle a cases where a particular users thrown 403,
        # possibly the user's listening info is private or something else
        return None
    return data


async def fetch_user_all_top_artists(username: str, limit=10000):
    artists = set()
    page = 1
    first_page_data = None

    while len(artists) < limit:
        params = {
            "method": "user.gettopartists",
            "user": username,
            "limit": 1000,
            "page": page,
            "api_key": LASTFM_API_KEY,
            "format": "json",
        }

        async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
            response = await client.get(url=LASTFM_BASE_URL, params=params)
            data = response.json()

            artist_lists = data["topartists"]["artist"]

        if page == 1:
            first_page_data = data

        if not artist_lists:
            break

        for artist in artist_lists:
            artists.add(artist["name"])

        page += 1

    return artists, first_page_data


async def fetch_user_friends(username: str):
    params = {
        "method": "user.getfriends",
        "user": username,
        "api_key": LASTFM_API_KEY,
        "format": "json",
        "limit": 1,
    }

    async with httpx.AsyncClient(timeout=LASTFM_TIMEOUT) as client:
        response = await client.get(url=LASTFM_BASE_URL, params=params)
        data = response.json()

        return data
