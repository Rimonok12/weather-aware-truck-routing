from django.contrib import admin

from .models import ProviderCache, TripPlan


@admin.register(TripPlan)
class TripPlanAdmin(admin.ModelAdmin):
    list_display = ("created_at", "origin_label", "destination_label", "departure", "load_lbs", "interval_miles", "recommended_route", "routing_provider")
    list_filter = ("routing_provider", "interval_miles")
    search_fields = ("origin_label", "destination_label")
    readonly_fields = ("id", "created_at", "result")


@admin.register(ProviderCache)
class ProviderCacheAdmin(admin.ModelAdmin):
    list_display = ("key", "provider", "created_at", "expires_at")
    list_filter = ("provider",)
