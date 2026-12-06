"""Checkpoints along a route, each with the truck's estimated arrival time."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from . import geo
from .routing import Route

INTERVALS_MI = (10, 25, 50)


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float
    lat: float
    lon: float
    eta: datetime
    # The stretch of road this checkpoint stands for: half-way to the previous checkpoint
    # through half-way to the next one. Summing these gives the route length exactly.
    segment_start_mi: float
    segment_end_mi: float

    @property
    def segment_miles(self) -> float:
        return self.segment_end_mi - self.segment_start_mi


def checkpoint_miles(total_mi: float, interval_mi: float) -> list[float]:
    """Mile marks 0, I, 2I, … plus the destination itself."""
    if total_mi <= 0:
        return [0.0]
    marks = [k * interval_mi for k in range(int(total_mi // interval_mi) + 1)]
    # Always end at the destination. If the last regular mark is within half a mile of it,
    # move that mark onto the destination instead of adding a near-duplicate.
    if len(marks) == 1 or total_mi - marks[-1] > 0.5:
        marks.append(total_mi)
    else:
        marks[-1] = total_mi
    return [float(m) for m in marks]


def build_checkpoints(route: Route, interval_mi: float, departure: datetime) -> list[Checkpoint]:
    marks = checkpoint_miles(route.distance_mi, interval_mi)
    checkpoints = []
    for idx, mile in enumerate(marks):
        (lat, lon), _, _ = geo.interpolate_along(route.coords, route.cum_mi, mile)
        start = 0.0 if idx == 0 else (marks[idx - 1] + mile) / 2
        end = route.distance_mi if idx == len(marks) - 1 else (mile + marks[idx + 1]) / 2
        checkpoints.append(
            Checkpoint(
                index=idx,
                mile=round(mile, 2),
                lat=round(lat, 5),
                lon=round(lon, 5),
                eta=departure + timedelta(seconds=route.time_at_mile(mile)),
                segment_start_mi=start,
                segment_end_mi=end,
            )
        )
    return checkpoints
