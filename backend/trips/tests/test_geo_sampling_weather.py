from datetime import datetime, timedelta, timezone

from django.test import SimpleTestCase

from trips.services import geo
from trips.services.routing import Route, _cumulative_times_from_segments, _valhalla_trip_to_route
from trips.services.sampling import build_checkpoints, checkpoint_miles
from trips.services.weather import HourlySeries


def straight_route(miles: float = 100, hours: float = 2) -> Route:
    """A due-east line along the equator (1° lon ≈ 69.17 mi) driven at constant speed."""
    deg = miles / 69.1726
    coords = [(0.0, deg * k / 100) for k in range(101)]
    cum_mi = geo.cumulative_miles(coords)
    cum_s = [hours * 3600 * d / cum_mi[-1] for d in cum_mi]
    return Route(coords=coords, cum_mi=cum_mi, cum_s=cum_s, provider="test", strategy="fastest")


class GeoTests(SimpleTestCase):
    def test_haversine_known_distance(self):
        # Dallas → Memphis is ~420 miles in a straight line.
        self.assertAlmostEqual(geo.haversine_mi((32.7767, -96.797), (35.1495, -90.049)), 420, delta=5)

    def test_polyline_round_trip(self):
        coords = [(32.77671, -96.79703), (33.0, -95.5), (35.14953, -90.04898)]
        for precision in (5, 6):
            decoded = geo.decode_polyline(geo.encode_polyline(coords, precision), precision)
            for a, b in zip(coords, decoded):
                self.assertAlmostEqual(a[0], b[0], places=precision - 1)
                self.assertAlmostEqual(a[1], b[1], places=precision - 1)

    def test_rdp_keeps_endpoints_and_drops_collinear_points(self):
        line = [(0.0, i / 100) for i in range(101)]
        simplified = geo.simplify_rdp(line)
        self.assertEqual(simplified, [line[0], line[-1]])

    def test_overlap_ratio(self):
        route = straight_route().coords
        self.assertGreater(geo.overlap_ratio(route, route), 0.99)
        shifted = [(lat + 0.5, lon) for lat, lon in route]  # ~35 mi north
        self.assertEqual(geo.overlap_ratio(route, shifted), 0.0)


class CheckpointTests(SimpleTestCase):
    def test_marks_include_origin_and_destination(self):
        self.assertEqual(checkpoint_miles(100, 25), [0, 25, 50, 75, 100])
        self.assertEqual(checkpoint_miles(103, 25), [0, 25, 50, 75, 100, 103])
        self.assertEqual(checkpoint_miles(100.3, 25), [0, 25, 50, 75, 100.3])
        self.assertEqual(checkpoint_miles(0.3, 10), [0, 0.3])

    def test_segments_cover_the_route_exactly(self):
        route = straight_route(103)
        for interval in (10, 25, 50):
            cps = build_checkpoints(route, interval, datetime(2026, 1, 1, tzinfo=timezone.utc))
            self.assertAlmostEqual(sum(c.segment_miles for c in cps), route.distance_mi, places=6)

    def test_eta_follows_travel_time(self):
        departure = datetime(2026, 1, 1, 8, tzinfo=timezone.utc)
        route = straight_route(100, hours=2)
        cps = build_checkpoints(route, 25, departure)
        self.assertEqual(cps[0].eta, departure)
        mid = next(c for c in cps if c.mile == 50)
        self.assertAlmostEqual((mid.eta - departure).total_seconds(), 3600, delta=30)
        self.assertAlmostEqual((cps[-1].eta - departure).total_seconds(), 7200, delta=1)


class CumulativeTimeTests(SimpleTestCase):
    def test_time_is_spread_by_distance_within_each_span(self):
        cum_mi = [0, 1, 2, 4]
        cum_s = _cumulative_times_from_segments(cum_mi, [(0, 2, 120.0), (2, 3, 60.0)])
        self.assertEqual(cum_s, [0, 60, 120, 180])

    def test_valhalla_trip_uses_engine_total_time(self):
        shape = geo.encode_polyline([(0.0, 0.0), (0.0, 0.5), (0.0, 1.0)], precision=6)
        trip = {
            "summary": {"time": 3600, "length": 69.17},
            "legs": [{"shape": shape, "maneuvers": [{"begin_shape_index": 0, "end_shape_index": 2, "time": 3000}]}],
        }
        route = _valhalla_trip_to_route(trip, "fastest")
        self.assertAlmostEqual(route.duration_s, 3600)
        self.assertAlmostEqual(route.time_at_mile(route.distance_mi / 2), 1800, delta=1)


class HourlySeriesTests(SimpleTestCase):
    def setUp(self):
        self.start = datetime(2026, 1, 1, 0, tzinfo=timezone.utc)
        self.series = HourlySeries(
            start=self.start,
            wind=[10, 20, 30],
            gust=[15, 25, 35],
            rain=[0.0, 0.2, 0.6],  # totals for the hour *ending* at each timestamp
            snow=[0, 0, 0],
        )

    def test_wind_is_interpolated(self):
        reading = self.series.at(self.start + timedelta(minutes=30))
        self.assertAlmostEqual(reading.wind_mph, 15)

    def test_rain_uses_the_hour_containing_the_eta(self):
        self.assertEqual(self.series.at(self.start + timedelta(minutes=30)).rain_in_hr, 0.2)
        self.assertEqual(self.series.at(self.start + timedelta(hours=1)).rain_in_hr, 0.2)
        self.assertEqual(self.series.at(self.start + timedelta(hours=1, minutes=1)).rain_in_hr, 0.6)

    def test_out_of_range_times_clamp(self):
        self.assertEqual(self.series.at(self.start + timedelta(hours=10)).wind_mph, 30)


class FetchHourlyTests(SimpleTestCase):
    def test_best_effort_skips_failed_batches_but_strict_raises(self):
        from unittest import mock

        from trips.services import weather
        from trips.services.http import ProviderError

        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        points = [(40.0 + i * 0.1, -90.0) for i in range(weather.BATCH_SIZE + 5)]  # two batches

        def flaky(batch, s, e):
            if batch[0][0] > 40.0 + (weather.BATCH_SIZE - 1) * 0.1:  # the second batch fails
                raise ProviderError("open-meteo", "timeout")
            return [HourlySeries(start=s, wind=[1.0], gust=[1.0], rain=[0.0], snow=[0.0]) for _ in batch]

        with mock.patch.object(weather, "_batch_with_fallback", side_effect=flaky):
            got = weather.fetch_hourly(points, start, start, best_effort=True)
            self.assertEqual(len(got), weather.BATCH_SIZE)
            with self.assertRaises(ProviderError):
                weather.fetch_hourly(points, start, start)

    def test_open_meteo_failure_falls_back_to_met_norway(self):
        from unittest import mock

        from trips.services import weather
        from trips.services.http import ProviderError

        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        calm = HourlySeries(start=start, wind=[3.0], gust=[5.0], rain=[0.0], snow=[0.0])
        with mock.patch.object(weather, "_open_meteo_batch", side_effect=ProviderError("open-meteo", "rate limit reached", status=429)), \
                mock.patch.object(weather, "_met_point", return_value=calm) as met:
            got = weather.fetch_hourly([(40.0, -90.0), (41.0, -90.0)], start, start)
        self.assertEqual(len(got), 2)
        self.assertEqual(met.call_count, 2)


class GridBudgetTests(SimpleTestCase):
    def test_long_trips_are_snapped_to_fit_the_location_budget(self):
        from trips.services import weather

        # ~1,500 checkpoints along a 1,500-mile line plus a wide corridor.
        required = [(20.0 + i * 0.01, 80.0 + i * 0.01) for i in range(1500)]
        optional = [(20.0 + i * 0.05, 79.0 + j * 0.5) for i in range(300) for j in range(5)]
        grid = weather.choose_grid(required, optional)
        req = {weather.location_key(*p, grid) for p in required}
        total = req | {weather.location_key(*p, grid) for p in optional}
        self.assertLessEqual(len(req), weather.REQUIRED_BUDGET)
        self.assertLessEqual(len(total), weather.TOTAL_BUDGET)

    def test_short_trips_keep_fine_cells(self):
        from trips.services import weather

        required = [(23.46 + i * 0.002, 91.18 - i * 0.02) for i in range(10)]
        self.assertEqual(weather.choose_grid(required, []), weather.DEFAULT_GRID_DEG)


class MetNorwayConversionTests(SimpleTestCase):
    def test_units_buckets_and_snow_split(self):
        from trips.services.weather import met_series

        def step(t, wind, temp, mm):
            return {
                "time": t,
                "data": {
                    "instant": {"details": {"wind_speed": wind, "wind_speed_of_gust": wind * 2, "air_temperature": temp}},
                    "next_1_hours": {"details": {"precipitation_amount": mm}},
                },
            }

        data = {"properties": {"timeseries": [
            step("2026-01-01T00:00:00Z", 10.0, 5.0, 2.54),  # 10 m/s, warm, 2.54 mm in 00–01
            step("2026-01-01T01:00:00Z", 20.0, -2.0, 1.0),  # cold, 1 mm water in 01–02
            step("2026-01-01T02:00:00Z", 20.0, -2.0, 0.0),
        ]}}
        start = datetime(2026, 1, 1, 0, tzinfo=timezone.utc)
        s = met_series(data, start, start + timedelta(hours=2))
        self.assertAlmostEqual(s.wind[0], 22.37, places=1)  # m/s → mph
        self.assertAlmostEqual(s.rain[1], 0.1, places=3)  # bucket ending 01:00 = 2.54 mm = 0.1 in
        self.assertEqual(s.snow[1], 0.0)
        self.assertEqual(s.rain[2], 0.0)  # 01–02 was below freezing → snow
        self.assertGreater(s.snow[2], 0.25)
