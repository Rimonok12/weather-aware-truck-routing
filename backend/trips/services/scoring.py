"""Route summaries and the recommendation.

Each checkpoint stands for a stretch of road (see ``sampling.Checkpoint``), so "Severe miles"
means the miles of road whose nearest checkpoint was classified Severe at the truck's ETA.

Recommendation order, from the spec:

1. Fewest Severe miles
2. Fewest High miles
3. Lowest average risk
4. Shortest travel time

"No Travel" is not in the spec's list. It is strictly worse than Severe, so we compare
No-Travel miles first and then Severe miles. A route with any No-Travel stretch is never
preferred over one without.
"""

from __future__ import annotations

from dataclasses import dataclass

from .risk import Risk


@dataclass
class RouteSummary:
    route_id: str
    distance_mi: float
    duration_s: float
    miles_by_level: dict[str, float]
    avg_risk: float  # distance-weighted mean of the 0–4 checkpoint levels
    max_level: int

    @property
    def no_travel_mi(self) -> float:
        return self.miles_by_level["no_travel"]

    @property
    def severe_mi(self) -> float:
        return self.miles_by_level["severe"]

    @property
    def high_mi(self) -> float:
        return self.miles_by_level["high"]

    def sort_key(self) -> tuple:
        # Round so float noise can't decide a "tie" (0.1 mi, 0.01 risk, 1 minute).
        return (
            round(self.no_travel_mi, 1),
            round(self.severe_mi, 1),
            round(self.high_mi, 1),
            round(self.avg_risk, 2),
            round(self.duration_s / 60),
        )

    def as_dict(self) -> dict:
        return {
            "distance_mi": round(self.distance_mi, 1),
            "duration_s": round(self.duration_s),
            "miles_by_level": {k: round(v, 1) for k, v in self.miles_by_level.items()},
            "avg_risk": round(self.avg_risk, 3),
            "max_level": self.max_level,
            "max_label": Risk(self.max_level).label,
        }


def summarize(route_id: str, distance_mi: float, duration_s: float, checkpoints: list[dict]) -> RouteSummary:
    """``checkpoints`` are dicts with ``segment_miles`` and ``risk.level``."""
    miles = {level.key: 0.0 for level in Risk}
    weighted = 0.0
    covered = 0.0
    max_level = 0
    for cp in checkpoints:
        level = Risk(cp["risk"]["level"])
        seg = cp["segment_miles"]
        miles[level.key] += seg
        weighted += int(level) * seg
        covered += seg
        max_level = max(max_level, int(level))
    avg = weighted / covered if covered else 0.0
    return RouteSummary(route_id, distance_mi, duration_s, miles, avg, max_level)


def _fmt_duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    return f"{minutes // 60}h {minutes % 60:02d}m" if minutes >= 60 else f"{minutes}m"


def _fmt_mi(m: float) -> str:
    return f"{m:,.0f} mi" if m >= 10 else f"{m:,.1f} mi"


def recommend(summaries: list[RouteSummary]) -> dict:
    """Rank routes and explain the winner against the runner-up."""
    ranked = sorted(summaries, key=lambda s: s.sort_key())
    best = ranked[0]
    reasons: list[str] = []

    if len(ranked) > 1:
        runner = ranked[1]
        rid = runner.route_id
        criteria = [
            ("No-Travel miles", lambda: f"Fewest No-Travel miles: {_fmt_mi(best.no_travel_mi)} vs {_fmt_mi(runner.no_travel_mi)} on Route {rid}"),
            ("Severe miles", lambda: f"Fewest Severe miles: {_fmt_mi(best.severe_mi)} vs {_fmt_mi(runner.severe_mi)} on Route {rid}"),
            ("High miles", lambda: f"Fewest High-risk miles: {_fmt_mi(best.high_mi)} vs {_fmt_mi(runner.high_mi)} on Route {rid}"),
            ("average risk", lambda: f"Lowest average risk: {best.avg_risk:.2f} vs {runner.avg_risk:.2f} on Route {rid}"),
            ("travel time", lambda: f"Fastest: {_fmt_duration(best.duration_s)} vs {_fmt_duration(runner.duration_s)} on Route {rid}"),
        ]
        best_key, runner_key = best.sort_key(), runner.sort_key()
        for i, (_, text) in enumerate(criteria):
            if best_key[i] != runner_key[i]:
                # Name the ties that pushed the decision down to this criterion. The
                # No-Travel tie is only worth mentioning when both routes have some.
                tied = [name for j, (name, _) in enumerate(criteria[:i]) if j > 0 or best.no_travel_mi > 0]
                if tied:
                    joined = tied[0] if len(tied) == 1 else f"{', '.join(tied[:-1])} and {tied[-1]}"
                    reasons.append(f"Tied with Route {rid} on {joined}.")
                reasons.append(text())
                break
        else:
            reasons.append(f"Equivalent to Route {rid} on every criterion.")

        fastest = min(summaries, key=lambda s: s.duration_s)
        if fastest.route_id != best.route_id and best.duration_s - fastest.duration_s >= 60:
            extra = best.duration_s - fastest.duration_s
            avoided = (fastest.severe_mi + fastest.no_travel_mi) - (best.severe_mi + best.no_travel_mi)
            trade = f"Costs {_fmt_duration(extra)} more than the fastest route ({fastest.route_id})"
            if avoided > 0:
                trade += f" but avoids {_fmt_mi(avoided)} of Severe or No-Travel weather"
            elif fastest.high_mi > best.high_mi:
                trade += f" but avoids {_fmt_mi(fastest.high_mi - best.high_mi)} of High-risk weather"
            reasons.append(trade + ".")
    else:
        reasons.append("Only one viable route was found for this trip.")

    warnings = []
    if all(s.no_travel_mi > 0 for s in summaries):
        warnings.append("Every route crosses No-Travel conditions at the planned departure. Consider delaying the trip; use the forecast slider to find a calmer window.")
    elif best.max_level >= Risk.SEVERE:
        warnings.append("The recommended route still has Severe stretches. Check the checkpoint list before departing.")

    return {
        "route_id": best.route_id,
        "ranking": [s.route_id for s in ranked],
        "reasons": reasons,
        "warnings": warnings,
    }
