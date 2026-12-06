import logging

from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import exception_handler

from .models import TripPlan
from .serializers import PlanRequestSerializer, TripPlanListSerializer
from .services import geocoding, planner
from .services.http import ProviderError
from .services.routing import RoutingError

logger = logging.getLogger(__name__)


class PlanThrottle(AnonRateThrottle):
    """Planning fans out to several provider calls, so it gets a tighter limit."""

    rate = "20/minute"


def api_exception_handler(exc, context):
    if isinstance(exc, LookupError):
        return Response({"detail": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    if isinstance(exc, RoutingError):
        logger.warning("routing failure: %s", exc)
        return Response(
            {"detail": "No drivable route was found between these places. Try nearby towns or a different destination."},
            status=status.HTTP_502_BAD_GATEWAY,
        )
    if isinstance(exc, ProviderError):
        logger.warning("provider failure: %s", exc)
        detail = (
            "The free weather service is busy right now. Please try again in a minute."
            if exc.rate_limited or exc.provider in ("open-meteo", "met-norway")
            else "A map data service did not respond. Please try again in a moment."
        )
        return Response({"detail": detail}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return exception_handler(exc, context)


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode(request):
    query = request.query_params.get("q", "")
    places = geocoding.search(query, limit=6)
    return Response({"results": [p.as_dict() for p in places]})


@api_view(["GET", "POST"])
@throttle_classes([PlanThrottle])
def plans(request):
    if request.method == "GET":
        recent = TripPlan.objects.all()[:12]
        return Response({"results": TripPlanListSerializer(recent, many=True).data})

    serializer = PlanRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    origin = geocoding.resolve(data["origin"])
    destination = geocoding.resolve(data["destination"])
    if (round(origin.lat, 3), round(origin.lon, 3)) == (round(destination.lat, 3), round(destination.lon, 3)):
        return Response({"detail": "Origin and destination are the same place."}, status=status.HTTP_400_BAD_REQUEST)

    result = planner.plan_trip(origin, destination, data["departure"], data["load_lbs"])
    interval = int(data["interval_miles"])
    plan = TripPlan.objects.create(
        origin_label=origin.label,
        origin_lat=origin.lat,
        origin_lon=origin.lon,
        destination_label=destination.label,
        destination_lat=destination.lat,
        destination_lon=destination.lon,
        departure=data["departure"],
        load_lbs=data["load_lbs"],
        interval_miles=interval,
        routing_provider=result["routing_provider"],
        route_count=len(result["routes"]),
        recommended_route=result["intervals"][str(interval)]["recommendation"]["route_id"],
        result=result,
    )
    return Response(_plan_payload(plan), status=status.HTTP_201_CREATED)


@api_view(["GET"])
def plan_detail(request, plan_id):
    plan = get_object_or_404(TripPlan, pk=plan_id)
    return Response(_plan_payload(plan))


def _plan_payload(plan: TripPlan) -> dict:
    return {
        "id": str(plan.id),
        "created_at": plan.created_at.isoformat(),
        "request": {
            "origin": {"label": plan.origin_label, "lat": plan.origin_lat, "lon": plan.origin_lon},
            "destination": {"label": plan.destination_label, "lat": plan.destination_lat, "lon": plan.destination_lon},
            "departure": plan.departure.isoformat(),
            "load_lbs": plan.load_lbs,
            "interval_miles": plan.interval_miles,
        },
        **plan.result,
    }
