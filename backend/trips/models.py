import uuid

from django.db import models


class TripPlan(models.Model):
    """One planning request and its full computed result.

    The result is stored as JSON so a plan can be re-opened (``/api/plans/<id>/``) exactly as
    it was computed, even after the forecast has changed.
    """

    class Interval(models.IntegerChoices):
        TEN = 10, "10 miles"
        TWENTY_FIVE = 25, "25 miles"
        FIFTY = 50, "50 miles"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    origin_label = models.CharField(max_length=255)
    origin_lat = models.FloatField()
    origin_lon = models.FloatField()
    destination_label = models.CharField(max_length=255)
    destination_lat = models.FloatField()
    destination_lon = models.FloatField()

    departure = models.DateTimeField()
    load_lbs = models.PositiveIntegerField()
    interval_miles = models.PositiveSmallIntegerField(choices=Interval.choices, default=Interval.TWENTY_FIVE)

    routing_provider = models.CharField(max_length=32)
    route_count = models.PositiveSmallIntegerField()
    recommended_route = models.CharField(max_length=8, help_text="Route id recommended at the chosen interval.")
    result = models.JSONField()

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.origin_label} → {self.destination_label} ({self.departure:%Y-%m-%d %H:%M} UTC, {self.load_lbs:,} lb)"


class ProviderCache(models.Model):
    """Database-backed cache for third-party API responses (routing, weather, geocoding).

    It keeps repeated plans fast and keeps us well inside the free providers' fair-use limits.
    """

    key = models.CharField(max_length=64, unique=True)
    provider = models.CharField(max_length=32, db_index=True)
    payload = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)

    def __str__(self) -> str:
        return f"{self.provider}:{self.key[:12]}"
