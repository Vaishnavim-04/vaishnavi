# ऋतु सजग · Rutu Sajag (upgraded prototype)

Flow: **Weather API -> deterministic Safety Engine -> verified guidance -> UI** (AI may only reword verified actions).

## Run
```
cp .env.example .env     # then edit values (all optional; works with defaults)
npm start                # Node 18+  -> http://localhost:3000
node tests/run.js        # engine + backend + UI-render tests
```
GPS needs localhost or HTTPS. PWA install + offline need HTTPS (or localhost).

## Where things live
- `.env` : all keys and URLs (secrets stay in `server.js`, never sent to browser)
- `public/js/safety-config.js` : ALL hazard thresholds (heat, rain, wind, lightning, health rules)
- `public/js/guidance.js` : verified actions per hazard and role (mr/hi/en) + health advisories
- `public/js/data.js` : village list (GAZ) for manual location
- `server.js` : /api/weather (Open-Meteo, no key needed), /api/geocode (Nominatim proxy), /api/explain (optional AI)
- `public/sw.js`, `manifest.webmanifest` : offline + install

## Honest status
Real: GPS, geocoding, live weather, multi-hazard engine, role guidance, livestock actions, health advisories (non-diagnostic), voice, PWA cache, optional AI.
Profile (village, role, language, family contacts) is only what the user entered or GPS found, saved on the device. Alerts list is built from real weather data. Family contacts are stored locally; NO SMS is sent to them (marked in the UI). The Live-alert screen is lightning guidance with a shelter timer and is labelled DEMO unless lightning is actually forecast.
Thresholds and health advisories are DEMO values: validate with IMD / district health officers before real use.
Tested with Node against mock services; not tested in a real browser or with live APIs (none available here).
