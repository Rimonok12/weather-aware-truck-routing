"""HTTP access to the third-party providers, with a database-backed response cache."""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import timedelta
from typing import Any

import requests
from django.conf import settings
from django.db import DatabaseError
from django.utils import timezone
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

logger = logging.getLogger(__name__)


class ProviderError(Exception):
    """An upstream provider failed or returned something unusable."""

    def __init__(self, provider: str, message: str, *, status: int | None = None):
        super().__init__(f"{provider}: {message}")
        self.provider = provider
        self.status = status

    @property
    def rate_limited(self) -> bool:
        return self.status == 429


_session: requests.Session | None = None


def session() -> requests.Session:
    global _session
    if _session is None:
        s = requests.Session()
        # Retry transient 5xx quickly. A 429 is not retried here: callers fall back to another
        # provider instead of sleeping through a Retry-After inside a time-limited function.
        retry = Retry(
            total=2,
            backoff_factor=0.5,
            status_forcelist=(502, 503, 504),
            allowed_methods=None,
            respect_retry_after_header=False,
            raise_on_status=False,
        )
        s.mount("https://", HTTPAdapter(max_retries=retry, pool_maxsize=16))
        s.headers["User-Agent"] = settings.TRUCK_ROUTING["USER_AGENT"]
        _session = s
    return _session


def in_worker_thread(fn):
    """Wrap a function run in a thread pool so its DB connection is closed afterwards."""

    def wrapper(*args, **kwargs):
        from django.db import connections

        try:
            return fn(*args, **kwargs)
        finally:
            connections.close_all()

    return wrapper


def _cache_key(provider: str, method: str, url: str, params: Any, body: Any) -> str:
    raw = json.dumps([provider, method, url, params, body], sort_keys=True, default=str)
    return hashlib.sha256(raw.encode()).hexdigest()


def _cache_get(key: str) -> Any | None:
    from trips.models import ProviderCache

    try:
        row = ProviderCache.objects.filter(key=key, expires_at__gt=timezone.now()).only("payload").first()
    except DatabaseError:  # cache is an optimisation; never fail a request because of it
        logger.warning("provider cache read failed", exc_info=True)
        return None
    return row.payload if row else None


def _cache_set(key: str, provider: str, payload: Any, ttl: timedelta) -> None:
    from trips.models import ProviderCache

    try:
        ProviderCache.objects.update_or_create(
            key=key,
            defaults={"provider": provider, "payload": payload, "expires_at": timezone.now() + ttl},
        )
    except DatabaseError:
        logger.warning("provider cache write failed", exc_info=True)


def fetch_json(
    provider: str,
    url: str,
    *,
    method: str = "GET",
    params: dict | None = None,
    body: dict | None = None,
    ttl: timedelta | None = None,
    timeout: float | None = None,
) -> Any:
    """GET/POST ``url`` and return parsed JSON, using the DB cache when ``ttl`` is given."""
    key = _cache_key(provider, method, url, params, body) if ttl else None
    if key:
        cached = _cache_get(key)
        if cached is not None:
            return cached
    try:
        resp = session().request(
            method,
            url,
            params=params,
            json=body,
            timeout=timeout or settings.TRUCK_ROUTING["HTTP_TIMEOUT_S"],
        )
    except requests.Timeout as exc:
        raise ProviderError(provider, "timed out") from exc
    except requests.RequestException as exc:
        raise ProviderError(provider, f"request failed ({exc.__class__.__name__})") from exc
    if resp.status_code == 429:
        raise ProviderError(provider, "rate limit reached", status=429)
    try:
        data = resp.json()
    except ValueError as exc:
        raise ProviderError(provider, f"non-JSON response (HTTP {resp.status_code})", status=resp.status_code) from exc
    if resp.status_code >= 400:
        detail = data.get("error") or data.get("reason") or data.get("message") if isinstance(data, dict) else None
        raise ProviderError(provider, f"HTTP {resp.status_code}: {detail or 'error'}", status=resp.status_code)
    if key and ttl:
        _cache_set(key, provider, data, ttl)
    return data
