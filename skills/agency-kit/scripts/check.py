"""Says what is set up, what is missing and what to do next. Changes nothing.

  python check.py          run it from the agency folder, or pass --dir
"""
import argparse, glob, importlib.util, json, os, re, shutil, sys

p = argparse.ArgumentParser(); p.add_argument("--dir", default="."); a = p.parse_args(); sys.stdout.reconfigure(encoding="utf-8")
PARTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "parts"); bad = 0


def say(ok, text, fix=""):
    global bad
    bad += ok is False
    print({True: "ok     ", False: "MISSING", None: "to do  "}[ok], text + ("" if ok or not fix else "  ->  " + fix))


have = lambda part: os.path.isdir(os.path.join(PARTS, part))
print("Tools")
say(sys.version_info >= (3, 9), f"Python {sys.version.split()[0]}", "install Python 3.9 or newer")
if have("leads"): [say(importlib.util.find_spec(m) is not None, "Python package " + m, f"python -m pip install {m}") for m in ("requests", "duckdb", "openpyxl")]
if have("os"): say(bool(shutil.which("node")), "Node.js (for the OS)", "install Node.js LTS from nodejs.org")

print("\nagency.json"); f = os.path.join(a.dir, "agency.json")
if not os.path.exists(f): say(False, "agency.json", "copy agency.example.json here and fill it in"); sys.exit(1)
try: c = json.load(open(f, encoding="utf-8"))
except ValueError as e: say(False, "agency.json cannot be read", str(e)); sys.exit(1)
g = c.get("agency", {})
for k in ("name", "prefix", "owner", "email", "city", "country", "timezone"): say(bool(g.get(k)), "agency." + k, "ask the owner")
say(bool(g.get("postal_address")) or None, "agency.postal_address", "needed before any cold email goes out")
say(isinstance(g.get("currencies"), list) and all(re.fullmatch("[A-Z]{3}", x) for x in g["currencies"]), "agency.currencies, first one is for reports", 'for example ["INR", "USD"]')
for k in ("niche", "sub_niche", "service", "unit", "units"): say(bool(c.get(k)), k, "ask the owner")
say(bool(c.get("packages")) and all(x.get("name") and x.get("price") for x in c["packages"]), "packages with prices", "ask the owner, never invent prices")
L = c.get("leads", {}); say(bool((L.get("places") or {}).get("types") and L["places"].get("areas")) or bool((L.get("podcasts") or {}).get("terms")), "leads: places or podcasts", "see parts/leads/GUIDE.md")
say(".example" not in json.dumps(g), "no made-up contact details left", "replace the example email")

print("\nDone so far")
say(bool(glob.glob(os.path.join(a.dir, "leads", "20*.csv"))) or None, "first lead list", "leads.py run")
say(bool(glob.glob(os.path.join(a.dir, "documents", "*.html"))) or None, "first document", "make_doc.py quote")
say(os.path.exists(os.path.join(a.dir, "os", "src", "Config.js")) or None, "OS copied into the agency folder", "parts/os/setup.py")
say(os.path.exists(os.path.join(a.dir, "os", ".clasp.json")) or None, "OS linked to Google", "parts/os/GUIDE.md")
gone = [x for x in ("leads", "outreach", "documents", "os", "schedule") if not have(x)]
if gone: print("\nNot in this version of the kit:", ", ".join(gone))
sys.exit(1 if bad else 0)
