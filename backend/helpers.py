"""Small route helpers shared by the endpoints in main.py."""

import logging
from fastapi import HTTPException

logger = logging.getLogger(__name__)

# Last.fm error codes that mean the API itself (or our API key) can't serve
# requests right now, as opposed to a problem with the requested user:
# 8 operation failed, 11 service offline, 16 temporarily unavailable,
# 26 suspended API key, 29 rate limit exceeded, 33 Pro subscription required.
LASTFM_UNAVAILABLE_ERRORS = {8, 11, 16, 26, 29, 33}
LASTFM_UNAVAILABLE_DETAIL = "Last.fm is unavailable right now, try again later"


def raise_if_lastfm_unavailable(payload) -> None:
    """Turn an account-level Last.fm error into a 503 instead of letting it
    surface later as a KeyError (and a 500) on the next API call."""
    if isinstance(payload, dict) and payload.get("error") in LASTFM_UNAVAILABLE_ERRORS:
        logger.warning(
            f"Last.fm unavailable (error {payload.get('error')}): "
            f"{payload.get('message', '')}"
        )
        raise HTTPException(status_code=503, detail=LASTFM_UNAVAILABLE_DETAIL)


def safe_int(value) -> int | None:
    """Parse a Last.fm numeric string, returning None when it isn't one."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
