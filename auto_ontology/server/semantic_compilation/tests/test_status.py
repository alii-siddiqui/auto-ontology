# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""``GET /semantic-compilation/status`` keeps the shape the settings page polls.

The Management page re-reads this route every few seconds while a run is going
and stops once ``running`` turns false. If ``running`` stopped tracking the
ingestion service, or a field were renamed or dropped, the card would stay on
"running" (or silently show nothing) and no other test would notice.
"""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from auto_ontology.server.ingestion import proxy
from auto_ontology.server.semantic_compilation import router as module


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(module.router, prefix="/api")
    return TestClient(app)


def _patch_status(
    monkeypatch: pytest.MonkeyPatch,
    *,
    running: bool,
    success: str | None,
    failure: str | None,
    calculated: bool = True,
) -> None:
    monkeypatch.setattr(module, "semantic_layer_calculated", lambda: calculated)
    monkeypatch.setattr(module, "is_semantic_compilation_running", lambda: running)
    monkeypatch.setattr(module, "get_last_successful_run", lambda: success)
    monkeypatch.setattr(module, "get_last_failure_if_most_recent", lambda: failure)


def test_status_reports_a_run_in_progress(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _patch_status(
        monkeypatch, running=True, success="2026-12-19T06:00:00+00:00", failure=None
    )

    resp = client.get("/api/semantic-compilation/status")

    assert resp.status_code == 200
    assert resp.json() == {
        "calculated": True,
        "running": True,
        "last_success_at": "2026-12-19T06:00:00+00:00",
        "last_failure_at": None,
    }


def test_status_reports_the_finished_run(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _patch_status(
        monkeypatch, running=False, success="2026-12-19T06:57:38+00:00", failure=None
    )

    body = client.get("/api/semantic-compilation/status").json()

    assert body["running"] is False
    assert body["last_success_at"] == "2026-12-19T06:57:38+00:00"


def test_status_reports_a_failure_newer_than_the_last_success(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _patch_status(
        monkeypatch,
        running=False,
        success="2026-12-19T06:00:00+00:00",
        failure="2026-12-19T07:10:00+00:00",
    )

    body = client.get("/api/semantic-compilation/status").json()

    assert body["running"] is False
    assert body["last_failure_at"] == "2026-12-19T07:10:00+00:00"


def test_status_before_the_first_run_has_no_history(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _patch_status(
        monkeypatch, running=True, success=None, failure=None, calculated=False
    )

    assert client.get("/api/semantic-compilation/status").json() == {
        "calculated": False,
        "running": True,
        "last_success_at": None,
        "last_failure_at": None,
    }


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(503, json={"detail": "starting"}),
        httpx.Response(200, json={}),
        httpx.Response(200, text="not json"),
    ],
    ids=["non-200", "missing-running", "malformed-body"],
)
def test_running_falls_back_to_false_on_a_bad_ingestion_reply(
    monkeypatch: pytest.MonkeyPatch, reply: httpx.Response
) -> None:
    def answer(url: str, **_kwargs: object) -> httpx.Response:
        reply.request = httpx.Request("GET", url)
        return reply

    monkeypatch.setattr(proxy.httpx, "get", answer)

    assert proxy.is_semantic_compilation_running() is False


def test_running_falls_back_to_false_when_the_ingestion_service_is_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # If the ingestion service dies mid-run, the page must stop showing a run
    # in progress instead of polling "running" forever.
    def refuse(*_args: object, **_kwargs: object) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(proxy.httpx, "get", refuse)

    assert proxy.is_semantic_compilation_running() is False


def test_running_follows_the_ingestion_service(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def answer(url: str, **_kwargs: object) -> httpx.Response:
        return httpx.Response(
            200, json={"running": True}, request=httpx.Request("GET", url)
        )

    monkeypatch.setattr(proxy.httpx, "get", answer)

    assert proxy.is_semantic_compilation_running() is True
