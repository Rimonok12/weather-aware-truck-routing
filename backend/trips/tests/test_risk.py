from django.test import SimpleTestCase

from trips.services.risk import Risk, assess, classify_rain, classify_snow, classify_wind, risk_index


class WindThresholdTests(SimpleTestCase):
    def test_bands_and_boundaries(self):
        cases = [
            (0, Risk.LOW), (24.9, Risk.LOW),
            (25, Risk.MODERATE), (34.9, Risk.MODERATE),
            (35, Risk.HIGH), (44.9, Risk.HIGH),
            (45, Risk.SEVERE), (54.9, Risk.SEVERE),
            (55, Risk.NO_TRAVEL), (80, Risk.NO_TRAVEL),
        ]
        for mph, expected in cases:
            with self.subTest(mph=mph):
                self.assertEqual(classify_wind(mph), expected)


class RainThresholdTests(SimpleTestCase):
    def test_bands_and_boundaries(self):
        cases = [
            (0, Risk.LOW), (0.099, Risk.LOW),
            (0.10, Risk.MODERATE), (0.249, Risk.MODERATE),
            (0.25, Risk.HIGH), (0.499, Risk.HIGH),
            (0.50, Risk.SEVERE), (1.00, Risk.SEVERE),  # "0.50–1.00" includes 1.00
            (1.001, Risk.NO_TRAVEL),  # "> 1.00"
        ]
        for rate, expected in cases:
            with self.subTest(rate=rate):
                self.assertEqual(classify_rain(rate), expected)


class SnowThresholdTests(SimpleTestCase):
    def test_bands_and_boundaries(self):
        cases = [
            (0, Risk.LOW), (0.49, Risk.LOW),
            (0.5, Risk.MODERATE), (0.99, Risk.MODERATE),
            (1.0, Risk.HIGH), (1.99, Risk.HIGH),
            (2.0, Risk.SEVERE), (3.0, Risk.SEVERE),  # "2.0–3.0" includes 3.0
            (3.01, Risk.NO_TRAVEL),  # "> 3.0"
        ]
        for rate, expected in cases:
            with self.subTest(rate=rate):
                self.assertEqual(classify_snow(rate), expected)


class LoadRuleTests(SimpleTestCase):
    def test_55_mph_is_no_travel_for_any_load(self):
        self.assertEqual(assess(55, 0, 0, load_lbs=0).level, Risk.NO_TRAVEL)

    def test_45_to_54_mph_over_30000_lb_is_no_travel(self):
        a = assess(45, 0, 0, load_lbs=30_001)
        self.assertEqual(a.level, Risk.NO_TRAVEL)
        self.assertIsNotNone(a.load_rule)

    def test_45_to_54_mph_at_exactly_30000_lb_stays_severe(self):
        self.assertEqual(assess(50, 0, 0, load_lbs=30_000).level, Risk.SEVERE)

    def test_35_to_44_mph_over_40000_lb_is_severe(self):
        a = assess(35, 0, 0, load_lbs=40_001)
        self.assertEqual(a.level, Risk.SEVERE)
        self.assertIsNotNone(a.load_rule)

    def test_35_to_44_mph_at_40000_lb_stays_high(self):
        self.assertEqual(assess(44, 0, 0, load_lbs=40_000).level, Risk.HIGH)

    def test_below_35_mph_heavy_load_is_unchanged(self):
        self.assertEqual(assess(34, 0, 0, load_lbs=80_000).level, Risk.MODERATE)


class CombinedAssessmentTests(SimpleTestCase):
    def test_worst_condition_wins_and_is_named(self):
        a = assess(wind_mph=20, rain_in_hr=0.3, snow_in_hr=1.5, load_lbs=10_000)
        self.assertEqual(a.level, Risk.HIGH)
        self.assertEqual(a.rain, Risk.HIGH)
        self.assertEqual(a.snow, Risk.HIGH)
        self.assertEqual(len(a.drivers), 2)

    def test_calm_weather_has_no_drivers(self):
        a = assess(5, 0, 0, 20_000)
        self.assertEqual(a.level, Risk.LOW)
        self.assertEqual(a.drivers, [])


class RiskIndexTests(SimpleTestCase):
    def test_floor_matches_discrete_class(self):
        for wind in (0, 10, 25, 30, 35, 40, 45, 50):
            with self.subTest(wind=wind):
                self.assertEqual(int(risk_index(wind, 0, 0, 0)), int(classify_wind(wind)))

    def test_load_rules_raise_the_index(self):
        self.assertEqual(risk_index(46, 0, 0, 35_000), 4.0)
        self.assertGreaterEqual(risk_index(36, 0, 0, 45_000), 3.0)

    def test_exactly_one_inch_rain_is_still_severe(self):
        self.assertLess(risk_index(0, 1.0, 0, 0), 4.0)
        self.assertEqual(risk_index(0, 1.01, 0, 0), 4.0)
