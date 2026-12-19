// Who this OS belongs to. Written by setup.py from agency.json, so change it there and run setup.py again.
var AGENCY = {
  "name": "Demo Agency",
  "owner": "Sam",
  "prefix": "DEMO",
  "timezone": "Asia/Kolkata",
  "currencies": ["INR", "USD"],
  "unit": "video",
  "units": "videos",
  "trial": "Free sample",
  "accent": "#4a4fe0",
  "packages": "Starter | 4\nGrowth | 8",
  "opening_date": "2026-12-01",
  "tasks": []
};

var BASE = AGENCY.currencies[0]; // every report is in this currency
var TZ = AGENCY.timezone;
var PAY_METHODS = (BASE === 'INR' ? ['UPI'] : []).concat(['Bank', 'Card', 'PayPal', 'Cash', 'Other']);
