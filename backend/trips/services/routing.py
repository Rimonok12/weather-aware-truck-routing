"""Route options from a third-party routing engine.

Primary provider: **Valhalla** (public FOSSGIS server) with the ``truck`` costing model, so
routes respect truck restrictions and the gross weight (tare + load).
Fallback: **OSRM** (car profile) when Valhalla is unavailable.

Public routing servers often return only one route. To always offer three meaningful
options we use the classic "penalty" approach:

1. Ask the engine for its own alternates.
2. Otherwise ask again while excluding a few points from the middle of every route we
   already have, which forces a genuinely different corridor.
3. As a last resort, route through a via-point offset to one side of the fastest route.

A candidate is kept only if it is not much slower than the fastest route (``max_detour``,
looser on short trips) and differs from every existing route by at least ``MIN_DIFFERENCE``.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import timedelta

from django.conf import settings

from . import geo
from .http import ProviderError, fetch_json, in_worker_thread

logger = logging.getLogger(__name__)

LB_PER_METRIC_TON = 2204.62
MAX_ROUTES = 3
MIN_DIFFERENCE = 0.18  # candidate must have at least 18% of its length away from other routes


def max_detour(distance_mi: float) -> float:
    """Allowed candidate duration / fastest duration.

    Short trips have few parallel roads, so a proportionally larger detour is still a
    reasonable option (5 extra minutes on a 30-minute trip is +17%; on 7 hours it is noise).
    """
    if distance_mi < 40:
        return 2.2
    if distance_mi < 150:
        return 1.8
    return 1.6


def overlap_radius_mi(distance_mi: float) -> float:
    """How close two routes must run to count as the same road (tighter on short trips)."""
    return min(0.6, max(0.15, 0.02 * distance_mi))
ROUTE_CACHE_TTL = timedelta(hours=6)


@dataclass
class Route:
    """A drivable route with per-vertex cumulative distance (mi) and time (s)."""

    coords: list[geo.LatLon]
    cum_mi: list[float]
    cum_s: list[float]
    provider: str
    strategy: str  # "fastest", "engine-alternate", "corridor-exclusion", "via-detour"
    notes: list[str] = field(default_factory=list)

    @property
    def distance_mi(self) -> float:
        return self.cum_mi[-1]

    @property
    def duration_s(self) -> float:
        return self.cum_s[-1]

    def time_at_mile(self, mile: float) -> float:
        """Seconds from departure until the truck reaches ``mile`` (linear within a segment)."""
        _, i, t = geo.interpolate_along(self.coords, self.cum_mi, mile)
        return self.cum_s[i - 1] + (self.cum_s[i] - self.cum_s[i - 1]) * t


class RoutingError(Exception):
    pass


def _cumulative_times_from_segments(cum_mi: list[float], spans: list[tuple[int, int, float]]) -> list[float]:
    """Spread each span's travel time over its vertices in proportion to distance.

    ``spans`` are (begin_index, end_index, seconds) covering the polyline in order.
    """
    cum_s = [0.0] * len(cum_mi)
    for begin, end, seconds in spans:
        begin = max(0, begin)
        end = min(len(cum_mi) - 1, end)
        span_len = cum_mi[end] - cum_mi[begin]
        base = cum_s[begin]
        for k in range(begin + 1, end + 1):
            frac = (cum_mi[k] - cum_mi[begin]) / span_len if span_len > 0 else (k - begin) / max(1, end - begin)
            cum_s[k] = base + seconds * frac
    # Guard against gaps between spans (engines occasionally skip zero-length maneuvers).
    for k in range(1, len(cum_s)):
        if cum_s[k] < cum_s[k - 1]:
            cum_s[k] = cum_s[k - 1]
    return cum_s


# --------------------------------------------------------------------------- Valhalla


def _valhalla_trip_to_route(trip: dict, strategy: str) -> Route:
    coords: list[geo.LatLon] = []
    spans: list[tuple[int, int, float]] = []
    for leg in trip["legs"]:
        offset = len(coords) - 1 if coords else 0
        leg_coords = geo.decode_polyline(leg["shape"], precision=6)
        coords.extend(leg_coords[1:] if coords else leg_coords)
        for m in leg.get("maneuvers", []):
            spans.append((offset + m["begin_shape_index"], offset + m["end_shape_index"], float(m.get("time", 0))))
    cum_mi = geo.cumulative_miles(coords)
    total = float(trip["summary"]["time"])
    if not spans:  # no maneuvers returned: spread the total time evenly by distance
        spans = [(0, len(coords) - 1, total)]
    cum_s = _cumulative_times_from_segments(cum_mi, spans)
    # Use the engine's total time as the truth; our spreading only shapes it along the line.
    if cum_s[-1] > 0 and abs(cum_s[-1] - total) > 1:
        scale = total / cum_s[-1]
        cum_s = [s * scale for s in cum_s]
    return Route(coords=coords, cum_mi=cum_mi, cum_s=cum_s, provider="valhalla", strategy=strategy)


def _valhalla(locations: list[dict], load_lbs: float, *, alternates: int = 0, exclude: list[geo.LatLon] | None = None) -> list[dict]:
    gross_lb = settings.TRUCK_ROUTING["TRACTOR_TRAILER_TARE_LB"] + load_lbs
    body: dict = {
        "locations": locations,
        "costing": "truck",
        "costing_options": {"truck": {"weight": round(gross_lb / LB_PER_METRIC_TON, 2)}},
        "directions_options": {"units": "miles"},
    }
    if alternates:
        body["alternates"] = alternates
    if exclude:
        body["exclude_locations"] = [{"lat": lat, "lon": lon} for lat, lon in exclude]
    data = fetch_json("valhalla", f"{settings.TRUCK_ROUTING['VALHALLA_URL']}/route", method="POST", body=body, ttl=ROUTE_CACHE_TTL)
    trips = [data["trip"]] if "trip" in data else []
    trips += [alt["trip"] for alt in data.get("alternates", []) if "trip" in alt]
    if not trips:
        raise ProviderError("valhalla", data.get("error", "no route"))
    return trips


# --------------------------------------------------------------------------- OSRM


def _osrm(points: list[geo.LatLon], *, alternatives: bool = False) -> list[Route]:
    coord_str = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in points)
    data = fetch_json(
        "osrm",
        f"{settings.TRUCK_ROUTING['OSRM_URL']}/route/v1/driving/{coord_str}",
        params={
            "alternatives": "3" if alternatives else "false",
            "overview": "full",
            "geometries": "polyline6",
            "annotations": "duration",
            "steps": "false",
        },
        ttl=ROUTE_CACHE_TTL,
    )
    if data.get("code") != "Ok":
        raise ProviderError("osrm", data.get("message") or data.get("code", "no route"))
    routes = []
    for r in data["routes"]:
        coords = geo.decode_polyline(r["geometry"], precision=6)
        cum_mi = geo.cumulative_miles(coords)
        durations = [d for leg in r["legs"] for d in leg["annotation"]["duration"]]
        cum_s = [0.0]
        for d in durations:
            cum_s.append(cum_s[-1] + d)
        if len(cum_s) != len(coords):  # annotation count must be vertices - 1
            cum_s = _cumulative_times_from_segments(cum_mi, [(0, len(coords) - 1, float(r["duration"]))])
        routes.append(Route(coords=coords, cum_mi=cum_mi, cum_s=cum_s, provider="osrm", strategy="fastest"))
    return routes


# --------------------------------------------------------------------------- selection


def _is_distinct(candidate: Route, chosen: list[Route]) -> bool:
    fastest = min(chosen, key=lambda r: r.duration_s)
    if candidate.duration_s > fastest.duration_s * max_detour(fastest.distance_mi):
        return False
    radius = overlap_radius_mi(fastest.distance_mi)
    for other in chosen:
        if geo.overlap_ratio(candidate.coords, other.coords, radius_mi=radius) > 1 - MIN_DIFFERENCE:
            return False
    return True


def _middle_points(route: Route, count: int = 5) -> list[geo.LatLon]:
    """Points spread over the middle 30–70% of a route (where alternatives can diverge)."""
    total = route.distance_mi
    marks = [total * (0.3 + 0.4 * k / (count - 1)) for k in range(count)]
    return [geo.interpolate_along(route.coords, route.cum_mi, m)[0] for m in marks]


def _via_points(route: Route) -> list[geo.LatLon]:
    """Via-points offset left/right of the fastest route's midpoint."""
    origin, destination = route.coords[0], route.coords[-1]
    heading = geo.bearing_deg(origin, destination)
    # Scale the sideways offset with trip length (about 1.5 mi for a short urban hop,
    # capped at 80 mi on cross-country trips).
    offset = min(80.0, max(1.5, 0.14 * route.distance_mi))
    vias = []
    for frac in (0.5, 0.35, 0.65):
        anchor = geo.interpolate_along(route.coords, route.cum_mi, route.distance_mi * frac)[0]
        for side in (90, -90):
            vias.append(geo.destination_point(anchor, heading + side, offset))
    return vias


# The public Valhalla server rejects paths over 1,500 km; skip it when the straight-line
# distance alone makes that certain.
VALHALLA_MAX_STRAIGHT_MI = 780


def plan_routes(origin: geo.LatLon, destination: geo.LatLon, load_lbs: float) -> list[Route]:
    """Return up to three distinct routes, fastest first."""
    if geo.haversine_mi(origin, destination) <= VALHALLA_MAX_STRAIGHT_MI:
        try:
            return _plan_with_valhalla(origin, destination, load_lbs)
        except ProviderError as exc:
            logger.warning("Valhalla failed (%s); falling back to OSRM", exc)
    try:
        return _plan_with_osrm(origin, destination)
    except ProviderError as exc:
        raise RoutingError(f"No routing provider could plan this trip ({exc}).") from exc


def _plan_with_valhalla(origin: geo.LatLon, destination: geo.LatLon, load_lbs: float) -> list[Route]:
    ends = [{"lat": origin[0], "lon": origin[1]}, {"lat": destination[0], "lon": destination[1]}]
    trips = _valhalla(ends, load_lbs, alternates=MAX_ROUTES - 1)
    chosen = [_valhalla_trip_to_route(trips[0], "fastest")]
    for trip in trips[1:]:
        cand = _valhalla_trip_to_route(trip, "engine-alternate")
        if len(chosen) < MAX_ROUTES and _is_distinct(cand, chosen):
            chosen.append(cand)

    # Corridor exclusion: avoid the middle of every route found so far.
    attempts = 0
    while len(chosen) < MAX_ROUTES and attempts < 3:
        attempts += 1
        exclude = [p for r in chosen for p in _middle_points(r)]
        try:
            trip = _valhalla(ends, load_lbs, exclude=exclude)[0]
        except ProviderError as exc:
            logger.info("corridor exclusion attempt failed: %s", exc)
            break
        cand = _valhalla_trip_to_route(trip, "corridor-exclusion")
        if _is_distinct(cand, chosen):
            chosen.append(cand)
        else:
            break

    if len(chosen) < MAX_ROUTES:
        chosen.extend(_via_alternatives(chosen, MAX_ROUTES - len(chosen), lambda via: _valhalla(
            [ends[0], {"lat": via[0], "lon": via[1], "type": "through"}, ends[1]], load_lbs)[0], _valhalla_trip_to_route))

    return sorted(chosen, key=lambda r: r.duration_s)


def _via_alternatives(chosen: list[Route], needed: int, fetch, convert) -> list[Route]:
    found: list[Route] = []
    vias = _via_points(chosen[0])
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(in_worker_thread(fetch), via) for via in vias]
        for fut in futures:
            if len(found) >= needed:
                break
            try:
                cand = convert(fut.result(), "via-detour")
            except ProviderError as exc:
                logger.info("via alternative failed: %s", exc)
                continue
            if _is_distinct(cand, chosen + found):
                found.append(cand)
    return found


def _plan_with_osrm(origin: geo.LatLon, destination: geo.LatLon) -> list[Route]:
    routes = _osrm([origin, destination], alternatives=True)
    chosen = [routes[0]]
    for cand in routes[1:]:
        cand.strategy = "engine-alternate"
        if len(chosen) < MAX_ROUTES and _is_distinct(cand, chosen):
            chosen.append(cand)
    if len(chosen) < MAX_ROUTES:
        def fetch(via):
            return _osrm([origin, via, destination])[0]

        def convert(route: Route, strategy: str) -> Route:
            route.strategy = strategy
            return route

        chosen.extend(_via_alternatives(chosen, MAX_ROUTES - len(chosen), fetch, convert))
    for r in chosen:
        r.notes.append("Car-profile fallback (OSRM): truck restrictions not applied.")
    return sorted(chosen, key=lambda r: r.duration_s)
