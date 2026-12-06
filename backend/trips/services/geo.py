"""Small, dependency-free geodesy helpers (WGS84 sphere approximation, miles)."""

from __future__ import annotations

import bisect
import math
from collections.abc import Sequence

EARTH_RADIUS_MI = 3958.7613

LatLon = tuple[float, float]


def haversine_mi(a: LatLon, b: LatLon) -> float:
    """Great-circle distance in miles between two (lat, lon) points."""
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlat = lat2 - lat1
    dlon = math.radians(b[1] - a[1])
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def bearing_deg(a: LatLon, b: LatLon) -> float:
    """Initial bearing from a to b, degrees clockwise from north."""
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlon = math.radians(b[1] - a[1])
    x = math.sin(dlon) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def destination_point(origin: LatLon, bearing: float, distance_mi: float) -> LatLon:
    """Point reached from ``origin`` after ``distance_mi`` miles on ``bearing`` degrees."""
    lat1, lon1 = math.radians(origin[0]), math.radians(origin[1])
    brg = math.radians(bearing)
    d = distance_mi / EARTH_RADIUS_MI
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(brg))
    lon2 = lon1 + math.atan2(math.sin(brg) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2))
    return (math.degrees(lat2), (math.degrees(lon2) + 540) % 360 - 180)


def decode_polyline(encoded: str, precision: int = 6) -> list[LatLon]:
    """Decode a Google-style encoded polyline (Valhalla uses precision 6, OSRM 5)."""
    coords: list[LatLon] = []
    index = lat = lon = 0
    factor = 10**precision
    length = len(encoded)
    while index < length:
        for is_lon in (False, True):
            shift = result = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if is_lon:
                lon += delta
            else:
                lat += delta
        coords.append((lat / factor, lon / factor))
    return coords


def encode_polyline(coords: Sequence[LatLon], precision: int = 5) -> str:
    """Encode coordinates as a polyline string (used to keep API payloads small)."""
    factor = 10**precision
    out: list[str] = []
    prev_lat = prev_lon = 0
    for lat, lon in coords:
        ilat, ilon = round(lat * factor), round(lon * factor)
        for delta in (ilat - prev_lat, ilon - prev_lon):
            value = ~(delta << 1) if delta < 0 else delta << 1
            while value >= 0x20:
                out.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            out.append(chr(value + 63))
        prev_lat, prev_lon = ilat, ilon
    return "".join(out)


def cumulative_miles(coords: Sequence[LatLon]) -> list[float]:
    """Running distance along a polyline, starting at 0."""
    cum = [0.0]
    for i in range(1, len(coords)):
        cum.append(cum[-1] + haversine_mi(coords[i - 1], coords[i]))
    return cum


def interpolate_along(coords: Sequence[LatLon], cum: Sequence[float], target_mi: float) -> tuple[LatLon, int, float]:
    """Point at ``target_mi`` along the polyline.

    Returns the point, the index ``i`` of the segment end (the point lies between
    ``coords[i-1]`` and ``coords[i]``) and the fraction ``t`` along that segment.
    """
    if target_mi <= 0:
        return coords[0], 1, 0.0
    if target_mi >= cum[-1]:
        return coords[-1], len(coords) - 1, 1.0
    i = bisect.bisect_left(cum, target_mi)
    i = max(1, i)
    seg = cum[i] - cum[i - 1]
    t = 0.0 if seg <= 0 else (target_mi - cum[i - 1]) / seg
    a, b = coords[i - 1], coords[i]
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), i, t


def simplify_by_distance(coords: Sequence[LatLon], cum: Sequence[float], step_mi: float) -> list[LatLon]:
    """Keep roughly one vertex every ``step_mi`` miles (cheap downsampling for display)."""
    if not coords:
        return []
    kept = [coords[0]]
    next_mark = step_mi
    for point, d in zip(coords[1:-1], cum[1:-1]):
        if d >= next_mark:
            kept.append(point)
            next_mark = d + step_mi
    kept.append(coords[-1])
    return kept


def simplify_rdp(coords: Sequence[LatLon], tolerance_mi: float = 0.008) -> list[LatLon]:
    """Ramer–Douglas–Peucker simplification (iterative) for compact map geometry.

    The default tolerance (~13 m) is invisible on the map but drops most vertices of
    long highway stretches.
    """
    n = len(coords)
    if n < 3:
        return list(coords)
    lat0 = math.radians(sum(p[0] for p in coords) / n)
    kx = 69.172 * math.cos(lat0)  # miles per degree of longitude at the mean latitude
    ky = 69.172  # miles per degree of latitude
    xy = [(p[1] * kx, p[0] * ky) for p in coords]
    keep = bytearray(n)
    keep[0] = keep[-1] = 1
    stack = [(0, n - 1)]
    while stack:
        start, end = stack.pop()
        (x1, y1), (x2, y2) = xy[start], xy[end]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy)
        best_i, best_d = -1, tolerance_mi
        for i in range(start + 1, end):
            px, py = xy[i]
            d = abs(dy * px - dx * py + x2 * y1 - y2 * x1) / norm if norm > 0 else math.hypot(px - x1, py - y1)
            if d > best_d:
                best_i, best_d = i, d
        if best_i > 0:
            keep[best_i] = 1
            stack.append((start, best_i))
            stack.append((best_i, end))
    return [p for p, k in zip(coords, keep) if k]


class PointIndex:
    """Grid hash for 'is this point within X miles of that polyline?' checks."""

    def __init__(self, coords: Sequence[LatLon], cell_deg: float = 0.02):
        self.cell = cell_deg
        self.cells: dict[tuple[int, int], list[LatLon]] = {}
        for p in coords:
            self.cells.setdefault(self._key(p), []).append(p)

    def _key(self, p: LatLon) -> tuple[int, int]:
        return (math.floor(p[0] / self.cell), math.floor(p[1] / self.cell))

    def near(self, p: LatLon, radius_mi: float) -> bool:
        kx, ky = self._key(p)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for q in self.cells.get((kx + dx, ky + dy), ()):
                    if haversine_mi(p, q) <= radius_mi:
                        return True
        return False


def overlap_ratio(route: Sequence[LatLon], other: Sequence[LatLon], *, radius_mi: float = 0.6) -> float:
    """Share of ``route`` (by sampled points) that runs within ``radius_mi`` of ``other``."""
    if not route or not other:
        return 0.0
    cum_r = cumulative_miles(route)
    cum_o = cumulative_miles(other)
    samples = simplify_by_distance(route, cum_r, 1.0)
    index = PointIndex(simplify_by_distance(other, cum_o, 0.25))
    hits = sum(1 for p in samples if index.near(p, radius_mi))
    return hits / len(samples)
