# Receipts

`receipts.json` holds one entry per test purchase, written by hand. An entry only appears on the site once it has `"publish": true`.

This repository is public, so anything in this file can be read by anyone, even with `"publish": false`. Neutral or good results can be added right away. Anything that looks like a failure is added only after the team has been told privately and about 3 working days have passed (with its answer or "no reply yet"), and only with Anthony's yes. Fixes are always added, with the date.

Every entry needs a `service` name and a `date` written like `2026-12-09`. An entry without them is left off the site, and the daily update says so in its log.

```json
{
  "publish": false,
  "date": "2026-12-09",
  "service": "Chutes",
  "netuid": 64,
  "rail": "Gamma",
  "paidUsd": 2.11,
  "arrived": true,
  "chargeMatched": true,
  "finding": "Worked with no sign-up. Credit showed in 30 seconds; 1% less credit than Gamma spent."
}
```

A finding about buying Gamma in general, not one purchase at one service, gets `"general": true`. It is shown as a short finding above the purchases table, with no price columns.

## Repeat checks

`checks.json` holds how many of our repeated test requests each service has answered, counted with `node scripts/hourly-checks.mjs <folder of purchase records>` and copied in by hand. `through` is the last day counted. Only rows with `"publish": true` appear on the site.

This file is public too. A service whose record includes requests that were not answered is not written into it at all, not even with `"publish": false`, until the team has been asked and Anthony has said yes. Such services are only counted in `held`, without their names.
