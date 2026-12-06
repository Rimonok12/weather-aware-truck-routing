"""Hourly forecasts from Open-Meteo, sampled at the truck's arrival time.

Open-Meteo accepts many coordinates in one request, so every checkpoint and heatmap point
of a plan is fetched in a few batched calls, in parallel.

Units requested: wind in mph, precipitation and snowfall in inches. Hourly ``rain``,
``showers`` and ``snowfall`` are totals for the *preceding* hour, which is exactly an
"inches per hour" rate. Rain intensity = rain + showers (large-scale plus convective).
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from django.conf import settings

from .http import ProviderError, fetch_json, in_worker_thread

# Smaller batches in parallel keep each Open-Meteo call fast; one slow call can't stall a plan.
logger = logging.getLogger(__name__)

BATCH_SIZE = 50
MAX_WORKERS = 8
REQUEST_TIMEOUT_S = 12
WEATHER_CACHE_TTL = timedelta(minutes=30)
HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall"


def floor_hour(t: datetime) -> datetime:
    return t.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


@dataclass
class Reading:
    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float

    def as_dict(self) -> dict:
        return {
            "wind_mph": round(self.wind_mph, 1),
            "gust_mph": round(self.gust_mph, 1),
            "rain_in_hr": round(self.rain_in_hr, 3),
            "snow_in_hr": round(self.snow_in_hr, 3),
        }


@dataclass
class HourlySeries:
    """Hourly forecast for one location. ``start`` is the UTC timestamp of index 0."""

    start: datetime
    wind: list[float]
    gust: list[float]
    rain: list[float]  # in/hr, total of the preceding hour (rain + showers)
    snow: list[float]  # in/hr, total of the preceding hour

    def _value(self, series: list[float], idx: int) -> float:
        idx = min(max(idx, 0), len(series) - 1)
        v = series[idx]
        return 0.0 if v is None else float(v)

    def at(self, t: datetime) -> Reading:
        """Conditions when the truck is at this location at time ``t``.

        Wind and gusts are instantaneous, so they are interpolated between the two hours
        around ``t``. Rain and snow use the hourly bucket that contains ``t``, i.e. the one
        timestamped at the next full hour.
        """
        hours = (t - self.start).total_seconds() / 3600
        lo = math.floor(hours)
        frac = hours - lo
        wind = self._value(self.wind, lo) * (1 - frac) + self._value(self.wind, lo + 1) * frac
        gust = self._value(self.gust, lo) * (1 - frac) + self._value(self.gust, lo + 1) * frac
        bucket = math.ceil(hours - 1e-9)
        return Reading(
            wind_mph=wind,
            gust_mph=gust,
            rain_in_hr=self._value(self.rain, bucket),
            snow_in_hr=self._value(self.snow, bucket),
        )


def location_key(lat: float, lon: float) -> tuple[float, float]:
    """Round to ~1 km; nearby points share one forecast (the model grid is coarser anyway)."""
    return (round(lat, 2), round(lon, 2))


def _fetch_batch(points: list[tuple[float, float]], start: datetime, end: datetime) -> list[HourlySeries]:
    data = fetch_json(
        "open-meteo",
        f"{settings.TRUCK_ROUTING['OPEN_METEO_URL']}/v1/forecast",
        params={
            "latitude": ",".join(f"{p[0]:.2f}" for p in points),
            "longitude": ",".join(f"{p[1]:.2f}" for p in points),
            "hourly": HOURLY_VARS,
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timezone": "GMT",
            "start_hour": start.strftime("%Y-%m-%dT%H:%M"),
            "end_hour": end.strftime("%Y-%m-%dT%H:%M"),
        },
        ttl=WEATHER_CACHE_TTL,
        timeout=REQUEST_TIMEOUT_S,
    )
    items = data if isinstance(data, list) else [data]
    if len(items) != len(points):
        raise ProviderError("open-meteo", f"expected {len(points)} locations, got {len(items)}")
    series = []
    for item in items:
        h = item["hourly"]
        first = datetime.fromisoformat(h["time"][0]).replace(tzinfo=timezone.utc)
        rain = [(r or 0.0) + (s or 0.0) for r, s in zip(h["rain"], h["showers"])]
        series.append(HourlySeries(start=first, wind=h["wind_speed_10m"], gust=h["wind_gusts_10m"], rain=rain, snow=h["snowfall"]))
    return series


def fetch_hourly(
    points: list[tuple[float, float]],
    start: datetime,
    end: datetime,
    *,
    best_effort: bool = False,
) -> dict[tuple[float, float], HourlySeries]:
    """Hourly forecasts for every (rounded) point between ``start`` and ``end`` (UTC hours).

    With ``best_effort`` a failed batch is logged and skipped instead of failing the call
    (used for the heatmap, where a few missing grid points are acceptable).
    """
    keys = sorted({location_key(*p) for p in points})
    batches = [keys[i : i + BATCH_SIZE] for i in range(0, len(keys), BATCH_SIZE)]
    start, end = floor_hour(start), floor_hour(end)
    out: dict[tuple[float, float], HourlySeries] = {}
    fetch = in_worker_thread(lambda b: _fetch_batch(b, start, end))
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = [(batch, pool.submit(fetch, batch)) for batch in batches]
        for batch, future in futures:
            try:
                out.update(zip(batch, future.result()))
            except ProviderError as exc:
                if not best_effort:
                    raise
                logger.warning("skipping %d heatmap points: %s", len(batch), exc)
    return out
