# Skyroute: Weather-Aware Truck Routing

A **React + Django** web app that helps a truck driver pick the safest route between two places, based on **weather at the truck's estimated arrival time**, **load weight** and **travel time**.

- **Live app:** https://weather-aware-truck-routing-ashen.vercel.app
- **Video walkthrough (Loom):** https://www.loom.com/share/c56a79ad3ad6401fa0f0bc8766e00c00

| Light | Dark |
|---|---|
| ![Skyroute in light mode](docs/screenshot-light.jpg) | ![Skyroute in dark mode](docs/screenshot-dark.jpg) |

## What it does

| Requirement | How it is met |
|---|---|
| User enters origin, destination, departure date/time and load weight | Sidebar form: place autocomplete, local date/time with quick presets, load weight slider and input. |
| Generate **3 route options** with a routing API | Valhalla's `truck` costing, using gross weight = load + tractor/trailer tare. When the engine returns fewer than 3 alternates, extra corridors are forced (see [Routing](#routing)). OSRM is the fallback provider. |
| Sample weather every **10 / 25 / 50 miles** at the truck's **ETA** | Checkpoints are placed at every interval along each route. ETA = departure + cumulative routed travel time at that mile, and the hourly forecast is read at that time. All three intervals are computed up front, so switching is instant. |
| Calculate risk with the provided risk/load rules | `backend/trips/services/risk.py` implements the threshold table and the load rules exactly, with boundary tests. |
| Recommend the best route (risk vs. time) | Ranked by: fewest Severe miles → fewest High miles → lowest average risk → shortest time. The UI explains which criterion decided it and what it costs in time. |
| Show routes, checkpoints, risk levels, ETAs and summaries on a map | MapLibre GL map (light and dark themes) with the 3 routes, risk-coloured checkpoints, hover popups (ETA, wind, gusts, rain, snow, load rule), route chips on the map, and route cards with a stacked risk bar. |
| Weather heatmap along the corridor with a **0–48 h slider** | 49 hourly values for about 300–480 corridor grid points, rendered as a GPU heatmap. The slider blends between hours and has a play button, and a truck marker shows where the selected route's truck is at that hour. |

## Architecture

```
frontend/  React 19 + Vite + TypeScript + Tailwind v4 + shadcn/ui + MapLibre GL (react-map-gl)
backend/   Django 5 + Django REST Framework
  trips/services/
    geocoding.py  Photon (OpenStreetMap) search, Open-Meteo geocoder fallback
    routing.py    Valhalla truck routing (+ OSRM fallback) and 3-route selection
    sampling.py   checkpoints at 10/25/50 mi with ETAs and covered segment miles
    weather.py    Open-Meteo hourly forecast (batched) with MET Norway fallback, budgeted forecast cells, sampled at the ETA
    risk.py       threshold table + load rules → class per checkpoint; continuous index for the heatmap
    scoring.py    per-route summaries (miles by class, average risk) and the recommendation
    heatmap.py    corridor grid and hourly risk/wind/rain/snow arrays for hours 0–48
    planner.py    orchestration of the steps above
    http.py       provider HTTP client with retries and a DB-backed response cache
  trips/models.py TripPlan (each plan stored, re-openable via ?plan=<id>), ProviderCache
api/index.py      Vercel serverless entry (Django WSGI under /api)
```

**API**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/geocode/?q=` | Place suggestions |
| `POST` | `/api/plans/` | Plan a trip. Body: `{origin, destination, departure, load_lbs, interval_miles}`. Returns routes, checkpoints, summaries and recommendation for all three intervals, plus the heatmap. |
| `GET` | `/api/plans/<id>/` | Re-open a stored plan |
| `GET` | `/api/plans/` | Recent plans |
| `GET` | `/api/health/` | Health check |

One request computes everything (fan-out runs in parallel threads on the server). After that the client never waits on the network, whether you switch interval, switch route, change the heatmap layer or move the slider.

## Logic details

### Routing
Public routing servers often return a single route. To always offer **three meaningful options**:
1. Ask Valhalla for alternates.
2. Otherwise route again while **excluding points from the middle 30–70 %** of every route found so far. This forces a genuinely different corridor (the classic "penalty" method).
3. As a last resort, route through a via-point offset to the side of the fastest route.

A candidate is accepted only if it is at most 1.6× slower than the fastest route and at least 18 % of it runs away from every other route.

### Checkpoints and ETA
- Checkpoints sit at miles `0, I, 2I, …` and at the destination.
- The ETA at a checkpoint is interpolated from the router's per-maneuver times, spread along the shape by distance.
- Each checkpoint **represents the road half-way to its neighbours**. Its class is applied to those miles, so "Severe miles" adds up to real road length (unit-tested: segments always sum to the route length).

### Weather at the ETA
Open-Meteo hourly forecast, requested in mph and inches. If Open-Meteo rejects a request (for example its free per-IP quota is used up on a shared serverless IP), that batch is fetched from **MET Norway Locationforecast** instead and converted to the same units: m/s → mph, mm → in, and precipitation at or below 0.5 °C counted as snow at a 7:1 ratio.
- **Wind:** 10 m sustained wind, linearly interpolated between the two hours around the ETA. Gusts are displayed but not classified, because the spec's table is for wind speed.
- **Rain:** `rain + showers` from the hourly bucket that contains the ETA. These are preceding-hour totals, which makes them in/hr rates.
- **Snow:** `snowfall` from the same hourly bucket, in in/hr.

### Risk classes (exactly as specified)

| | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | < 25 | 25–34 | 35–44 | 45–54 | ≥ 55 |
| Rain (in/hr) | < 0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | > 1.00 |
| Snow (in/hr) | < 0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | > 3.0 |

- **Boundaries:** a value on a shared boundary goes to the higher class (e.g. 35 mph is High, 0.25 in/hr is High). 1.00 in/hr of rain and 3.0 in/hr of snow are still Severe, because the spec says "> 1.00" and "> 3.0" for No Travel.
- **Load rules:**
  - ≥ 55 mph → No Travel for any load.
  - 45–54 mph with > 30,000 lb → No Travel.
  - 35–44 mph with > 40,000 lb → Severe.
- **Checkpoint class** = worst of wind (after the load rules), rain and snow. The UI names the driving condition and flags when a load rule fired.

### Recommendation
Routes are sorted by `(No-Travel miles, Severe miles, High miles, average risk, travel time)`:
- Average risk is the distance-weighted mean of the 0–4 class.
- **No Travel** isn't in the spec's preference list. It is treated as worse than Severe, so a route with any No-Travel stretch never beats one without.
- Values are rounded before comparing (0.1 mi, 0.01 risk, 1 min), so float noise can't break a tie.
- The UI states the deciding criterion, any ties above it, and the time cost versus the fastest route.
- If every route crosses No-Travel weather, the UI suggests delaying the trip and using the slider to find a calmer window.

### Heatmap
- **Grid:** about 35 samples along each route with parallel offsets on both sides, de-duplicated on a grid and capped at 480 points.
- **Data:** each point carries 49 hourly values per layer (risk, wind, rain, snow).
- **Rendering:** MapLibre's GPU heatmap layer. Moving the slider only changes the `heatmap-weight` expression, and fractional hours blend the two neighbouring hours, so scrubbing and playback stay smooth (no data is reloaded).
- **Colours mean risk classes:** a heatmap shows kernel *density*, which normally depends on how close the points are. Kernels are sized from the grid spacing and scale with zoom, and intensity is divided by the expected overlap. As a result density ≈ class index / 4 at every zoom level. All four layers use the same class scale (Moderate = yellow … No Travel = magenta), and Severe/No-Travel cells also get a ring so smoothing can never hide them.

### Staying inside free API limits
Free weather APIs count every location as a request. Each plan therefore snaps its sample points to a forecast grid: about 1 km cells for normal trips, widened just enough on very long trips to stay within 130 checkpoint cells and 220 cells in total. Checkpoints in the same cell share one forecast. Weather models run at roughly 3–25 km, so little detail is lost. Provider responses are cached in the database: forecasts for 30 min, routes for 6 h.

## Running locally

```bash
# Backend (Python 3.12)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cd backend && DJANGO_DEBUG=1 python manage.py migrate && DJANGO_DEBUG=1 python manage.py runserver

# Frontend (Node 20+), in a second terminal
cd frontend && npm install && npm run dev   # http://localhost:5173, proxies /api to :8000
```

No API keys are needed: Valhalla, OSRM, Photon and Open-Meteo are free, keyless services. Each base URL can be pointed at a self-hosted instance through environment variables (see `.env.example`).

## Tests and checks

```bash
cd backend && DJANGO_DEBUG=1 python manage.py test trips   # 45 tests
cd frontend && npx tsc -b && npx oxlint src && npm run build
```

The tests cover:
- every threshold boundary and every load rule;
- the continuous heatmap index;
- the recommendation order, including ties and No-Travel;
- checkpoint placement, ETA interpolation and segment coverage;
- weather sampling (interpolated wind, hourly precipitation buckets);
- polyline encode/decode, simplification and overlap;
- the weather-cell budget and the MET Norway fallback and conversion;
- the API end to end with mocked providers: validation, storage and re-opening a plan.

## Deployment
- **Host:** Vercel. The static Vite build is served from `frontend/dist`, and Django runs as a Python serverless function (`api/index.py`) behind `/api/*`.
- **Database:** set `DATABASE_URL` to use Postgres for persistent plans. Without it, SQLite in `/tmp` is used, which is per-instance on serverless hosts. Plans are also kept in the browser, so a reload or a `?plan=` link on the same device still opens. Migrations run on cold start.
- **Secrets:** set `DJANGO_SECRET_KEY` in the project environment.

## Limitations and next steps
- Travel times are the router's truck estimates. They don't include hours-of-service breaks, traffic or weather slow-downs.
- The free Valhalla server limits paths to 1,500 km. Longer trips use OSRM's car profile and the app says so on the result.
- The free public routing and weather services have fair-use limits; see the budgeting and fallback above.
- Checkpoint weather is a point forecast at about 1 km resolution, so it can miss very local cells between checkpoints. The 10-mile interval reduces that.
- Possible next steps:
  - a "best departure window" search, re-scoring the same routes at later departures;
  - live traffic;
  - weather-adjusted speeds.

---
Built by Rimon Debnath for the Spotter AI Full Stack Developer assessment.
