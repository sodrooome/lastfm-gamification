"""
Unit tests for the roast prompt: how the listener context (past-year top 50,
all-time top artist, lifetime stats) is turned into the LLM user message, and
the request/response branches of both roast listeners.
"""

import httpx
import pytest
import llm
from exceptions import RoastServiceUnavailableError
from unittest.mock import AsyncMock, MagicMock, patch


@pytest.fixture(autouse=True)
def reset_roast_state():
    llm._ROAST_CACHE.clear()
    llm._ROAST_COUNTS.clear()
    yield
    llm._ROAST_CACHE.clear()
    llm._ROAST_COUNTS.clear()


@pytest.fixture(autouse=True)
def ensure_llm_api_key_configured(monkeypatch):
    monkeypatch.setattr(llm.config, "LLM_API_KEY", "test-key-for-tests")


def make_response(status_code=200, json_data=None, json_error=False) -> MagicMock:
    response = MagicMock()
    response.status_code = status_code
    if json_error:
        response.json.side_effect = ValueError("not JSON object")
    else:
        response.json.return_value = json_data if json_data is not None else {}
    return response


def make_client(response=None, post_side_effect=None) -> AsyncMock:
    client = AsyncMock()
    if post_side_effect is not None:
        client.post.side_effect = post_side_effect
    else:
        client.post.return_value = response
    client.__aenter__.return_value = client
    client.__aexit__.return_value = False
    return client


def success_payload(content="Your taste is a cry for help") -> dict:
    return {"choices": [{"message": {"content": content}}]}


def yearly(*pairs) -> list[dict]:
    return [{"name": name, "playcount": plays} for name, plays in pairs]


class TestFormatPlayCount:
    def test_plural(self):
        assert llm._format_play_count(1234) == "1,234 plays"

    def test_singular(self):
        assert llm._format_play_count(1) == "1 play"

    def test_numeric_string(self):
        assert llm._format_play_count("42") == "42 plays"

    @pytest.mark.parametrize("value", [None, "", "lots", object()])
    def test_unparseable_returns_empty(self, value):
        assert llm._format_play_count(value) == ""


class TestSummarizeYearlyTaste:
    def test_all_time_top_still_number_one(self):
        lines = llm._summarize_yearly_taste(
            yearly(("Taylor Swift", 900), ("Lorde", 100)), "Taylor Swift"
        )
        assert "All-time top artist Taylor Swift is STILL their #1 this year" in lines

    def test_all_time_top_lower_rank(self):
        lines = llm._summarize_yearly_taste(
            yearly(("Lorde", 300), ("Phoebe Bridgers", 200), ("Taylor Swift", 100)),
            "Taylor Swift",
        )
        assert "All-time top artist Taylor Swift is only #3 this year" in lines

    def test_all_time_top_missing_from_year(self):
        lines = llm._summarize_yearly_taste(
            yearly(("Lorde", 300), ("Phoebe Bridgers", 200)), "Slipknot"
        )
        assert "All-time top artist Slipknot didn't make this year's top 2" in lines

    def test_artist_match_is_case_insensitive(self):
        lines = llm._summarize_yearly_taste(yearly(("DAY6", 500)), "Day6")
        assert any("STILL their #1" in line for line in lines)

    @pytest.mark.parametrize("all_time_top", [None, "", "Unknown"])
    def test_unknown_all_time_top_is_skipped(self, all_time_top):
        lines = llm._summarize_yearly_taste(yearly(("Lorde", 10)), all_time_top)
        assert not any("All-time top artist" in line for line in lines)

    def test_top1_and_top5_shares(self):
        lines = llm._summarize_yearly_taste(
            yearly(("A", 50), ("B", 20), ("C", 10), ("D", 10), ("E", 5), ("F", 5)),
            None,
        )
        assert "#1 artist this year (A) takes 50% of the plays in this list" in lines
        assert "Top 5 artists take 95% of the plays in this list" in lines

    def test_fewer_than_five_artists_has_no_top5_line(self):
        lines = llm._summarize_yearly_taste(yearly(("A", 3), ("B", 1)), None)
        assert any(
            line.startswith("#1 artist this year (A) takes 75%") for line in lines
        )
        assert not any(line.startswith("Top 5") for line in lines)

    def test_zero_plays_has_no_share_lines(self):
        lines = llm._summarize_yearly_taste(yearly(("A", 0), ("B", 0)), None)
        assert lines == []

    def test_bad_and_negative_playcounts_count_as_zero(self):
        lines = llm._summarize_yearly_taste(
            yearly(("A", "oops"), ("B", -5), ("C", 10)), None
        )
        # A contributes nothing, so #1 by rank holds 0% of the 10 valid plays
        assert "#1 artist this year (A) takes 0% of the plays in this list" in lines

    def test_empty_list_with_all_time_top(self):
        lines = llm._summarize_yearly_taste([], "Lorde")
        assert lines == ["All-time top artist Lorde didn't make this year's top 0"]


class TestFormatUserPrompt:
    def test_all_time_top_artist_with_playcount(self):
        prompt = llm._format_user_prompt(
            {"top_artist": "The Radio Dept", "top_artist_playcount": 1500}
        )
        assert "All-time top artist: The Radio Dept (1,500 plays)" in prompt

    def test_all_time_top_artist_without_playcount(self):
        prompt = llm._format_user_prompt({"top_artist": "The Radio Dept"})
        assert "All-time top artist: The Radio Dept" in prompt
        assert "(" not in prompt.split("All-time top artist: ")[1].splitlines()[0]

    def test_yearly_list_is_ranked_with_plays(self):
        prompt = llm._format_user_prompt(
            {
                "top_artist": "Lorde",
                "yearly_top_artists": yearly(("Lorde", 400), ("Charli xcx", 120)),
            }
        )
        assert (
            "Top 2 artists, past 365 days: 1. Lorde (400 plays); "
            "2. Charli xcx (120 plays)"
        ) in prompt
        assert "All-time top artist Lorde is STILL their #1 this year" in prompt

    def test_yearly_entry_without_playcount_lists_name_only(self):
        prompt = llm._format_user_prompt({"yearly_top_artists": [{"name": "Mitski"}]})
        assert "Top 1 artists, past 365 days: 1. Mitski" in prompt

    def test_yearly_unavailable(self):
        prompt = llm._format_user_prompt({"yearly_top_artists": None})
        assert "Top artists, past 365 days: unavailable" in prompt

    def test_yearly_empty_means_no_listening(self):
        prompt = llm._format_user_prompt({"yearly_top_artists": []})
        assert "they've barely listened this year" in prompt

    def test_yearly_absent_adds_nothing(self):
        prompt = llm._format_user_prompt({"username": "ryanfeb"})
        assert "past 365 days" not in prompt

    def test_yearly_list_is_capped(self):
        many = yearly(*[(f"Artist {i}", 100 - i) for i in range(60)])
        prompt = llm._format_user_prompt({"yearly_top_artists": many})
        cap = llm.YEARLY_TOP_ARTISTS_IN_PROMPT
        assert f"Top {cap} artists, past 365 days" in prompt
        assert f"{cap}. Artist {cap - 1} " in prompt
        assert f"Artist {cap} (" not in prompt

    def test_account_age_is_rounded(self):
        prompt = llm._format_user_prompt({"account_age_years": 3.28767})
        assert "Account age: 3.3 years" in prompt

    def test_account_age_non_numeric_passes_through(self):
        prompt = llm._format_user_prompt({"account_age_years": "unknown"})
        assert "Account age: unknown years" in prompt

    def test_lifetime_stats_are_included(self):
        prompt = llm._format_user_prompt(
            {
                "username": "ryanfeb",
                "total_scrobbles": 9000,
                "unique_artists_count": 321,
                "average_listen_per_day": 12.5,
                "friend_count": 4,
                "country": "Indonesia",
                "unlocked_achievements": ["Explorer"],
            }
        )
        for expected in (
            "User: ryanfeb",
            "Total scrobbles: 9000",
            "Unique artists (all time): 321",
            "Average listens/day: 12.5",
            "Friends: 4",
            "Country: Indonesia",
            "Achievements unlocked: ['Explorer']",
        ):
            assert expected in prompt

    def test_default_username(self):
        assert "User: this listener" in llm._format_user_prompt({})


class TestSystemPrompts:
    @pytest.mark.parametrize(
        "prompt", [llm.ROAST_SYSTEM_PROMPT, llm.CASUAL_ROAST_SYSTEM_PROMPT]
    )
    def test_prompts_point_at_past_year_and_all_time(self, prompt):
        assert "past 365 days" in prompt
        assert "all-time top artist" in prompt

    @pytest.mark.parametrize(
        "prompt", [llm.ROAST_SYSTEM_PROMPT, llm.CASUAL_ROAST_SYSTEM_PROMPT]
    )
    def test_prompts_keep_safety_rules(self, prompt):
        assert "No slurs" in prompt or "no slurs" in prompt
        assert "protected traits" in prompt
        assert "At most one question mark" in prompt


class TestRoastListener:
    @pytest.mark.asyncio
    async def test_savage_is_default_tone(self):
        client = make_client(make_response(json_data=success_payload()))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            await llm.roast_listener({"username": "ryanfeb"})

        messages = client.post.call_args.kwargs["json"]["messages"]
        assert messages[0]["content"] == llm.ROAST_SYSTEM_PROMPT

    @pytest.mark.asyncio
    async def test_casual_tone_uses_casual_prompt(self):
        client = make_client(make_response(json_data=success_payload()))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            await llm.roast_listener({"username": "ryanfeb"}, tone="casual")

        messages = client.post.call_args.kwargs["json"]["messages"]
        assert messages[0]["content"] == llm.CASUAL_ROAST_SYSTEM_PROMPT

    @pytest.mark.asyncio
    async def test_user_message_carries_yearly_top_artists(self):
        client = make_client(make_response(json_data=success_payload()))
        ctx = {
            "username": "ryanfeb",
            "top_artist": "Slipknot",
            "yearly_top_artists": yearly(("Sabrina Carpenter", 700)),
        }
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            await llm.roast_listener(ctx)

        user_message = client.post.call_args.kwargs["json"]["messages"][1]["content"]
        assert "1. Sabrina Carpenter (700 plays)" in user_message
        assert "Slipknot didn't make this year's top 1" in user_message

    @pytest.mark.asyncio
    async def test_payload_uses_configured_model_and_limits(self):
        client = make_client(make_response(json_data=success_payload()))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            await llm.roast_listener({"username": "ryanfeb"})

        payload = client.post.call_args.kwargs["json"]
        assert payload["model"] == llm.ROAST_MODEL
        assert payload["max_tokens"] == llm.ROAST_MAX_TOKENS
        assert payload["stream"] is False
        headers = client.post.call_args.kwargs["headers"]
        assert headers["Authorization"] == "Bearer test-key-for-tests"

    @pytest.mark.asyncio
    async def test_http_error_status_raises_unavailable(self):
        client = make_client(make_response(status_code=502))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_listener({"username": "ryanfeb"})

    @pytest.mark.asyncio
    async def test_unexpected_shape_raises_unavailable(self):
        client = make_client(make_response(json_data={"choices": []}))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_listener({"username": "ryanfeb"})

    @pytest.mark.asyncio
    async def test_reasoning_is_stripped_from_output(self):
        content = "We need to be brutal here.\nYour top 5 is one playlist on repeat."
        client = make_client(make_response(json_data=success_payload(content)))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            result = await llm.roast_listener({"username": "ryanfeb"})

        assert result == "Your top 5 is one playlist on repeat."


class TestJointRoastListener:
    @pytest.mark.asyncio
    async def test_transport_error_raises_unavailable(self):
        client = make_client(post_side_effect=httpx.ConnectError("down"))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_joint_listener({"user1": "a", "user2": "b"})

    @pytest.mark.asyncio
    async def test_http_error_status_raises_unavailable(self):
        client = make_client(make_response(status_code=429))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_joint_listener({"user1": "a", "user2": "b"})

    @pytest.mark.asyncio
    async def test_invalid_json_raises_unavailable(self):
        client = make_client(make_response(json_error=True))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_joint_listener({"user1": "a", "user2": "b"})

    @pytest.mark.asyncio
    async def test_unexpected_shape_raises_unavailable(self):
        client = make_client(make_response(json_data={"choices": [{}]}))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            with pytest.raises(RoastServiceUnavailableError):
                await llm.roast_joint_listener({"user1": "a", "user2": "b"})

    @pytest.mark.asyncio
    async def test_uses_joint_prompt_and_limits(self):
        client = make_client(make_response(json_data=success_payload()))
        with patch.object(llm.httpx, "AsyncClient", return_value=client):
            await llm.roast_joint_listener({"user1": "a", "user2": "b"})

        payload = client.post.call_args.kwargs["json"]
        assert payload["messages"][0]["content"] == llm.JOINT_ROAST_SYSTEM_PROMPT
        assert payload["max_tokens"] == llm.JOINT_ROAST_MAX_TOKENS
        assert payload["temperature"] == llm.JOINT_ROAST_TEMPERATURE


class TestJointPromptFormatting:
    def test_account_ages_are_formatted(self):
        prompt = llm._format_joint_roast_prompt(
            {
                "user1": "a",
                "user2": "b",
                "user1_account_age": 2.26,
                "user2_account_age": 10,
            }
        )
        assert "User A account age: 2.3 years" in prompt
        assert "User B account age: 10.0 years" in prompt

    def test_zero_account_age_is_omitted(self):
        prompt = llm._format_joint_roast_prompt(
            {"user1": "a", "user2": "b", "user1_account_age": 0.0}
        )
        assert "account age" not in prompt

    def test_missing_fields_use_placeholders(self):
        prompt = llm._format_joint_roast_prompt({})
        assert "User A: Unknown" in prompt
        assert "Compatibility score: N/A%" in prompt
        assert "User A top artists: Unknown" in prompt
        assert "User B scrobbles: N/A" in prompt


class TestRoastQuota:
    @pytest.mark.asyncio
    async def test_fourth_call_serves_most_recent_cached_roast(self):
        listener = AsyncMock(side_effect=["one", "two", "three", "four"])
        for _ in range(llm.ROAST_LIMIT_PER_USER):
            await llm.get_or_cache_roast("ryanfeb", lambda: {}, listener=listener)

        roast, cached = await llm.get_or_cache_roast(
            "ryanfeb", lambda: {}, listener=listener
        )

        assert (roast, cached) == ("three", True)
        assert listener.await_count == llm.ROAST_LIMIT_PER_USER
        assert llm.get_remaining_roasts("ryanfeb") == 0

    @pytest.mark.asyncio
    async def test_failed_listener_does_not_consume_quota(self):
        listener = AsyncMock(side_effect=RoastServiceUnavailableError("down"))
        with pytest.raises(RoastServiceUnavailableError):
            await llm.get_or_cache_roast("ryanfeb", lambda: {}, listener=listener)

        assert llm.get_remaining_roasts("ryanfeb") == llm.ROAST_LIMIT_PER_USER

    @pytest.mark.asyncio
    async def test_context_builder_result_is_passed_to_listener(self):
        listener = AsyncMock(return_value="roast")
        await llm.get_or_cache_roast(
            "ryanfeb", lambda: {"username": "ryanfeb"}, listener=listener
        )
        listener.assert_awaited_once_with({"username": "ryanfeb"})
