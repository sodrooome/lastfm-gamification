import logging
from fastapi import APIRouter, HTTPException
from wrapped.journey import get_journey

logger = logging.getLogger(__name__)
router = APIRouter()


@router.get("/wrapped/2026/{username}")
async def get_wrapped(username: str):
    try:
        return await get_journey(username)
    except HTTPException:
        raise
    except Exception:
        logger.exception(
            f"Unexpected error while building 2026 Wrapped for: {username}",
            extra={"endpoint": f"/wrapped/2026/{username}", "username": username},
        )
        raise HTTPException(status_code=500, detail="Internal server error")
