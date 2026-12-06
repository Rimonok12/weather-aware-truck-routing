"""Orchestrates one trip plan: routes → checkpoints → weather → risk → recommendation."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from . import geo, heatmap, risk, sampling, scoring, weather
from .geocoding import Place
from .routing import Route, plan_routes

ROUTE_IDS = "ABC"

ASSUMPTIONS = [
    "Travel times come from the routing engine's truck profile (Valhalla) and exclude rest breaks and hours-of-service limits.",
    "Gross weight sent to the router = load + 35,000 lb tractor-trailer tare.",
    "Each checkpoint represents the road half-way to its neighbours; its risk class is applied to those miles.",
    "Wind uses the 10 m sustained wind (gusts are shown but not classified); rain = rain + showers in the hour; snow = snowfall in the hour.",
    "Threshold boundaries go to the higher class (e.g. 35 mph is High), except where the spec uses '<' or '>'.",
    "No Travel is ranked worse than Severe when recommending a route.",
    "Weather is read per forecast cell; cells are widened on very long trips to stay within the free weather APIs' per-request limits.",
]


def _route_payload(route_id: str, route: Route, departure: datetime) -> dict:
    simplified = geo.simplify_rdp(route.coords)
    lats = [p[0] for p in route.coords]
    lons = [p[1] for p in route.coords]
    return {
        "id": route_id,
        "name": f"Route {route_id}",
        "strategy": route.strategy,
        "provider": route.provider,
        "distance_mi": round(route.distance_mi, 1),
        "duration_s": round(route.duration_s),
        "arrival": (departure + timedelta(seconds=route.duration_s)).isoformat(),
        "geometry": geo.encode_polyline(simplified, precision=5),
        "bbox": [round(min(lons), 4), round(min(lats), 4), round(max(lons), 4), round(max(lats), 4)],
        "notes": route.notes,
    }


def _notices(routes: list[Route]) -> list[str]:
    if routes[0].provider == "osrm":
        return [
            "This trip is longer than the free truck-routing server allows (1,500 km), so routes use the "
            "OSRM car profile: truck restrictions are not applied, and travel times are car estimates."
        ]
    return []


def plan_trip(origin: Place, destination: Place, departure: datetime, load_lbs: int) -> dict:
    departure = departure.astimezone(timezone.utc)
    routes = plan_routes((origin.lat, origin.lon), (destination.lat, destination.lon), load_lbs)
    ids = list(ROUTE_IDS[: len(routes)])

    checkpoints = {
        interval: {rid: sampling.build_checkpoints(route, interval, departure) for rid, route in zip(ids, routes)}
        for interval in sampling.INTERVALS_MI
    }
    corridor, spacing_mi = heatmap.corridor_points(routes)

    # One weather window covers every checkpoint ETA and the 48 h heatmap.
    start = weather.floor_hour(departure)
    longest_h = max(r.duration_s for r in routes) / 3600
    end = start + timedelta(hours=max(heatmap.HOURS, math.ceil(longest_h)) + 2)
    sample_points = [(cp.lat, cp.lon) for per_route in checkpoints.values() for cps in per_route.values() for cp in cps]
    # Free weather APIs count each location; snap to a grid that fits the per-plan budget.
    grid = weather.choose_grid(sample_points, corridor)
    # Checkpoint weather is required; the heatmap cells are best-effort (missing cells are dropped).
    series = weather.fetch_hourly(sample_points, start, end, grid=grid)
    extra = [p for p in corridor if weather.location_key(*p, grid) not in series]
    corridor_series = weather.fetch_hourly(extra, start, end, grid=grid, best_effort=True)
    corridor_series.update(series)

    intervals: dict[str, dict] = {}
    for interval, per_route in checkpoints.items():
        cp_out: dict[str, list[dict]] = {}
        summaries = []
        for rid, route in zip(ids, routes):
            rows = []
            for cp in per_route[rid]:
                reading = series[weather.location_key(cp.lat, cp.lon, grid)].at(cp.eta)
                assessment = risk.assess(reading.wind_mph, reading.rain_in_hr, reading.snow_in_hr, load_lbs)
                rows.append(
                    {
                        "i": cp.index,
                        "mile": cp.mile,
                        "lat": cp.lat,
                        "lon": cp.lon,
                        "eta": cp.eta.isoformat(),
                        "segment_miles": round(cp.segment_miles, 2),
                        "weather": reading.as_dict(),
                        "risk": assessment.as_dict(),
                    }
                )
            cp_out[rid] = rows
            summaries.append(scoring.summarize(rid, route.distance_mi, route.duration_s, rows))
        intervals[str(interval)] = {
            "checkpoints": cp_out,
            "summaries": {s.route_id: s.as_dict() for s in summaries},
            "recommendation": scoring.recommend(summaries),
        }

    return {
        "routes": [_route_payload(rid, route, departure) for rid, route in zip(ids, routes)],
        "routing_provider": routes[0].provider,
        "notices": _notices(routes),
        "intervals": intervals,
        "heatmap": heatmap.build(corridor, spacing_mi, corridor_series, start, load_lbs, grid),
        "meta": {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "providers": {
                "routing": "Valhalla truck costing (FOSSGIS public server)" if routes[0].provider == "valhalla" else "OSRM (car profile fallback)",
                "weather": f"Open-Meteo hourly forecast (MET Norway fallback), {grid:.2f}° forecast cells",
                "geocoding": "Photon (OpenStreetMap)",
            },
            "risk_levels": [{"level": int(level), "label": level.label} for level in risk.Risk],
            "assumptions": ASSUMPTIONS,
        },
    }
