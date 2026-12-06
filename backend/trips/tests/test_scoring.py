from django.test import SimpleTestCase

from trips.services.scoring import RouteSummary, recommend, summarize


def make(route_id, *, no_travel=0.0, severe=0.0, high=0.0, avg=0.0, hours=5.0):
    miles = {"low": 100.0, "moderate": 0.0, "high": high, "severe": severe, "no_travel": no_travel}
    max_level = 4 if no_travel else 3 if severe else 2 if high else 0
    return RouteSummary(route_id, sum(miles.values()), hours * 3600, miles, avg, max_level)


class RecommendationOrderTests(SimpleTestCase):
    def test_fewest_severe_miles_beats_faster_route(self):
        rec = recommend([make("A", severe=20, hours=5), make("B", severe=0, high=40, hours=6)])
        self.assertEqual(rec["route_id"], "B")
        self.assertTrue(any("Severe" in r for r in rec["reasons"]))
        self.assertTrue(any("more than the fastest route" in r for r in rec["reasons"]))

    def test_high_miles_break_a_severe_tie(self):
        rec = recommend([make("A", severe=10, high=30), make("B", severe=10, high=5)])
        self.assertEqual(rec["route_id"], "B")

    def test_average_risk_breaks_severe_and_high_ties(self):
        rec = recommend([make("A", high=10, avg=0.8), make("B", high=10, avg=0.3)])
        self.assertEqual(rec["route_id"], "B")

    def test_travel_time_is_the_last_tie_breaker(self):
        rec = recommend([make("A", hours=7), make("B", hours=6), make("C", hours=6.5)])
        self.assertEqual(rec["ranking"], ["B", "C", "A"])

    def test_no_travel_is_worse_than_any_amount_of_severe(self):
        rec = recommend([make("A", no_travel=5), make("B", severe=200)])
        self.assertEqual(rec["route_id"], "B")

    def test_warns_when_every_route_has_no_travel(self):
        rec = recommend([make("A", no_travel=5), make("B", no_travel=10)])
        self.assertTrue(rec["warnings"])

    def test_single_route(self):
        rec = recommend([make("A")])
        self.assertEqual(rec["route_id"], "A")
        self.assertEqual(rec["ranking"], ["A"])


class SummaryTests(SimpleTestCase):
    def test_miles_are_distance_weighted_by_checkpoint_segment(self):
        cps = [
            {"segment_miles": 5, "risk": {"level": 0}},
            {"segment_miles": 10, "risk": {"level": 3}},
            {"segment_miles": 5, "risk": {"level": 2}},
        ]
        s = summarize("A", 20, 3600, cps)
        self.assertEqual(s.severe_mi, 10)
        self.assertEqual(s.high_mi, 5)
        self.assertAlmostEqual(s.avg_risk, (0 * 5 + 3 * 10 + 2 * 5) / 20)
        self.assertEqual(s.max_level, 3)
