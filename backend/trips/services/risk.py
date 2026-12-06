"""Weather risk classification, exactly as specified in the assessment.

Thresholds (lower bound inclusive, so a value on a boundary goes to the *higher* class,
except where the spec says "<" or ">"):

========== ============ =========== =========== =========== ==========
Condition  Low          Moderate    High        Severe      No Travel
========== ============ =========== =========== =========== ==========
Wind (mph) < 25         25 – <35    35 – <45    45 – <55    >= 55
Rain in/hr < 0.10       0.10–<0.25  0.25–<0.50  0.50–1.00   > 1.00
Snow in/hr < 0.5        0.5 – <1.0  1.0 – <2.0  2.0 – 3.0   > 3.0
========== ============ =========== =========== =========== ==========

Load rules (applied on top of the wind class):

* wind >= 55 mph                      -> No Travel for any load
* 45–54 mph and load > 30,000 lb     -> No Travel
* 35–44 mph and load > 40,000 lb     -> Severe

The checkpoint's risk is the worst of its wind (after load rules), rain and snow classes.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return _LABELS[self]

    @property
    def key(self) -> str:
        return self.name.lower()


_LABELS = {
    Risk.LOW: "Low",
    Risk.MODERATE: "Moderate",
    Risk.HIGH: "High",
    Risk.SEVERE: "Severe",
    Risk.NO_TRAVEL: "No Travel",
}

# Lower bounds of Moderate, High, Severe. Values above NO_TRAVEL_* are No Travel.
WIND_BOUNDS_MPH = (25.0, 35.0, 45.0)
WIND_NO_TRAVEL_MPH = 55.0  # inclusive (">= 55")
RAIN_BOUNDS_IN_HR = (0.10, 0.25, 0.50)
RAIN_NO_TRAVEL_IN_HR = 1.00  # exclusive ("> 1.00")
SNOW_BOUNDS_IN_HR = (0.5, 1.0, 2.0)
SNOW_NO_TRAVEL_IN_HR = 3.0  # exclusive ("> 3.0")

LOAD_NO_TRAVEL_LB = 30_000  # with 45–54 mph wind
LOAD_SEVERE_LB = 40_000  # with 35–44 mph wind


def _band(value: float, bounds: tuple[float, float, float]) -> Risk:
    if value >= bounds[2]:
        return Risk.SEVERE
    if value >= bounds[1]:
        return Risk.HIGH
    if value >= bounds[0]:
        return Risk.MODERATE
    return Risk.LOW


def classify_wind(wind_mph: float) -> Risk:
    if wind_mph >= WIND_NO_TRAVEL_MPH:
        return Risk.NO_TRAVEL
    return _band(wind_mph, WIND_BOUNDS_MPH)


def classify_rain(rain_in_hr: float) -> Risk:
    if rain_in_hr > RAIN_NO_TRAVEL_IN_HR:
        return Risk.NO_TRAVEL
    return _band(rain_in_hr, RAIN_BOUNDS_IN_HR)


def classify_snow(snow_in_hr: float) -> Risk:
    if snow_in_hr > SNOW_NO_TRAVEL_IN_HR:
        return Risk.NO_TRAVEL
    return _band(snow_in_hr, SNOW_BOUNDS_IN_HR)


def apply_load_rules(wind_mph: float, load_lbs: float, wind_risk: Risk) -> tuple[Risk, str | None]:
    """Raise the wind class for heavy loads. Returns the new class and the rule that fired."""
    if wind_mph >= WIND_NO_TRAVEL_MPH:
        return Risk.NO_TRAVEL, None  # already No Travel for any load
    if wind_mph >= 45 and load_lbs > LOAD_NO_TRAVEL_LB:
        return Risk.NO_TRAVEL, f"45–54 mph wind with a load over {LOAD_NO_TRAVEL_LB:,} lb"
    if wind_mph >= 35 and load_lbs > LOAD_SEVERE_LB and wind_risk < Risk.SEVERE:
        return Risk.SEVERE, f"35–44 mph wind with a load over {LOAD_SEVERE_LB:,} lb"
    return wind_risk, None


@dataclass(frozen=True)
class Assessment:
    level: Risk
    wind: Risk
    rain: Risk
    snow: Risk
    load_rule: str | None = None
    drivers: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "level": int(self.level),
            "label": self.level.label,
            "wind": int(self.wind),
            "rain": int(self.rain),
            "snow": int(self.snow),
            "load_rule": self.load_rule,
            "drivers": self.drivers,
        }


def assess(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lbs: float) -> Assessment:
    """Classify one checkpoint's weather for a given load."""
    wind_base = classify_wind(wind_mph)
    wind, load_rule = apply_load_rules(wind_mph, load_lbs, wind_base)
    rain = classify_rain(rain_in_hr)
    snow = classify_snow(snow_in_hr)
    level = max(wind, rain, snow)
    drivers: list[str] = []
    if level > Risk.LOW:
        if wind == level:
            drivers.append(f"Wind {wind_mph:.0f} mph" + (" + heavy load" if load_rule else ""))
        if rain == level:
            drivers.append(f"Rain {rain_in_hr:.2f} in/hr")
        if snow == level:
            drivers.append(f"Snow {snow_in_hr:.2f} in/hr")
    return Assessment(level=level, wind=wind, rain=rain, snow=snow, load_rule=load_rule, drivers=drivers)


def _continuous(value: float, bounds: tuple[float, float, float], top: float) -> float:
    """Map a reading onto a smooth 0–4 scale whose floor equals its discrete class.

    Used only for the heatmap, so colours fade smoothly instead of jumping at thresholds.
    """
    edges = (0.0, *bounds, top)
    if value >= top:
        return 4.0
    for level in range(4):
        lo, hi = edges[level], edges[level + 1]
        if value < hi:
            return level + max(0.0, (value - lo) / (hi - lo))
    return 4.0


def risk_index(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lbs: float) -> float:
    """Continuous 0–4 risk index (load rules included) for heatmap rendering."""
    wind_idx = _continuous(wind_mph, WIND_BOUNDS_MPH, WIND_NO_TRAVEL_MPH)
    wind_rule, _ = apply_load_rules(wind_mph, load_lbs, classify_wind(wind_mph))
    wind_idx = max(wind_idx, float(wind_rule))
    rain_idx = _continuous(rain_in_hr, RAIN_BOUNDS_IN_HR, RAIN_NO_TRAVEL_IN_HR)
    if rain_in_hr > RAIN_NO_TRAVEL_IN_HR:
        rain_idx = 4.0
    elif rain_in_hr >= RAIN_NO_TRAVEL_IN_HR:  # exactly 1.00 is still Severe
        rain_idx = 3.99
    snow_idx = _continuous(snow_in_hr, SNOW_BOUNDS_IN_HR, SNOW_NO_TRAVEL_IN_HR)
    if snow_in_hr > SNOW_NO_TRAVEL_IN_HR:
        snow_idx = 4.0
    elif snow_in_hr >= SNOW_NO_TRAVEL_IN_HR:
        snow_idx = 3.99
    return round(min(4.0, max(wind_idx, rain_idx, snow_idx)), 3)
