"""Vercel serverless entry point: serves the Django API (WSGI) under /api/*."""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402
from django.core.management import call_command  # noqa: E402
from django.core.wsgi import get_wsgi_application  # noqa: E402

django.setup()
# Idempotent: creates the SQLite schema in /tmp on a cold start, or is a no-op on Postgres.
call_command("migrate", interactive=False, verbosity=0)

app = get_wsgi_application()
