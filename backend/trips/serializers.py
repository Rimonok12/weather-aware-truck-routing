from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from .models import TripPlan

MAX_DAYS_AHEAD = 10  # forecast covers 16 days; leave room for the trip plus the 48 h heatmap
MAX_LOAD_LB = 80_000


class PlaceInputSerializer(serializers.Serializer):
    """Either a resolved place (label + lat + lon) from the autocomplete, or free text."""

    label = serializers.CharField(max_length=255, required=False, allow_blank=True)
    query = serializers.CharField(max_length=255, required=False, allow_blank=True)
    lat = serializers.FloatField(min_value=-90, max_value=90, required=False, allow_null=True)
    lon = serializers.FloatField(min_value=-180, max_value=180, required=False, allow_null=True)

    def validate(self, attrs):
        has_coords = attrs.get("lat") is not None and attrs.get("lon") is not None
        if not has_coords and not (attrs.get("query") or attrs.get("label")):
            raise serializers.ValidationError("Enter a place or pick one from the suggestions.")
        return attrs


class PlanRequestSerializer(serializers.Serializer):
    origin = PlaceInputSerializer()
    destination = PlaceInputSerializer()
    departure = serializers.DateTimeField()
    load_lbs = serializers.IntegerField(min_value=0, max_value=MAX_LOAD_LB)
    interval_miles = serializers.ChoiceField(choices=TripPlan.Interval.choices, default=TripPlan.Interval.TWENTY_FIVE)

    def validate_departure(self, value):
        now = timezone.now()
        if value < now - timedelta(hours=1):
            raise serializers.ValidationError("Departure can't be in the past.")
        if value > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(f"Departure must be within {MAX_DAYS_AHEAD} days (forecast range).")
        return value


class TripPlanListSerializer(serializers.ModelSerializer):
    class Meta:
        model = TripPlan
        fields = [
            "id",
            "created_at",
            "origin_label",
            "destination_label",
            "departure",
            "load_lbs",
            "interval_miles",
            "recommended_route",
            "route_count",
        ]
