"""Hourly forecasts sampled at the truck's arrival time.

Primary provider: **Open-Meteo**. It accepts many coordinates per request, so a plan's
checkpoints and heatmap cells are fetched in a few batched calls, in parallel. Units: wind in
mph, precipitation and snowfall in inches. Hourly ``rain``, ``showers`` and ``snowfall`` are
totals for the *preceding* hour, which is exactly an in/hr rate. Rain = rain + showers.

Fallback: **MET Norway Locationforecast** (one call per location), used for any batch that
Open-Meteo rejects, e.g. when its free per-IP quota is exhausted on a shared serverless IP.

Free weather APIs count every location as a call, so a plan never asks for more than about
``TOTAL_BUDGET`` locations. Sample points are snapped to a grid that is coarsened until they
fit (see ``choose_grid``); points in the same cell share one forecast. Global weather models
run at roughly 3–25 km resolution, so this loses very little detail.
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from django.conf import settings

from .http import ProviderError, fetch_json, in_worker_thread

logger = logging.getLogger(__name__)

BATCH_SIZE = 50
MAX_WORKERS = 6
REQUEST_TIMEOUT_S = 12
WEATHER_CACHE_TTL = timedelta(minutes=30)
HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall"

DEFAULT_GRID_DEG = 0.01
REQUIRED_BUDGET = 130  # checkpoint cells (needed for scoring)
TOTAL_BUDGET = 220  # checkpoint + heatmap cells per plan

MS_TO_MPH = 2.23694
MM_TO_IN = 1 / 25.4
SNOW_IN_PER_MM_WATER = 0.7 / 2.54  # ~7:1 snow-to-liquid ratio (0.7 cm of snow per mm of water)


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


# --------------------------------------------------------------------------- grid


def location_key(lat: float, lon: float, grid: float = DEFAULT_GRID_DEG) -> tuple[float, float]:
    """Centre of the grid cell containing the point; points in one cell share a forecast."""
    return (round(round(lat / grid) * grid, 4), round(round(lon / grid) * grid, 4))


def choose_grid(required: list[tuple[float, float]], optional: list[tuple[float, float]]) -> float:
    """Finest grid (≥ ~1 km) that keeps the location count inside the provider budget."""
    grid = DEFAULT_GRID_DEG
    while grid < 1.0:
        req = {location_key(*p, grid) for p in required}
        total = req | {location_key(*p, grid) for p in optional}
        if len(req) <= REQUIRED_BUDGET and len(total) <= TOTAL_BUDGET:
            break
        grid *= 1.25
    return round(grid, 4)


# --------------------------------------------------------------------------- Open-Meteo


def _open_meteo_batch(points: list[tuple[float, float]], start: datetime, end: datetime) -> list[HourlySeries]:
    data = fetch_json(
        "open-meteo",
        f"{settings.TRUCK_ROUTING['OPEN_METEO_URL']}/v1/forecast",
        params={
            "latitude": ",".join(f"{p[0]:.4f}" for p in points),
            "longitude": ",".join(f"{p[1]:.4f}" for p in points),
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


# --------------------------------------------------------------------------- MET Norway


def _parse_time(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def met_series(data: dict, start: datetime, end: datetime) -> HourlySeries:
    """Convert a MET Norway Locationforecast response to our hourly series.

    MET gives instant wind/temperature (hourly for ~2.5 days, then 6-hourly) and precipitation
    totals for the next 1 or 6 hours. Precipitation falls as snow when the air is at or below
    0.5 °C (converted with a 7:1 snow-to-liquid ratio).
    """
    steps = [(_parse_time(s["time"]), s["data"]) for s in data["properties"]["timeseries"]]
    if not steps:
        raise ProviderError("met-norway", "empty forecast")
    times = [t for t, _ in steps]

    def instant(t: datetime, key: str) -> float | None:
        for i in range(len(steps)):
            if times[i] >= t:
                if i == 0 or times[i] == t:
                    return steps[i][1]["instant"]["details"].get(key)
                (t0, d0), (t1, d1) = steps[i - 1], steps[i]
                v0, v1 = d0["instant"]["details"].get(key), d1["instant"]["details"].get(key)
                if v0 is None or v1 is None:
                    return v0 if v1 is None else v1
                f = (t - t0) / (t1 - t0)
                return v0 + (v1 - v0) * f
        return steps[-1][1]["instant"]["details"].get(key)

    def precip_mm(hour_start: datetime) -> float:
        for t, d in steps:
            if t == hour_start and "next_1_hours" in d:
                return d["next_1_hours"]["details"].get("precipitation_amount", 0.0)
        for t, d in reversed(steps):
            if t <= hour_start < t + timedelta(hours=6) and "next_6_hours" in d:
                return d["next_6_hours"]["details"].get("precipitation_amount", 0.0) / 6
        return 0.0

    hours = int((end - start).total_seconds() // 3600) + 1
    wind, gust, rain, snow = [], [], [], []
    for h in range(hours):
        t = start + timedelta(hours=h)
        w = instant(t, "wind_speed") or 0.0
        g = instant(t, "wind_speed_of_gust")
        wind.append(w * MS_TO_MPH)
        gust.append((g if g is not None else w * 1.4) * MS_TO_MPH)
        # Bucket h covers the hour ending at t (same convention as Open-Meteo).
        mm = precip_mm(t - timedelta(hours=1))
        temp = instant(t - timedelta(minutes=30), "air_temperature")
        if temp is not None and temp <= 0.5:
            rain.append(0.0)
            snow.append(mm * SNOW_IN_PER_MM_WATER)
        else:
            rain.append(mm * MM_TO_IN)
            snow.append(0.0)
    return HourlySeries(start=start, wind=wind, gust=gust, rain=rain, snow=snow)


def _met_point(point: tuple[float, float], start: datetime, end: datetime) -> HourlySeries:
    data = fetch_json(
        "met-norway",
        f"{settings.TRUCK_ROUTING['MET_NORWAY_URL']}/weatherapi/locationforecast/2.0/complete",
        params={"lat": f"{point[0]:.4f}", "lon": f"{point[1]:.4f}"},
        ttl=WEATHER_CACHE_TTL,
        timeout=REQUEST_TIMEOUT_S,
    )
    return met_series(data, start, end)


def _met_batch(points: list[tuple[float, float]], start: datetime, end: datetime) -> list[HourlySeries]:
    fetch = in_worker_thread(lambda p: _met_point(p, start, end))
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(fetch, points))


# --------------------------------------------------------------------------- public


def _batch_with_fallback(points: list[tuple[float, float]], start: datetime, end: datetime) -> list[HourlySeries]:
    try:
        return _open_meteo_batch(points, start, end)
    except ProviderError as exc:
        logger.warning("Open-Meteo batch of %d failed (%s); using MET Norway", len(points), exc)
        return _met_batch(points, start, end)


def fetch_hourly(
    points: list[tuple[float, float]],
    start: datetime,
    end: datetime,
    *,
    grid: float = DEFAULT_GRID_DEG,
    best_effort: bool = False,
) -> dict[tuple[float, float], HourlySeries]:
    """Hourly forecasts for every grid cell touched by ``points``, from ``start`` to ``end``.

    With ``best_effort`` a batch that fails on both providers is skipped instead of failing the
    call (used for the heatmap, where a few missing cells are acceptable).
    """
    keys = sorted({location_key(*p, grid) for p in points})
    batches = [keys[i : i + BATCH_SIZE] for i in range(0, len(keys), BATCH_SIZE)]
    start, end = floor_hour(start), floor_hour(end)
    out: dict[tuple[float, float], HourlySeries] = {}
    fetch = in_worker_thread(lambda b: _batch_with_fallback(b, start, end))
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futures = [(batch, pool.submit(fetch, batch)) for batch in batches]
        for batch, future in futures:
            try:
                out.update(zip(batch, future.result()))
            except ProviderError as exc:
                if not best_effort:
                    raise
                logger.warning("skipping %d heatmap cells: %s", len(batch), exc)
    return out
