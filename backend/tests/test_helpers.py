"""Unit tests for the small route helpers in helpers.py."""

import pytest
from fastapi import HTTPException
from helpers import (
    LASTFM_UNAVAILABLE_DETAIL,
    LASTFM_UNAVAILABLE_ERRORS,
    raise_if_lastfm_unavailable,
    safe_int,
)


class TestRaiseIfLastfmUnavailable:
    def test_passes_through_normal_payload(self):
        raise_if_lastfm_unavailable({"user": {"name": "ryan"}})

    def test_passes_through_user_level_error(self):
        # error 6 is "user not found" — the route turns that into a 404
        raise_if_lastfm_unavailable({"error": 6})

    @pytest.mark.parametrize("payload", [None, [], "error"])
    def test_ignores_non_dict_payloads(self, payload):
        raise_if_lastfm_unavailable(payload)

    @pytest.mark.parametrize("code", sorted(LASTFM_UNAVAILABLE_ERRORS))
    def test_raises_503_for_account_level_errors(self, code):
        with pytest.raises(HTTPException) as exc_info:
            raise_if_lastfm_unavailable({"error": code, "message": "nope"})

        assert exc_info.value.status_code == 503
        assert exc_info.value.detail == LASTFM_UNAVAILABLE_DETAIL


class TestSafeInt:
    @pytest.mark.parametrize("value, expected", [("500", 500), (42, 42), ("0", 0)])
    def test_parses_numbers(self, value, expected):
        assert safe_int(value) == expected

    @pytest.mark.parametrize("value", [None, "", "?", "1.5", object()])
    def test_returns_none_for_non_numbers(self, value):
        assert safe_int(value) is None
