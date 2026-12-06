from datetime import timedelta
from unittest import mock

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from trips.models import TripPlan
from trips.services import weather
from trips.services.geocoding import Place

from .test_geo_sampling_weather import straight_route


def fake_hourly(points, start, end, *, grid=weather.DEFAULT_GRID_DEG, best_effort=False):
    """Calm everywhere, except a 40 mph wind band east of 0.7° longitude."""
    hours = int((end - start).total_seconds() // 3600) + 1
    out = {}
    for lat, lon in points:
        key = weather.location_key(lat, lon, grid)
        wind = 40.0 if key[1] > 0.7 else 8.0
        out[key] = weather.HourlySeries(start=weather.floor_hour(start), wind=[wind] * hours, gust=[wind + 10] * hours, rain=[0.0] * hours, snow=[0.0] * hours)
    return out


def fake_routes(origin, destination, load_lbs):
    fast = straight_route(100, hours=2)
    slow = straight_route(100, hours=2.5)
    slow.coords = [(lat + 0.3, lon) for lat, lon in slow.coords]  # parallel road ~20 mi north
    return [fast, slow]


class PlanApiTests(TestCase):
    def payload(self, **overrides):
        body = {
            "origin": {"label": "Start", "lat": 0.0, "lon": 0.0},
            "destination": {"label": "End", "lat": 0.0, "lon": 1.45},
            "departure": (timezone.now() + timedelta(hours=1)).isoformat(),
            "load_lbs": 42_000,
            "interval_miles": 25,
        }
        body.update(overrides)
        return body

    @mock.patch("trips.services.weather.fetch_hourly", side_effect=fake_hourly)
    @mock.patch("trips.services.planner.plan_routes", side_effect=fake_routes)
    def test_plan_is_computed_stored_and_reloadable(self, _routes, _weather):
        resp = self.client.post(reverse("plans"), self.payload(), content_type="application/json")
        self.assertEqual(resp.status_code, 201, resp.content)
        data = resp.json()

        self.assertEqual([r["id"] for r in data["routes"]], ["A", "B"])
        self.assertEqual(set(data["intervals"]), {"10", "25", "50"})
        cps = data["intervals"]["25"]["checkpoints"]["A"]
        # 40 mph + 42,000 lb load -> Severe (load rule) on the eastern half.
        east = [c for c in cps if c["lon"] > 0.7]
        self.assertTrue(east and all(c["risk"]["label"] == "Severe" for c in east))
        self.assertTrue(all(c["risk"]["load_rule"] for c in east))
        self.assertEqual(len(data["heatmap"]["risk"][0]), 49)

        plan = TripPlan.objects.get(pk=data["id"])
        self.assertEqual(plan.route_count, 2)
        again = self.client.get(reverse("plan-detail", args=[plan.id]))
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.json()["intervals"], data["intervals"])

    def test_rejects_past_departure(self):
        resp = self.client.post(reverse("plans"), self.payload(departure=(timezone.now() - timedelta(days=1)).isoformat()), content_type="application/json")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("departure", resp.json())

    def test_rejects_invalid_interval_and_load(self):
        resp = self.client.post(reverse("plans"), self.payload(interval_miles=30, load_lbs=-5), content_type="application/json")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("interval_miles", resp.json())
        self.assertIn("load_lbs", resp.json())

    def test_rejects_missing_place(self):
        resp = self.client.post(reverse("plans"), self.payload(origin={}), content_type="application/json")
        self.assertEqual(resp.status_code, 400)

    @mock.patch("trips.services.geocoding.search", return_value=[])
    def test_unknown_place_is_422(self, _search):
        resp = self.client.post(reverse("plans"), self.payload(origin={"query": "Nowhereville"}), content_type="application/json")
        self.assertEqual(resp.status_code, 422)

    @mock.patch("trips.views.geocoding.search", return_value=[Place("Dallas, Texas, United States", 32.77, -96.79)])
    def test_geocode(self, _search):
        resp = self.client.get(reverse("geocode"), {"q": "Dallas"})
        self.assertEqual(resp.json()["results"][0]["label"], "Dallas, Texas, United States")
