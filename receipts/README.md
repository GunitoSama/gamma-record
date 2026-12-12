# Receipts

`receipts.json` holds one entry per test purchase, written by hand. An entry only appears on the site once it has `"publish": true`.

This repository is public, so anything in this file can be read by anyone, even with `"publish": false`. Add an entry only after the team has been sent its result privately and its 48 hours have passed.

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
