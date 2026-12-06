from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health, name="health"),
    path("geocode/", views.geocode, name="geocode"),
    path("plans/", views.plans, name="plans"),
    path("plans/<uuid:plan_id>/", views.plan_detail, name="plan-detail"),
]
