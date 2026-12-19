"""Puts a copy of the OS into the agency folder, with the agency's own name, currency, packages and tasks.

  python setup.py          makes or updates ./os (run it from the folder that holds agency.json, or pass --dir)

Run it again after changing agency.json. It never touches ./os/.clasp.json, which links the folder to the owner's Google project.
"""
import argparse, datetime as dt, json, os, re, shutil, sys

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("--dir", default="."); a = p.parse_args()
sys.stdout.reconfigure(encoding="utf-8")
cfg = json.load(open(os.path.join(a.dir, "agency.json"), encoding="utf-8")); g = cfg["agency"]
here, out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app"), os.path.join(a.dir, "os")
prefix = re.sub(r"[^A-Z0-9]", "", g.get("prefix", "").upper())[:6]
if not prefix: sys.exit("agency.prefix is missing. Two to four letters, for order numbers like NL-0001.")
old = os.path.join(out, "src", "Config.js"); start = re.search(r'"opening_date": "([\d-]+)"', open(old, encoding="utf-8").read()) if os.path.exists(old) else None
conf = {"name": g["name"], "owner": g["owner"], "prefix": prefix, "timezone": g["timezone"], "currencies": g["currencies"], "unit": cfg["unit"], "units": cfg["units"], "trial": cfg.get("trial") or "Free sample",
        "accent": g.get("accent", "#4a4fe0"), "packages": "\n".join(f"{x['name']} | {x.get('quantity', '')}" for x in cfg.get("packages", [])),
        "opening_date": start[1] if start else dt.date.today().replace(day=1).isoformat(), "tasks": cfg.get("tasks", [])}
shutil.copytree(here, out, dirs_exist_ok=True)
src = os.path.join(out, "src", "Config.js"); t = open(src, encoding="utf-8").read()
t = re.sub(r"var AGENCY = \{.*?\n\};", lambda m: "var AGENCY = " + json.dumps(conf, ensure_ascii=False, indent=2) + ";", t, count=1, flags=re.S)
open(src, "w", encoding="utf-8", newline="\n").write(t)
m = os.path.join(out, "src", "appsscript.json"); j = json.load(open(m)); j["timeZone"] = g["timezone"]; json.dump(j, open(m, "w", newline="\n"), indent=2)
print("OS ready in", os.path.abspath(out))
print("See it now with made-up data:  node tools/dev-server.js   (from that folder, opens http://localhost:5180)")
print("Put it online:                 follow parts/os/GUIDE.md, or already linked: npx @google/clasp push" if not os.path.exists(os.path.join(out, ".clasp.json")) else "Already linked to Google. Push this version: npx @google/clasp push, then update-deployment")
