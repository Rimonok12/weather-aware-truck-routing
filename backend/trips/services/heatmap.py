"""Weather heatmap along the trip corridor, hour by hour for 0–48 h after departure.

Grid: points every few miles along each route, plus parallel offsets to each side, so the
heatmap covers a band around all three routes rather than just the lines themselves.
Every point carries 49 hourly values per metric. The client switches hours by changing
which value the GPU heatmap layer reads, so the slider never waits on the network.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from . import geo
from .risk import risk_index
from .routing import Route
from .weather import HourlySeries, location_key

HOURS = 48
MAX_POINTS = 320


def corridor_points(routes: list[Route]) -> tuple[list[geo.LatLon], float]:
    """Grid points around all routes, plus the nominal grid spacing in miles."""
    longest = max(r.distance_mi for r in routes)
    step = max(1.0, longest / 34)  # ~35 samples along the longest route
    lateral = min(26.0, max(1.5, longest * 0.035))
    offsets = (-2 * lateral, -lateral, 0.0, lateral, 2 * lateral)

    points: list[geo.LatLon] = []
    for route in routes:
        mile = 0.0
        while mile <= route.distance_mi + 1e-6:
            here, _, _ = geo.interpolate_along(route.coords, route.cum_mi, mile)
            ahead, _, _ = geo.interpolate_along(route.coords, route.cum_mi, min(route.distance_mi, mile + 2))
            behind, _, _ = geo.interpolate_along(route.coords, route.cum_mi, max(0.0, mile - 2))
            heading = geo.bearing_deg(behind, ahead) if behind != ahead else 0.0
            for off in offsets:
                points.append(here if off == 0 else geo.destination_point(here, heading + 90, off))
            mile += step

    # De-duplicate on a grid; widen the grid until we are under the point budget.
    cell = step / 69.0 * 0.6
    while True:
        seen: dict[tuple[int, int], geo.LatLon] = {}
        for p in points:
            seen.setdefault((round(p[0] / cell), round(p[1] / cell)), p)
        if len(seen) <= MAX_POINTS:
            # The client sizes heatmap kernels from this so colours track values, not point density.
            spacing = max(min(step, lateral), cell * 69.0)
            return list(seen.values()), round(spacing, 2)
        cell *= 1.25


def build(points: list[geo.LatLon], spacing_mi: float, series: dict, start: datetime, load_lbs: float, grid: float) -> dict:
    """Hourly values for every corridor point. Hour h is ``start + h`` hours (h = 0..48)."""
    risk, wind, rain, snow, kept = [], [], [], [], []
    for lat, lon in points:
        s: HourlySeries | None = series.get(location_key(lat, lon, grid))
        if s is None:
            continue
        r_row, w_row, p_row, s_row = [], [], [], []
        for h in range(HOURS + 1):
            # Mid-hour reading: interpolated wind, and the precipitation falling in that hour.
            reading = s.at(start + timedelta(hours=h, minutes=30))
            r_row.append(risk_index(reading.wind_mph, reading.rain_in_hr, reading.snow_in_hr, load_lbs))
            w_row.append(round(reading.wind_mph, 1))
            p_row.append(round(reading.rain_in_hr, 3))
            s_row.append(round(reading.snow_in_hr, 3))
        kept.append([round(lat, 4), round(lon, 4)])
        risk.append(r_row)
        wind.append(w_row)
        rain.append(p_row)
        snow.append(s_row)
    return {
        "start": start.isoformat(),
        "hours": HOURS,
        "spacing_mi": spacing_mi,
        "points": kept,
        "risk": risk,
        "wind_mph": wind,
        "rain_in_hr": rain,
        "snow_in_hr": snow,
    }
