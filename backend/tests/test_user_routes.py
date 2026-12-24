import pytest
from contextlib import ExitStack
from unittest.mock import AsyncMock, MagicMock, patch
from httpx import AsyncClient, ASGITransport
from main import (
    app,
    RoastNotConfiguredError,
    RoastLimitExceededError,
    RoastServiceUnavailableError,
)
from helpers import LASTFM_UNAVAILABLE_DETAIL, LASTFM_UNAVAILABLE_ERRORS


@pytest.fixture
def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    return AsyncClient(transport=transport, base_url="http://test")


def make_user_information(
    playcount: int = 1000, country: str = "Indonesia", registered_unixtime="1600000000"
) -> dict:
    return {
        "user": {
            "playcount": playcount,
            "country": country,
            "image": [
                {"size": "small", "#text": "small.jpg"},
                {"size": "large", "#text": "large.jpg"},
            ],
            "registered": {"unxtime": registered_unixtime},
        }
    }


def make_recent_tracks(is_now_playing: bool = False, uts="1690000000") -> dict:
    track = (
        {"date": {"uts": uts}} if is_now_playing else {"@attr": {"nowplaying": "true"}}
    )
    return {"recenttracks": {"track": [track]}}


TOP_ARTISTS_RESPONSE = {
    "topartists": {"artist": [{"name": "The Radio Dept", "playcount": "500"}]}
}


def make_lastfm_response(status_code: int = 200, json_data=None) -> MagicMock:
    response = MagicMock()
    response.status_code = status_code
    response.json.return_value = json_data or {}
    return response


def make_achievements(names: list[str]) -> list[dict]:
    return [{"name": n, "unlocked": True, "type": "lifetime"} for n in names]


class TestUserRoutesEndpoint:
    @pytest.mark.asyncio
    async def test_health_check_returns_ok(self, client):
        async with client as cli:
            response = await cli.get("/health")

        assert response.status_code == 200
        assert response.json()["status"] == "ok"

    @pytest.mark.asyncio
    async def test_readiness_check_returns_ready(self, client):
        mock_response = make_lastfm_response(status_code=200, json_data={})
        mock_httpx_client = AsyncMock()
        mock_httpx_client.get.return_value = mock_response
        mock_httpx_client.__aenter__.return_value = mock_httpx_client
        mock_httpx_client.__aexit__.return_value = False

        with patch("main.httpx.AsyncClient", return_value=mock_httpx_client):
            async with client as cli:
                response = await cli.get("/ready")

        resp_body = response.json()
        assert response.status_code == 200
        assert resp_body["status"] == "ready"
        assert resp_body["checks"]["lastfm_api"] is True

    @pytest.mark.asyncio
    async def test_readiness_check_returns_not_ready_on_upstream_failure(self, client):
        mock_response = make_lastfm_response(status_code=500)
        mock_httpx_client = AsyncMock()
        mock_httpx_client.get.return_value = mock_response
        mock_httpx_client.__aenter__.return_value = mock_httpx_client
        mock_httpx_client.__aexit__.return_value = False

        with patch("main.httpx.AsyncClient", return_value=mock_httpx_client):
            async with client as cli:
                response = await cli.get("/ready")

        assert response.status_code == 503
        assert response.json()["detail"]["checks"]["lastfm_api"] is False

    @pytest.mark.asyncio
    async def test_roast_user_not_found_returns_404(self, client):
        with patch(
            "main.fetch_user_information", new=AsyncMock(return_value={"error": 6})
        ):
            async with client as cli:
                response = await cli.get("/roast/ghost", params={"consent": True})

        assert response.status_code == 404

    @pytest.mark.asyncio
    async def test_roast_unexpected_exception_returns_500(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 500
        assert response.json()["detail"] == "Internal server error"

    @pytest.mark.asyncio
    async def test_compare_second_user_not_found_returns_404(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=[make_user_information(), {"error": 6}]),
        ):
            async with client as cli:
                response = await cli.get("/compare/ryan/ghost")

        assert response.status_code == 404

    @pytest.mark.asyncio
    async def test_compare_unexpected_exception_returns_500(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            async with client as cli:
                response = await cli.get("/compare/ryan/nayr")

        assert response.status_code == 500
        assert response.json()["detail"] == "Internal server error"

    @pytest.mark.asyncio
    async def test_compare_roast_unexpected_exception_returns_500(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            async with client as cli:
                response = await cli.post(
                    "/compare/roast", json={"user1": "ryan", "user2": "nayr"}
                )

        assert response.status_code == 500
        assert response.json()["detail"] == "Internal server error"

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "user1_names,user2_names,expected_tagline",
        [
            (["A", "B"], ["A", "B"], "You two are basically the same person."),
            (
                ["A", "B", "C"],
                ["A", "B"],
                "You two would survive a road trip, barely.",
            ),
            (["A"], ["A", "B"], "Different worlds, same playlist."),
            (
                ["A"],
                ["A", "B", "C", "D"],
                "Your music tastes are... an interesting contrast.",
            ),
            (
                ["A"],
                [f"B{i}" for i in range(9)] + ["A"],
                "You have nothing in common. At all.",
            ),
        ],
    )
    async def test_compare_tagline_buckets(
        self, client, user1_names, user2_names, expected_tagline
    ):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(
                side_effect=[make_user_information(), make_user_information()]
            ),
        ), patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(return_value=(set(), TOP_ARTISTS_RESPONSE)),
        ), patch(
            "main.fetch_user_top_artists",
            new=AsyncMock(return_value=TOP_ARTISTS_RESPONSE),
        ), patch(
            "main.fetch_user_top_artists_12month",
            new=AsyncMock(side_effect=[["A", "B"], ["C", "D"]]),
        ), patch(
            "main.calculate_achievements",
            side_effect=[
                make_achievements(user1_names),
                make_achievements(user2_names),
            ],
        ):
            async with client as cli:
                response = await cli.get("/compare/ryan/nayr")

        assert response.json()["compatibility_tagline"] == expected_tagline

    @pytest.mark.asyncio
    async def test_positive_scenario_returns_expected_response(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_user_information()),
        ), patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(return_value=({"The Radio Dept"}, TOP_ARTISTS_RESPONSE)),
        ):
            async with client as cli:
                response = await cli.get("/user/testuser")

        response_body = response.json()
        assert response.status_code == 200
        assert response_body["username"] == "testuser"
        assert response_body["top_artist"] == "The Radio Dept"
        assert response_body["total_scrobbles"] == 1000

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "subscriber, expected", [("1", True), ("0", False), (None, False)]
    )
    async def test_is_pro_reflects_lastfm_subscriber_flag(
        self, client, subscriber, expected
    ):
        user_info = make_user_information()
        if subscriber is not None:
            user_info["user"]["subscriber"] = subscriber

        with patch(
            "main.fetch_user_information", new=AsyncMock(return_value=user_info)
        ), patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(return_value=({"The Radio Dept"}, TOP_ARTISTS_RESPONSE)),
        ), patch(
            "main.fetch_user_recent_tracks",
            new=AsyncMock(return_value=make_recent_tracks()),
        ), patch(
            "main.fetch_user_friends", new=AsyncMock(return_value={})
        ):
            async with client as cli:
                response = await cli.get("/user/testuser")

        assert response.status_code == 200
        assert response.json()["is_pro"] is expected

    @pytest.mark.asyncio
    async def test_user_not_found_returns_404(self, client):
        with patch(
            "main.fetch_user_information", new=AsyncMock(return_value=({"error": 6}))
        ):
            async with client as cli:
                response = await cli.get("/user/ghost")

        assert response.status_code == 404

    @pytest.mark.asyncio
    async def test_user_missing_roast_consent(self, client):
        async with client as cli:
            response = await cli.get("/roast/testuser")
        assert response.status_code == 400

    @pytest.mark.asyncio
    async def test_positive_scenario_for_roast_user_expected_response(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_user_information()),
        ), patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(return_value=({"The Radio Dept"}, TOP_ARTISTS_RESPONSE)),
        ), patch(
            "main.fetch_user_recent_tracks",
            new=AsyncMock(return_value=make_recent_tracks()),
        ), patch(
            "main.fetch_user_friends", new=AsyncMock(return_value={})
        ), patch(
            "main.fetch_user_top_artists_with_playcount",
            new=AsyncMock(return_value=[]),
        ), patch(
            "main.calculate_achievements",
            return_value=[{"name": "Night Owl", "unlocked": True, "type": "lifetime"}],
        ), patch(
            "main.get_or_cache_roast",
            new=AsyncMock(return_value=("You listen too much", False)),
        ), patch(
            "main.get_remaining_roasts", return_value=2
        ):
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        resp_body = response.json()
        assert response.status_code == 200
        assert resp_body["roast"] == "You listen too much"
        assert resp_body["cached"] is False
        assert resp_body["remaining"] == 2

    @pytest.mark.asyncio
    async def test_no_shared_achievements_gives_zero_score(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(
                side_effect=[make_user_information(), make_user_information()]
            ),
        ), patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(return_value=(set(), TOP_ARTISTS_RESPONSE)),
        ), patch(
            "main.fetch_user_top_artists",
            new=AsyncMock(return_value=TOP_ARTISTS_RESPONSE),
        ), patch(
            "main.fetch_user_top_artists_12month",
            new=AsyncMock(side_effect=[["A", "B"], ["C", "D"]]),
        ), patch(
            "main.calculate_achievements",
            side_effect=[
                [{"name": "X", "unlocked": True, "type": "lifetime"}],
                [{"name": "Y", "unlocked": True, "type": "lifetime"}],
            ],
        ):
            async with client as cli:
                response = await cli.get("/compare/ryan/nayr")

        resp_body = response.json()
        assert response.status_code == 200
        assert resp_body["compatibility_score"] == 0

    @pytest.mark.asyncio
    async def test_positive_scenario_for_joint_roast(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(
                side_effect=[make_user_information(), make_user_information()]
            ),
        ), patch(
            "main.get_or_cache_roast",
            new=AsyncMock(return_value=("You all need a new music", False)),
        ), patch(
            "main.get_remaining_roasts", return_value=2
        ):
            async with client as cli:
                response = await cli.post(
                    "/compare/roast",
                    json={"user1": "ryan", "user2": "nayr", "compatibility_score": 42},
                )

        resp_body = response.json()
        assert response.status_code == 200
        assert resp_body["roast"] == "You all need a new music"
        assert resp_body["cached"] is False
        assert resp_body["remaining"] == 2

    @pytest.mark.asyncio
    async def test_joint_roast_limit_exceeding_error_returns_429(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(
                side_effect=[make_user_information(), make_user_information()]
            ),
        ), patch(
            "main.get_or_cache_roast",
            new=AsyncMock(side_effect=RoastLimitExceededError()),
        ):
            async with client as cli:
                response = await cli.post(
                    "/compare/roast",
                    json={"user1": "ryan", "user2": "nayr"},
                )

        assert response.status_code == 429

    @pytest.mark.asyncio
    async def test_joint_roast_key_is_order_independent(self, client):
        mock_get_or_cache_roast = AsyncMock(return_value=("roast text", False))
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_user_information()),
        ), patch("main.get_or_cache_roast", new=mock_get_or_cache_roast), patch(
            "main.get_remaining_roasts", return_value=2
        ):
            async with client as cli:
                await cli.post(
                    "/compare/roast", json={"user1": "ryan", "user2": "nayr"}
                )
                await cli.post(
                    "/compare/roast", json={"user1": "nayr", "user2": "ryan"}
                )

        first_key = mock_get_or_cache_roast.call_args_list[0].args[0]
        second_key = mock_get_or_cache_roast.call_args_list[1].args[0]
        assert first_key == second_key == "joint:nayr|ryan"

    @pytest.mark.asyncio
    async def test_roast_not_configured_returns_503(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_user_information()),
        ), patch(
            "main.fetch_user_all_top_artists", new=AsyncMock(return_value=(set(), None))
        ), patch(
            "main.fetch_user_top_artists_with_playcount",
            new=AsyncMock(return_value=None),
        ), patch(
            "main.fetch_user_recent_tracks",
            new=AsyncMock(return_value=make_recent_tracks()),
        ), patch(
            "main.calculate_achievements", return_value=[]
        ), patch(
            "main.get_or_cache_roast",
            new=AsyncMock(side_effect=RoastNotConfiguredError()),
        ), patch(
            "main.fetch_user_friends", new=AsyncMock(return_value={})
        ):
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 503

    @pytest.mark.asyncio
    async def test_roast_limit_exceeding_error_returns_429(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_user_information()),
        ), patch(
            "main.fetch_user_all_top_artists", new=AsyncMock(return_value=(set(), None))
        ), patch(
            "main.fetch_user_top_artists_with_playcount",
            new=AsyncMock(return_value=None),
        ), patch(
            "main.fetch_user_recent_tracks",
            new=AsyncMock(return_value=make_recent_tracks()),
        ), patch(
            "main.fetch_user_friends", new=AsyncMock(return_value={})
        ), patch(
            "main.calculate_achievements", return_value=[]
        ), patch(
            "main.get_or_cache_roast",
            new=AsyncMock(side_effect=RoastLimitExceededError()),
        ):
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 429

    @pytest.mark.asyncio
    async def test_unexpected_exception_occurs_return_500(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            async with client as cli:
                response = await client.get("/user/testuser")

        assert response.status_code == 500
        assert response.json()["detail"] == "Internal server error"


def make_registered_user(playcount: int = 5000, unixtime: str = "1600000000") -> dict:
    """User info with a real `registered.unixtime` so account age is computed
    (make_user_information() above deliberately uses a misspelt key)."""
    return {
        "user": {
            "playcount": playcount,
            "country": "Indonesia",
            "image": [],
            "registered": {"unixtime": unixtime},
        }
    }


YEARLY_TOP = [
    {"name": "Sabrina Carpenter", "playcount": 700},
    {"name": "The Radio Dept", "playcount": 120},
]


def patch_solo_roast(
    stack: ExitStack,
    *,
    user_info=None,
    top_artists=None,
    yearly=YEARLY_TOP,
    friends=None,
    achievements=None,
    roast_result=("roast text", False),
) -> AsyncMock:
    """Patch every collaborator of GET /roast/{username}; returns the
    get_or_cache_roast mock so tests can inspect the context it received."""
    yearly_mock = (
        AsyncMock(side_effect=yearly)
        if isinstance(yearly, Exception)
        else AsyncMock(return_value=yearly)
    )
    cache_mock = (
        AsyncMock(side_effect=roast_result)
        if isinstance(roast_result, Exception)
        else AsyncMock(return_value=roast_result)
    )
    stack.enter_context(
        patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=user_info or make_registered_user()),
        )
    )
    stack.enter_context(
        patch(
            "main.fetch_user_all_top_artists",
            new=AsyncMock(
                return_value=top_artists
                or ({"The Radio Dept", "Sabrina Carpenter"}, TOP_ARTISTS_RESPONSE)
            ),
        )
    )
    stack.enter_context(
        patch(
            "main.fetch_user_recent_tracks",
            new=AsyncMock(return_value=make_recent_tracks()),
        )
    )
    stack.enter_context(
        patch("main.fetch_user_friends", new=AsyncMock(return_value=friends or {}))
    )
    stack.enter_context(
        patch("main.fetch_user_top_artists_with_playcount", new=yearly_mock)
    )
    stack.enter_context(
        patch("main.calculate_achievements", return_value=achievements or [])
    )
    stack.enter_context(patch("main.get_or_cache_roast", new=cache_mock))
    stack.enter_context(patch("main.get_remaining_roasts", return_value=2))
    return cache_mock


def roast_context(cache_mock: AsyncMock) -> dict:
    return cache_mock.call_args.args[1]()


class TestRoastContext:
    @pytest.mark.asyncio
    async def test_context_includes_past_year_and_all_time_top_artists(self, client):
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack)
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 200
        ctx = roast_context(cache_mock)
        assert ctx["yearly_top_artists"] == YEARLY_TOP
        assert ctx["top_artist"] == "The Radio Dept"
        assert ctx["top_artist_playcount"] == 500
        assert ctx["unique_artists_count"] == 2
        assert cache_mock.call_args.args[0] == "testuser"

    @pytest.mark.asyncio
    async def test_yearly_fetch_failure_still_roasts(self, client):
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, yearly=RuntimeError("lastfm down"))
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 200
        assert roast_context(cache_mock)["yearly_top_artists"] is None

    @pytest.mark.asyncio
    async def test_private_profile_yearly_none_is_passed_through(self, client):
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, yearly=None)
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        assert roast_context(cache_mock)["yearly_top_artists"] is None

    @pytest.mark.asyncio
    async def test_no_all_time_artists_gives_unknown(self, client):
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, top_artists=(set(), None))
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        ctx = roast_context(cache_mock)
        assert ctx["top_artist"] == "Unknown"
        assert ctx["top_artist_playcount"] is None
        assert ctx["unique_artists_count"] == 0

    @pytest.mark.asyncio
    async def test_non_numeric_all_time_playcount_becomes_none(self, client):
        top = ({"X"}, {"topartists": {"artist": [{"name": "X", "playcount": "?"}]}})
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, top_artists=top)
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        assert roast_context(cache_mock)["top_artist_playcount"] is None

    @pytest.mark.asyncio
    async def test_friend_count_and_account_age(self, client):
        friends = {"friends": {"@attr": {"total": "7"}}}
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, friends=friends)
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        ctx = roast_context(cache_mock)
        assert ctx["friend_count"] == 7
        # registered in Sept 2020, so comfortably more than five years old
        assert ctx["account_age_years"] > 5
        assert ctx["country"] == "Indonesia"
        assert ctx["total_scrobbles"] == 5000

    @pytest.mark.asyncio
    async def test_missing_registration_gives_zero_account_age(self, client):
        user = make_registered_user()
        user["user"]["registered"] = {}
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, user_info=user)
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        assert roast_context(cache_mock)["account_age_years"] == 0.0

    @pytest.mark.asyncio
    async def test_only_unlocked_lifetime_achievements_are_sent(self, client):
        achievements = [
            {"name": "Explorer", "unlocked": True, "type": "lifetime"},
            {"name": "LGTM", "unlocked": False, "type": "lifetime"},
            {"name": "Scrobble of the Day", "unlocked": True, "type": "daily"},
        ]
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack, achievements=achievements)
            async with client as cli:
                await cli.get("/roast/testuser", params={"consent": True})

        assert roast_context(cache_mock)["unlocked_achievements"] == ["Explorer"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "requested, expected",
        [("casual", "casual"), ("savage", "savage"), ("evil", "savage")],
    )
    async def test_tone_is_forwarded_with_savage_fallback(
        self, client, requested, expected
    ):
        with ExitStack() as stack:
            cache_mock = patch_solo_roast(stack)
            listener_mock = stack.enter_context(
                patch("main.roast_listener", new=AsyncMock(return_value="x"))
            )
            async with client as cli:
                await cli.get(
                    "/roast/testuser", params={"consent": True, "tone": requested}
                )
            listener = cache_mock.call_args.kwargs["listener"]
            await listener({"username": "testuser"})

        listener_mock.assert_awaited_once_with({"username": "testuser"}, tone=expected)

    @pytest.mark.asyncio
    async def test_service_unavailable_returns_503(self, client):
        with ExitStack() as stack:
            patch_solo_roast(stack, roast_result=RoastServiceUnavailableError("down"))
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 503
        assert response.json()["detail"] == "Roast service unavailable, try again later"


class TestJointRoastRoute:
    @pytest.mark.asyncio
    async def test_missing_user_returns_400(self, client):
        async with client as cli:
            response = await cli.post("/compare/roast", json={"user1": "ryan"})

        assert response.status_code == 400

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "error, detail",
        [
            (RoastNotConfiguredError(), "Roast feature not configured"),
            (
                RoastServiceUnavailableError("down"),
                "Roast service unavailable, try again later",
            ),
        ],
    )
    async def test_llm_errors_return_503(self, client, error, detail):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value=make_registered_user()),
        ), patch("main.get_or_cache_roast", new=AsyncMock(side_effect=error)):
            async with client as cli:
                response = await cli.post(
                    "/compare/roast", json={"user1": "ryan", "user2": "nayr"}
                )

        assert response.status_code == 503
        assert response.json()["detail"] == detail

    @pytest.mark.asyncio
    async def test_context_carries_request_fields_and_account_ages(self, client):
        cache_mock = AsyncMock(return_value=("joint roast", False))
        body = {
            "user1": "ryan",
            "user2": "nayr",
            "compatibility_score": 67,
            "shared_artists": ["Lorde"],
            "user1_top_artists": ["Harry Styles"],
            "user2_top_artists": ["Slipknot"],
            "user1_scrobbles": 6108,
            "user2_scrobbles": 30000,
        }
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(
                side_effect=[make_registered_user(), {"user": {"registered": {}}}]
            ),
        ), patch("main.get_or_cache_roast", new=cache_mock), patch(
            "main.get_remaining_roasts", return_value=1
        ):
            async with client as cli:
                response = await cli.post("/compare/roast", json=body)

        assert response.json() == {
            "roast": "joint roast",
            "cached": False,
            "remaining": 1,
        }
        ctx = cache_mock.call_args.args[1]()
        for key, value in body.items():
            assert ctx[key] == value
        assert ctx["user1_account_age"] > 5
        assert ctx["user2_account_age"] == 0.0
        assert cache_mock.call_args.args[0] == "joint:nayr|ryan"


PRO_REQUIRED = {
    "error": 33,
    "message": "Pro Required - The owner of this API key must have an active "
    "Pro subscription to call this method",
}


class TestLastfmUnavailable:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("code", sorted(LASTFM_UNAVAILABLE_ERRORS))
    async def test_profile_returns_503_for_account_level_errors(self, client, code):
        top_artists_mock = AsyncMock()
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value={"error": code, "message": "nope"}),
        ), patch("main.fetch_user_all_top_artists", new=top_artists_mock):
            async with client as cli:
                response = await cli.get("/user/testuser")

        assert response.status_code == 503
        assert response.json()["detail"] == LASTFM_UNAVAILABLE_DETAIL
        # bails out before the next Last.fm call, which would KeyError
        top_artists_mock.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_roast_returns_503_when_pro_required(self, client):
        cache_mock = AsyncMock()
        with patch(
            "main.fetch_user_information", new=AsyncMock(return_value=PRO_REQUIRED)
        ), patch("main.get_or_cache_roast", new=cache_mock):
            async with client as cli:
                response = await cli.get("/roast/testuser", params={"consent": True})

        assert response.status_code == 503
        assert response.json()["detail"] == LASTFM_UNAVAILABLE_DETAIL
        # no roast quota is spent on a Last.fm outage
        cache_mock.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_compare_returns_503_when_either_user_hits_pro_required(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(side_effect=[make_registered_user(), PRO_REQUIRED]),
        ):
            async with client as cli:
                response = await cli.get("/compare/ryan/nayr")

        assert response.status_code == 503
        assert response.json()["detail"] == LASTFM_UNAVAILABLE_DETAIL

    @pytest.mark.asyncio
    async def test_user_not_found_is_still_404(self, client):
        with patch(
            "main.fetch_user_information",
            new=AsyncMock(return_value={"error": 6, "message": "User not found"}),
        ):
            async with client as cli:
                response = await cli.get("/user/ghost")

        assert response.status_code == 404
