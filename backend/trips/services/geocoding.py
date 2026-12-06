"""Place search: Photon (OpenStreetMap) with Open-Meteo's city geocoder as a fallback."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings

from .http import ProviderError, fetch_json

logger = logging.getLogger(__name__)
GEOCODE_CACHE_TTL = timedelta(days=7)


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float

    def as_dict(self) -> dict:
        return {"label": self.label, "lat": round(self.lat, 6), "lon": round(self.lon, 6)}


def _photon_label(props: dict) -> str:
    name = props.get("name") or props.get("street") or ""
    if props.get("housenumber") and props.get("street"):
        name = f"{props['housenumber']} {props['street']}"
    parts = [name]
    for key in ("city", "state", "country"):
        value = props.get(key)
        if value and value not in parts:
            parts.append(value)
    return ", ".join(p for p in parts if p)


def _photon(query: str, limit: int) -> list[Place]:
    data = fetch_json(
        "photon",
        f"{settings.TRUCK_ROUTING['PHOTON_URL']}/api/",
        params={"q": query, "limit": limit, "lang": "en"},
        ttl=GEOCODE_CACHE_TTL,
        timeout=10,
    )
    places: list[Place] = []
    seen: set[str] = set()
    for feature in data.get("features", []):
        lon, lat = feature["geometry"]["coordinates"]
        label = _photon_label(feature.get("properties", {}))
        if label and label not in seen:  # e.g. a city's boundary and its centre node
            seen.add(label)
            places.append(Place(label=label, lat=lat, lon=lon))
    return places


def _open_meteo(query: str, limit: int) -> list[Place]:
    data = fetch_json(
        "open-meteo-geocoding",
        "https://geocoding-api.open-meteo.com/v1/search",
        params={"name": query.split(",")[0].strip(), "count": limit, "language": "en"},
        ttl=GEOCODE_CACHE_TTL,
        timeout=10,
    )
    return [
        Place(label=", ".join(p for p in (r.get("name"), r.get("admin1"), r.get("country")) if p), lat=r["latitude"], lon=r["longitude"])
        for r in data.get("results", [])
    ]


def search(query: str, limit: int = 6) -> list[Place]:
    query = query.strip()
    if len(query) < 2:
        return []
    try:
        places = _photon(query, limit)
        if places:
            return places
    except ProviderError as exc:
        logger.warning("Photon geocoding failed: %s", exc)
    return _open_meteo(query, limit)


def resolve(place: dict) -> Place:
    """Turn the API input ({label, lat, lon} or {query}) into a Place."""
    if place.get("lat") is not None and place.get("lon") is not None:
        return Place(label=place.get("label") or f"{place['lat']:.4f}, {place['lon']:.4f}", lat=float(place["lat"]), lon=float(place["lon"]))
    results = search(place.get("query") or place.get("label") or "", limit=1)
    if not results:
        raise LookupError(f"Could not find “{place.get('query') or place.get('label')}”.")
    return results[0]
