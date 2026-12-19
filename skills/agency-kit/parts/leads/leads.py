"""Finds new leads for any niche, from public sources, without an API key.

Sources: Overture Maps (64 million places worldwide), Apple Podcasts plus each show's public feed (coaches, founders, experts),
and anything Claude found by hand (add). Then it opens each lead's own website and notes only what it can really see.

  python leads.py run            collect, check and write this week's list
  python leads.py run --dry      the same, without saving who was used
  python leads.py test           a quick look: first area or search only, prints what it finds
  python leads.py add FILE.json  leads found by hand: [{"business", "website", "email", "email_at", "phone", "instagram", "area", "country", "name", "notes"}]
  python leads.py skip NAME ...  never suggest these again
  python leads.py types "Leeds, UK" dent   the kinds of business in an area, filtered by a word (for places.types)
  python leads.py status         how many are in the pool and which areas are used up

Run it from the folder that holds agency.json (or pass --dir). Output: leads/DATE.csv (import this) and leads/DATE.xlsx (read this).
"""
import argparse, unicodedata, concurrent.futures as cf, csv, datetime as dt, email.utils, html, json, os, re, sys, time
import urllib.parse as up
try:
    import duckdb, requests
except ImportError:
    sys.exit("Missing a Python package. Run: python -m pip install requests duckdb openpyxl")

UA = {"User-Agent": "Mozilla/5.0 (compatible; agency-kit-lead-finder/1.0)", "Accept-Language": "en;q=0.9,*;q=0.5"}
TODAY = dt.date.today()
STAC = "https://stac.overturemaps.org/"
REUSE_DAYS = 60   # an area or a podcast search is tried again after this long

# ---------- what counts as a gap ----------
# code: (what the list says, what the first email says). Every line must be true from the page alone.
GAPS = {
    "site_down": ("The website did not open when checked.", "I tried to open the {business} website and it did not load for me."),
    "no_website": ("No website on the public listing. Look them up before you say so.", ""),
    "not_mobile": ("The homepage is not set up for phones.", "I opened the {business} website on a phone and it shows the small desktop page."),
    "no_https": ("The website opens without a secure (https) address.", "I opened the {business} website and the browser marks it as not secure."),
    "old_footer": ("The footer still says {year}.", "I was on the {business} website and the footer still says {year}."),
    "no_description": ("The homepage has no description for Google.", "I looked up the {business} homepage and it has no description for Google to show in search."),
    "no_booking": ("No online booking found on the pages checked.", "I was on the {business} website and could not find a way to book online."),
    "no_chat": ("No WhatsApp or chat found on the pages checked.", "I was on the {business} website and could not find a WhatsApp or chat button."),
    "no_instagram": ("No Instagram link on the website.", "I was on the {business} website and could not find a link to an Instagram page."),
    "no_youtube": ("No YouTube link on the website.", "I was on the {business} website and could not find a link to any videos on YouTube."),
    "no_pixel": ("No Meta or Google tracking tag on the homepage.", "I looked at the {business} homepage and it has no Meta or Google tag, so ads cannot learn who visits."),
}
NEED_FULL_PAGE = {"no_booking", "no_chat", "no_instagram", "no_youtube", "no_pixel", "not_mobile", "no_description", "old_footer"}

BOOKING = re.compile(r"calendly|acuityscheduling|setmore|fresha|treatwell|booksy|simplybook|zocdoc|practo|doctolib|opentable|resy\.com|mindbody|vagaro|squareup\.com/appoint|cal\.com|hubspot\.com/meetings|book(ing)? ?(now|online|a|an|your)\b|schedule (a|an|your|now|online)|request (an? )?appointment|make (an? )?appointment|reserve (a|now|online)|online booking|portal\.dental|\bbook (consultation|appointment|free|visit|trial|class|session|table)|href=[\x22'][^\x22']*(booking|/book\b|book-|appointment|reserv|schedul)|>\s*(book|appointments?)\s*<", re.I)
CHAT = re.compile(r"wa\.me/|api\.whatsapp|whatsapp|tawk\.to|intercom|crisp\.chat|drift\.com|tidio|livechat|zendesk|messenger", re.I)
PIXEL = re.compile(r"fbq\(|connect\.facebook\.net|googletagmanager|gtag\(|google-analytics|googleadservices", re.I)
BADMAIL = re.compile(r"^(your|my|email|example|someone)(e?mail|name)?@|^your|sentry|wixpress|example\.|yourdomain|domain\.com|godaddy|squarespace|wordpress|shopify|\.(png|jpe?g|webp|gif|svg|css|js|couk|comau|coin|con|cmo|comm)$|email\.com$|yoursite|no-?reply|abuse@|privacy@|mysite|schema\.org|u003e|@\dx|@sentry|anchor\.fm|spotify|libsyn|buzzsprout|podbean|captivate|transistor|simplecast|megaphone|blubrry|spreaker|rss\.com|redcircle|acast|user@|name@|test@|john@doe|your@|info@mail", re.I)
MAIL = re.compile(r"[A-Za-z0-9._%+\-]{1,40}@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,10}")
FREEMAIL = re.compile(r"@(gmail|yahoo|outlook|hotmail|icloud|rediffmail|proton|me|aol|live|msn|gmx|web|t-online|orange|btinternet)\b", re.I)
# a listing often gives one of these as "website": a profile, a short link, a directory page. That is not the business's own site.
NOT_OWN = re.compile(r"(^|\.)(facebook|fb|instagram|youtube|youtu|linkedin|twitter|x|tiktok|whatsapp|wa|t|linktr|lnk|bit|tinyurl|g|goo|google|example|gmail|yahoo|rediffmail|hotmail|outlook|zomato|swiggy|justdial|indiamart|sulekha|practo|yelp|yell|tripadvisor|booking|nhs|patientopinion|denplan|goherbalife|amazon|apple|play|nas|maps)\.(com|co|in|io|me|ee|gl|be|uk|org|net|ink|ly|page|app|goo)\b", re.I)
FREE_SITE = re.compile(r"(^|\.)(wixsite\.com|business\.site|sites\.google\.com|weebly\.com|wordpress\.com|blogspot\.|myshopify\.com)", re.I)   # their own page, but many businesses share the domain
shared = lambda h: bool(NOT_OWN.search(h) or FREE_SITE.search(h))
PLAIN = set("the and for of at in by ltd llp limited pvt private inc company dental dentist dentistry dentists clinic clinics care centre center studio studios gym fitness yoga health wellness club practice surgery services service group academy classes shop store salon cafe restaurant hotel agency firm".split())
NETWORK = re.compile(r"iheart|\bnpr\b|\bbbc\b|wondery|spotify studios|gimlet|vox media|new york times|bloomberg|forbes|cnbc|harvard|mckinsey|audacy|cumulus|pushkin|university|ministry|church|barstool|audible|\bcnn\b|reuters|\bwsj\b", re.I)
COLUMNS = ["business", "name", "niche", "area", "country", "email", "phone", "website", "instagram", "priority", "saw", "subject", "body", "notes",
           "score", "gaps", "address", "facebook", "youtube", "linkedin", "email_at", "source"]


# ---------- small helpers ----------

def get(url, limit=4_000_000, timeout=9, total=20):
    """total is for the whole page: a server that drips one byte at a time must not hold up the list. Returns (text, final url, problem). problem: '' fine, 'dead' nobody answers at all, 'blocked' anything else."""
    try:
        with requests.get(url, headers=UA, timeout=timeout, stream=True) as r:
            if r.status_code in (404, 410): return "", r.url, "missing"
            if r.status_code != 200: return "", r.url, "blocked"
            if "html" not in r.headers.get("content-type", "html") and "xml" not in r.headers.get("content-type", ""): return "", r.url, "blocked"
            b, end = b"", time.monotonic() + total
            for c in r.iter_content(16384):
                b += c
                if len(b) > limit: return (b.decode("utf-8", "replace"), r.url, "") if "xml" in r.headers.get("content-type", "") else ("", r.url, "blocked")   # half a web page proves nothing is missing
                if time.monotonic() > end: return "", r.url, "blocked"
            enc = r.encoding if r.encoding and r.encoding.lower() != "iso-8859-1" else "utf-8"
            return b.decode(enc, "replace"), r.url, ""
    except (requests.ConnectionError, requests.exceptions.InvalidURL, UnicodeError) as e:
        return "", url, "dead" if re.search(r"getaddrinfo|Name or service|NameResolution|refused|No address", str(e)) else "blocked"
    except Exception:
        return "", url, "blocked"


def host(url): return up.urlparse(url if "://" in (url or "") else "http://" + (url or "")).netloc.lower().replace("www.", "")


def keys(l):
    """Two leads are the same business if any of these match. The OS uses the same rules."""
    k, phone, h = set(), re.sub(r"\D", "", l.get("phone") or "")[-9:], host(l.get("website"))
    if l.get("email"): k.add("mail:" + l["email"].lower())
    if len(phone) >= 7: k.add("tel:" + phone)
    if h and not shared(h): k.add("web:" + h)
    m = re.search(r"instagram\.com/([\w.]+)", l.get("instagram") or "", re.I)
    if m: k.add("ig:" + m[1].lower())
    return k


def names_them(l, site, text):
    """Does this website belong to this business? Map data sometimes links somebody else's. True if the address or the page carries its name."""
    flat = lambda x: re.sub(r"[^a-z0-9]", "", x.lower()); words = [w for w in re.findall(r"[^\W_]{3,}", l["business"].lower()) if w not in PLAIN and w not in l["area"].lower()]
    if not words: return flat(l["business"]) in flat(site + " " + text)
    hits = sum(w in site.lower() or bool(re.search(rf"\b{re.escape(w)}\b", text, re.I)) for w in words)
    return hits * 2 >= len(words) or flat(l["business"])[:14] in flat(site)


COUNTRY_END = {"uk": "United Kingdom", "ie": "Ireland", "au": "Australia", "nz": "New Zealand", "ca": "Canada", "za": "South Africa", "in": "India", "de": "Deutschland|Germany|Österreich", "fr": "France", "es": "España|Spain", "nl": "Nederland|Netherlands", "ae": "Emirates|الإمارات", "sg": "Singapore", "hk": "Hong Kong|China|香港", "pk": "Pakistan"}


def abroad(l, h):
    want = COUNTRY_END.get(h.rsplit(".", 1)[-1]); return bool(want and l["area"] != "Online" and l.get("country") and not re.search(want, l["country"], re.I))


def mails(t):
    out = []
    for h in re.findall(r'(?:data-cfemail="|email-protection#)([0-9a-f]{10,})', t):   # addresses Cloudflare scrambles for display
        try: x = int(h[:2], 16); out.append("".join(chr(int(h[i:i + 2], 16) ^ x) for i in range(2, len(h), 2)))
        except ValueError: pass
    out += [up.unquote(m).strip() for m in re.findall(r'mailto:([^"\'?>\s]+)', t)] + MAIL.findall(re.sub(r"<script.*?</script>|<style.*?</style>", " ", t, flags=re.S))
    return [m.lower().strip(".") for m in dict.fromkeys(out) if MAIL.fullmatch(m) and not BADMAIL.search(m)]


def social(t, k):
    pat = {"youtube": r"https?://(?:www\.)?youtube\.com/(?:@[\w.\-%]+|channel/[\w\-]+|c/[\w\-%]+|user/[\w\-]+)",
           "instagram": r"https?://(?:www\.)?instagram\.com/(?!p/|reel|explore|tv/|accounts|stories|share|embed)[\w.]{2,30}",
           "facebook": r"https?://(?:[a-z\-]+\.)?facebook\.com/(?!tr\b|sharer|share|plugins|dialog|v\d|policies|privacy)[\w.\-/]{3,60}",
           "linkedin": r"https?://(?:[a-z]{2,3}\.)?linkedin\.com/(?:in|company)/[\w\-%]+"}[k]
    m = re.findall(pat, t)
    return max(set(m), key=m.count).rstrip("./") if m else ""


def log(*a): print(*a, flush=True)


# ---------- source 1: local businesses from Overture Maps ----------

def locate(area, book):
    """The area's box and country. Asked once, then remembered."""
    if area not in book.boxes:
        r = requests.get("https://nominatim.openstreetmap.org/search", params={"q": area, "format": "jsonv2", "limit": 1, "addressdetails": 1, "accept-language": "en"}, headers={"User-Agent": "agency-kit-lead-finder/1.0"}, timeout=30)
        time.sleep(1.1)   # their limit is one request a second
        j = r.json() if r.ok else []
        if not j: return None
        s, n, w, e = map(float, j[0]["boundingbox"])
        book.boxes[area] = [w, s, e, n, j[0].get("address", {}).get("country", "")]
    w, s, e, n, country = book.boxes[area]
    if (n - s) * (e - w) > 4: sys.exit(f'"{area}" is too big for one search. Use cities or districts instead.')
    return (w, s, e, n), country


def overture(box, where, columns, args=(), tail=""):
    """Reads only the files that cover the box. One city takes about half a minute."""
    w, s, e, n = box
    rel = max(l["href"].rstrip("/").split("/")[-2] for l in requests.get(STAC + "catalog.json", timeout=30).json()["links"] if l["rel"] == "child")
    col = requests.get(f"{STAC}{rel}/places/place/collection.json", timeout=30).json()
    items = [l["href"] for l in col["links"] if l["rel"] == "item"]; boxes = col["extent"]["spatial"]["bbox"]; boxes = boxes[1:] if len(boxes) == len(items) + 1 else [None] * len(items)
    files = []
    for href, b in zip(items, boxes):
        if b and not (b[0] <= e and b[2] >= w and b[1] <= n and b[3] >= s): continue
        u = requests.get(up.urljoin(f"{STAC}{rel}/places/place/", href), timeout=30).json()["assets"]["aws"]["href"]
        files.append("s3://overturemaps-us-west-2/" + u.split("amazonaws.com/")[1])
    c = duckdb.connect()
    c.execute("install httpfs"); c.execute("load httpfs"); c.execute("set s3_region='us-west-2'"); c.execute("set enable_progress_bar=false"); c.execute("set threads=16")
    return c.execute(f"select {columns} from read_parquet({files}) where bbox.xmin between {w} and {e} and bbox.ymin between {s} and {n} and {where} {tail}", list(args)).fetchall()


def places(c, area, book):
    spot = locate(area, book)
    if not spot: log(f'  "{area}" was not found on the map. Check the spelling, add the country.'); return []
    box, country = spot
    try:
        rows = overture(box, "coalesce(operating_status, 'open') not like '%closed%' and confidence >= 0.4 and (list_has_any(taxonomy.hierarchy, ?) or taxonomy.primary in (select unnest(?)))",
                        "id, names.primary, taxonomy.primary, websites, phones, emails, socials, brand.wikidata, addresses[1].freeform, addresses[1].locality, addresses[1].postcode, confidence", (c["types"], c["types"]))
    except (duckdb.Error, requests.RequestException, KeyError, ValueError) as e: log("  map data not reached:", str(e)[:160]); return None
    yes, no = (re.compile(c[k], re.I) if c.get(k) else None for k in ("name_has", "name_not")); out = []
    for id_, name, kind, web, tel, mail, soc, brand, street, town, post, conf in rows:
        name = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", name or "")).strip()
        if not name or (brand and not c.get("chains")) or (yes and not yes.search(name)) or (no and no.search(name)): continue   # a branch of a chain cannot decide alone
        mail = next((m.lower() for m in mail or [] if MAIL.fullmatch(m) and not BADMAIL.search(m)), ""); soc = " ".join(soc or [])
        out.append(dict(business=name, area=area.split(",")[0].strip(), country=country, website=(web or [""])[0], email=mail, email_at="public map listing" if mail else "", phone=(tel or [""])[0],
                        instagram=social(soc, "instagram"), facebook=social(soc, "facebook"), address=", ".join(x for x in (street, town, post) if x), hours=conf >= .75, notes=(kind or "").replace("_", " "), source="Overture Maps " + id_))
    return out


# ---------- source 2: people with a show, from Apple Podcasts ----------

def podcasts(c, term, country):
    r = None
    for k in range(3):
        try:
            r = requests.get("https://itunes.apple.com/search", params=dict(term=term, media="podcast", country=country, limit=200), headers=UA, timeout=25)
            if r.ok: break
        except requests.RequestException: pass
        time.sleep(15 * (k + 1))
    time.sleep(3.2)   # Apple asks for about 20 searches a minute
    if r is None or not r.ok: return None
    shows = [x for x in r.json()["results"] if x.get("feedUrl") and x.get("trackCount", 0) >= c.get("min_episodes", 10) and not NETWORK.search(x.get("artistName", "") + " " + x["collectionName"])
             and (TODAY - dt.date.fromisoformat(x.get("releaseDate", "2000-01-01")[:10])).days <= 45]
    with cf.ThreadPoolExecutor(12) as ex: out = [x for x in ex.map(lambda x: feed(x, country), shows) if x]
    return out


def feed(x, country):
    t, _, _ = get(x["feedUrl"], 400_000, 20)
    if "<item" not in t: return None
    head, items = t[:t.find("<item")], t[t.find("<item"):]
    g = lambda pat: html.unescape(re.sub(r"<!\[CDATA\[|\]\]>", "", (re.search(pat, head, re.S) or ["", ""])[1])).strip()
    dates = []
    for p in re.findall(r"<pubDate>(.*?)</pubDate>", items, re.S):
        try: dates.append(email.utils.parsedate_to_datetime(re.sub(r"<!\[CDATA\[|\]\]>", "", p).strip()).date())
        except (ValueError, TypeError): pass
    n90 = sum((TODAY - d).days <= 90 for d in dates)
    mail = g(r"<itunes:email>(.*?)</itunes:email>").lower(); link = g(r"<link>(.*?)</link>")
    if re.search(r"anchor\.fm|spotify|libsyn|buzzsprout|podbean|spreaker|simplecast|rss\.com|transistor\.fm|captivate|youtube\.com|instagram\.com|linktr|apple\.com|acast|megaphone|audioboom|redcircle", link) or not link.startswith("http"):
        link = "https://" + mail.split("@")[1] if "@" in mail and not FREEMAIL.search(mail) and not BADMAIL.search(mail) else ""
    owner = g(r"<itunes:name>(.*?)</itunes:name>")
    return dict(business=x["collectionName"], name=owner if 1 < len(owner.split()) <= 3 and owner.lower() not in x["collectionName"].lower() else "", area="Online", country=country, website=link,
                email=mail if MAIL.fullmatch(mail) and not BADMAIL.search(mail) else "", email_at="public podcast feed", phone="", instagram=social(html.unescape(head), "instagram"), youtube=social(html.unescape(head), "youtube"),
                address="", hours=n90 >= 6, notes=f"{n90} episodes in the last 90 days", source=x.get("collectionViewUrl", ""))


# ---------- the lead's own website ----------

def check_site(l):
    """Adds contacts and what is missing. Says nothing about a page it could not really read."""
    gaps, url = [], l.get("website")
    if not url:
        return dict(l, found=["no_website"] if l["area"] != "Online" else [], read=False)
    if NOT_OWN.search(host(url)):
        k = next((k for k in ("instagram", "facebook", "youtube", "linkedin") if k in host(url)), ""); extra = {k: l.get(k) or social(url, k)} if k else {}
        return dict(l, website="", found=["no_website"] if l["area"] != "Online" else [], read=False, **extra)
    t, final, bad = get(url)
    if bad and url.startswith("https://"): t2, f2, b2 = get("http://" + url[8:]); t, final, bad = (t2, f2, b2) if not b2 else (t, final, bad)
    if bad == "dead":
        time.sleep(2); bad = get(url)[2]
        return dict(l, found=["site_down"] if bad == "dead" and names_them(l, host(url), "") else [], read=False)
    if bad or not t: return dict(l, found=[], read=False)
    pages = {final: t}; root = final
    links = [up.urljoin(root, html.unescape(h)) for h in re.findall(r'href=["\']([^"\'#]+)', t)]
    subs = [u for u in dict.fromkeys(links) if host(u) == host(root) and re.search(r"contact|about|team|kontakt|impressum|book|appointment", up.urlparse(u).path, re.I) and not re.search(r"\.(pdf|jpe?g|png|docx?)$", u, re.I)]
    for u in subs[:3]:
        s, f, b = get(u)
        if s: pages[f] = s
    raw = html.unescape(" ".join(pages.values())); text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S)))
    seen = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S)
    full = len(text) > 600 and not re.search(r"just a moment|enable javascript to|checking your browser|domain (is )?for sale|parked", text[:1500], re.I)
    own = host(root)
    if abroad(l, own) or not names_them(l, own, text): return dict(l, found=[], read=False, notes="; ".join(x for x in (l.get("notes"), "the linked website does not name them, look before you write") if x))
    cand = [(m, p) for p, s in pages.items() for m in mails(html.unescape(s))]
    cand.sort(key=lambda c: (own.split(".")[0] not in c[0].split("@")[1], not FREEMAIL.search(c[0]) and own.split(".")[0] not in c[0].split("@")[1], bool(re.search(r"^(support|press|legal|careers|jobs|billing|hr|webmaster|dpo|datenschutz)", c[0]))))
    # someone else's address on the page (the web designer, a supplier) is not a contact
    cand = [c for c in cand if own.split(".")[0] in c[0].split("@")[1] or FREEMAIL.search(c[0])]
    r = dict(l)
    if cand and (not r.get("email") or FREEMAIL.search(r["email"])): r["email"], r["email_at"] = cand[0]
    if not r.get("phone"):
        tel = re.findall(r'href=["\']tel:([^"\']+)', raw); r["phone"] = up.unquote(tel[0]).strip() if tel and len(re.sub(r"\D", "", tel[0])) >= 7 else ""
    for k in ("instagram", "facebook", "youtube", "linkedin"): r[k] = r.get(k) or social(raw, k)
    home = html.unescape(t); years = [int(y) for y in re.findall(r"(?:©|&copy;|copyright)[^<\d]{0,40}(?:20\d\d\s*[-–]\s*)?(20\d\d)", home, re.I)]
    r["year"] = max(years) if years else 0
    has = {"no_https": not final.startswith("https"), "not_mobile": not re.search(r'name=["\']?viewport', home, re.I), "no_description": not re.search(r'(name|property)=["\']?(og:)?description["\']?[^>]*content=["\']?\s*\w|content=["\']\s*\w[^>]*(name|property)=["\']?(og:)?description', home, re.I),
           "old_footer": 0 < r["year"] <= TODAY.year - 2, "no_booking": not BOOKING.search(raw), "no_chat": not CHAT.search(raw), "no_instagram": not r["instagram"] and not re.search("instagram", seen, re.I) and "instagram.com" not in raw,
           "no_youtube": not r["youtube"] and not re.search(r"youtube|youtu\.be", seen, re.I) and "youtube.com" not in raw,
           "no_pixel": not PIXEL.search(home) and not re.search(r"wixstatic|cdn\.shopify|squarespace", home)}   # those builders load the tags later, so the page does not show them
    return dict(r, found=[g for g, v in has.items() if v and (full or g not in NEED_FULL_PAGE)], read=full)


# ---------- scoring and first emails ----------

def rate(l, want):
    """Reachable, able to pay, and a gap this agency can close. Each part is worth about a third."""
    hit = [g for g in want if g in l["found"]]
    reach = (2.5 if l.get("email") and not FREEMAIL.search(l["email"]) else 2 if l.get("email") else 0) + (1 if l.get("phone") else 0)
    pay = (1.5 if l.get("read") else .5 if l.get("website") else 0) + (.75 if l.get("hours") else 0) + (.75 if sum(bool(l.get(k)) for k in ("instagram", "facebook", "youtube", "linkedin")) >= 2 else 0)
    gap = (2.5 if hit and hit[0] == want[0] else 1.75 if hit else 0) + min(1, .5 * max(0, len(hit) - 1))
    s = round(min(10, reach + pay + gap), 1)
    return dict(l, gaps=hit, score=s, priority="A" if s >= 7.5 and hit and l.get("email") else "B" if s >= 5 else "C")


def opener(l, cfg):
    o, biz = cfg.get("outreach", {}), re.split(r"\s[|–—-]\s|[|,(]", l["business"])[0].strip() or l["business"]
    line = next((GAPS[g][1] for g in l["gaps"] if GAPS[g][1]), "").format(business=biz, year=l.get("year", ""))
    if not line: line = "[One true line about what you saw on their page.]"
    hi = "Hi " + (l["name"].split()[0] if l.get("name") and not re.match(r"(dr|mr|mrs|ms|prof)\b", l["name"], re.I) else l["name"] if l.get("name") else f"{biz} team")
    subject = o.get("subject", "A thought for {business}").format(business=biz)[:90]
    return subject, "\n\n".join(x for x in (hi + ",", line, o.get("pitch", "").strip() or "[One line on what you do for businesses like theirs.]", o.get("offer", "").strip() or "[One easy question to end on.]") if x)


# ---------- the week's list ----------

class Book:
    """Everything ever found (pool), and who was already handed over (used)."""
    def __init__(self, folder):
        self.dir = os.path.join(folder, "leads"); os.makedirs(self.dir, exist_ok=True); self.path = os.path.join(self.dir, "state.json")
        d = {}
        if os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as f: d = json.load(f)
        self.pool, self.used, self.done = d.get("pool", []), set(d.get("used", [])), d.get("done", {})
        self.boxes, self.raw = d.get("boxes", {}), d.get("raw", [])   # raw: found, website not opened yet

    def save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f: json.dump(dict(pool=self.pool, used=sorted(self.used), done=self.done, boxes=self.boxes, raw=self.raw), f, ensure_ascii=False, indent=0)
        os.replace(tmp, self.path)

    def fresh(self, found):
        """Drops repeats inside the batch, in the pool and from earlier lists."""
        seen = set(self.used).union(*(keys(p) for p in self.pool)) if self.pool else set(self.used); out = []
        for l in found:
            k = keys(l)
            if k & seen or (not k and "name:" + l["business"].lower() + l["area"].lower() in seen): continue
            seen |= k or {"name:" + l["business"].lower() + l["area"].lower()}; out.append(l)
        return out

    def queue(self, found):
        """Puts new businesses in line, the best documented ones first."""
        new = [l for l in self.fresh(found + self.raw) if l.get("website") or l.get("email") or l.get("phone") or l.get("instagram")]
        self.raw = sorted(new, key=lambda l: (not l.get("website"), not l.get("email"), not l.get("phone")))
        return len(new)

    def check(self, n=120):
        """Opens the next n websites and keeps whoever can be reached."""
        now, self.raw = self.raw[:n], self.raw[n:]
        with cf.ThreadPoolExecutor(24) as ex: done = list(ex.map(check_site, now))
        kept = self.fresh([l for l in done if l.get("email") or l.get("phone") or l.get("instagram")])   # two entries can share one website
        self.pool += kept
        return len(kept)


def ready(book, cfg):
    L = cfg["leads"]; want = [g for g in L.get("gaps", []) if g in GAPS]; must = L.get("must_have", "any"); out = []
    for l in book.pool:
        if keys(l) & book.used: continue
        if must != "any" and not l.get(must): continue
        out.append(rate(l, want))
    return sorted(out, key=lambda l: -l["score"])


def jobs(cfg, book):
    """The searches still open, the ones never done first."""
    L, out = cfg["leads"], []
    for a in (L.get("places") or {}).get("areas", []): out.append((f"place|{a}|{','.join(L['places']['types'])}", "place", (a,)))
    for c in (L.get("podcasts") or {}).get("countries", []):
        for t in L["podcasts"]["terms"]: out.append((f"podcast|{t}|{c}", "podcast", (t, c)))
    age = lambda j: (TODAY - dt.date.fromisoformat(book.done.get(j[0], "2000-01-01"))).days
    return [j for j in out if age(j) > REUSE_DAYS]


def run(cfg, folder, a):
    book, L = Book(folder), cfg["leads"]; target = a.target or L.get("target", 200); todo = jobs(cfg, book); n = len(ready(book, cfg))
    if n: log(f"{n} unused leads are already in the pool.")
    # some spare leads let the weakest ones wait, so the list is picked and not just filled
    while n < target * 1.25 and (book.raw or todo):
        if not book.raw:
            key, kind, args = todo.pop(0); log(f"Searching: {', '.join(args)}")
            found = places(L["places"], *args, book) if kind == "place" else podcasts(L["podcasts"], *args)
            if found is None: log("  skipped, the server did not answer. It stays on the list for next time."); continue
            log(f"  {len(found)} found, {book.queue(found)} of them new"); book.done[key] = TODAY.isoformat()
        else:
            k = len(book.raw[:120]); ok = book.check(); n = len(ready(book, cfg)); log(f"  {k} websites checked, {ok} can be reached. Ready: {n}")
        if not a.dry: book.save()
    week = ready(book, cfg)[:target]
    for l in [l for l in week if l["priority"] == "A"][max(10, len(week) // 4):]: l["priority"] = "B"   # A means "write to these first", so it stays a short list
    if not week: sys.exit("No leads. Check leads.places.types and areas in agency.json, or add some by hand with: leads.py add")
    path = write(week, cfg, folder, book.dir)
    if not a.dry:
        for l in week: book.used |= keys(l)
        book.pool = [l for l in book.pool if not keys(l) & book.used]; book.save()
    by = {p: sum(l["priority"] == p for l in week) for p in "ABC"}
    log(f"\n{len(week)} leads: {by['A']} A, {by['B']} B, {by['C']} C. {sum(bool(l.get('email')) for l in week)} with an email, {sum(bool(l.get('phone')) for l in week)} with a phone.")
    log(path + ".csv  (import into the OS)\n" + path + ".xlsx  (for reading)")
    if len(week) < target: log(f"SHORT by {target - len(week)}. Nothing was made up to fill it. Add more areas, types or podcast searches to agency.json, or find more by hand and use: leads.py add")
    left = len(jobs(cfg, book))
    if left < 3: log(f"Only {left} unused searches left. Add new areas or terms before next week.")


def saw(l):
    return " ".join(GAPS[g][0].format(year=l.get("year", "")) for g in l["gaps"]) or ("Website checked, nothing on your gap list." if l.get("read") else "Website not checked by the script. Look before you write.")


def write(week, cfg, folder, out):
    base = os.path.join(out, TODAY.isoformat()); n = 2
    while os.path.exists(base + ".csv"): base = os.path.join(out, f"{TODAY.isoformat()}_{n}"); n += 1
    safe = lambda v: "'" + v if isinstance(v, str) and v[:1] in ("=", "@", "\t") else v   # a name must not run as a formula
    rows = []
    for l in week:
        s, b = opener(l, cfg) if l.get("email") else ("", "")
        r = dict(l, niche=cfg.get("sub_niche") or cfg.get("niche", ""), saw=saw(l), subject=s, body=b, gaps=", ".join(l["gaps"]))
        rows.append({k: safe(r.get(k) or "") for k in COLUMNS})
    with open(base + ".csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, COLUMNS); w.writeheader(); w.writerows(rows)
    try: workbook(rows, cfg, base + ".xlsx")
    except ImportError: log("No Excel file: run python -m pip install openpyxl")
    return base


def workbook(rows, cfg, path):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter as col
    from openpyxl.worksheet.datavalidation import DataValidation
    head, line = PatternFill("solid", fgColor="1B2A4A"), Border(bottom=Side(style="thin", color="E3E7EF")); wb = Workbook(); me = wb.active; me.title = "Read me"

    def sheet(title, cols, height):
        w = wb.create_sheet(title)
        for c, (name, width, key) in enumerate(cols, 1):
            x = w.cell(1, c, name); x.font = Font(name="Arial", bold=True, color="FFFFFF", size=10); x.fill = head; x.alignment = Alignment(wrap_text=True, vertical="center"); w.column_dimensions[col(c)].width = width
        for i, r in enumerate(rows, 2):
            for c, (name, _, key) in enumerate(cols, 1):
                v = i - 1 if key == "#" else "New" if key == "status" else r.get(key) or None
                x = w.cell(i, c, v); x.font = Font(name="Arial", size=10); x.border = line; x.alignment = Alignment(wrap_text=key not in ("website", "instagram", "youtube", "facebook", "linkedin", "source", "email"), vertical="top")
                if isinstance(v, str) and v.startswith("http"): x.hyperlink = v; x.font = Font(name="Arial", size=10, color="1155CC", underline="single")
                if key == "priority": x.fill = PatternFill("solid", fgColor={"A": "CDEBD5", "B": "FFF0C2"}.get(v, "ECEEF2"))
            w.row_dimensions[i].height = height
        w.freeze_panes = "D2"; w.auto_filter.ref = f"A1:{col(len(cols))}{len(rows) + 1}"
        return w
    w = sheet("Leads", [("#", 5, "#"), ("Priority", 9, "priority"), ("Business", 34, "business"), ("Status", 15, "status"), ("Person", 20, "name"), ("Email", 32, "email"), ("Phone", 19, "phone"), ("Area", 16, "area"), ("What we saw", 46, "saw"), ("Website", 34, "website"),
                        ("Instagram", 34, "instagram"), ("Facebook", 26, "facebook"), ("YouTube", 26, "youtube"), ("LinkedIn", 26, "linkedin"), ("Address", 38, "address"), ("Score of 10", 8, "score"), ("Notes", 30, "notes"), ("Email found at", 34, "email_at"), ("Source", 30, "source")], 44)
    d = DataValidation(type="list", formula1='"New,Contacted,Replied,Meeting,Won,Not interested"', allow_blank=True); w.add_data_validation(d); d.add(f"D2:D{len(rows) + 1}")
    sheet("First emails", [("#", 5, "#"), ("Priority", 9, "priority"), ("Business", 34, "business"), ("Email", 32, "email"), ("Subject", 36, "subject"), ("Email text (read it, fill the [brackets])", 90, "body")], 150)
    notes = [(cfg["agency"]["name"] + " leads", TODAY.isoformat()), ("What this is", f"{len(rows)} {cfg.get('sub_niche') or cfg.get('niche', '')} nobody on an earlier list."), ("Who first", "A, then B. A means: has an email, a working business, and a gap you can fix."),
             ("What we saw", "A script read their homepage and up to three more pages. It can miss things, so open the site before you write."), ("Contacts", "From their public listing, their own website or their own podcast feed. Never guessed. Blank means nothing public was found."),
             ("Writing to them", "One person at a time, one true line about them, and stop when they say no. Check the cold email and calling rules of their country."), ("Source", "Local listings come from the Overture Maps Foundation (overturemaps.org), which combines open data from Meta, Microsoft, Foursquare and others.")]
    for i, (a, b) in enumerate(notes, 1):
        x = me.cell(i, 1, a); x.font = Font(name="Arial", bold=True, size=14 if i == 1 else 10); y = me.cell(i, 2, b); y.font = Font(name="Arial", size=10); y.alignment = Alignment(wrap_text=True, vertical="top"); x.alignment = Alignment(vertical="top")
    me.column_dimensions["A"].width = 30; me.column_dimensions["B"].width = 100; me.sheet_view.showGridLines = False; wb.active = 1; wb.save(path)


# ---------- commands ----------

def quick(cfg, folder, a):
    book = Book(folder); todo = jobs(cfg, book)
    if not todo: sys.exit("Every search in agency.json was used in the last 60 days.")
    _, kind, args = todo[0]; log("Trying:", ", ".join(args)); L = cfg["leads"]
    found = places(L["places"], *args, book) if kind == "place" else podcasts(L["podcasts"], *args)
    if found is None: sys.exit("The server did not answer. Try again in a few minutes.")
    log(len(found), "found,", sum(bool(l.get("website")) for l in found), "with a website,", sum(bool(l.get("phone")) for l in found), "with a phone")
    book.pool, book.raw = [], []; book.queue(found); book.check(25)
    for l in ready(book, cfg)[:12]: log(f"{l['priority']} {l['score']:>4} | {l['business'][:36]} | {l.get('email') or '-'} | {l.get('phone') or '-'} | {saw(l)[:110]}")


def add(cfg, folder, a):
    book, good = Book(folder), []
    for l in json.load(open(a.args[0], encoding="utf-8")):
        l = {k: str(v).strip() for k, v in l.items() if v}
        if not l.get("business"): log("left out, no business name:", str(l)[:80]); continue
        if l.get("email") and not MAIL.fullmatch(l["email"]): log("left out a bad email for", l["business"]); l.pop("email")
        good.append(dict(dict(area="", country="", phone="", email="", website="", instagram="", address="", hours=False, source="found by hand"), **l))
    rest, book.raw = book.raw, []; c = book.queue(good); k = book.check(len(good)); book.raw = rest; book.save(); log(f"{len(good)} read, {c} new, {k} can be reached and are in the pool for the next list.")


def skip(cfg, folder, a):
    book = Book(folder)
    for q in a.args:
        m = [l for l in book.pool if q.lower() in l["business"].lower()]
        for l in m: book.used |= keys(l)
        log(q + ":", len(m), "will not come up again")
    book.pool = [l for l in book.pool if not keys(l) & book.used]; book.save()


def types(cfg, folder, a):
    book = Book(folder); spot = locate(a.args[0], book); word = a.args[1] if len(a.args) > 1 else ""
    if not spot: sys.exit("That area was not found on the map.")
    for k, n, web, tel, mail in overture(spot[0], "taxonomy.primary ilike ?", "taxonomy.primary, count(*), count(websites), count(phones), count(emails)", [f"%{word}%"], "group by 1 order by 2 desc limit 40"):
        log(f"{k:<40}{n:>6} places, {web} with a website, {tel} with a phone, {mail} with an email")


def status(cfg, folder, a):
    book = Book(folder); R = ready(book, cfg); log(len(R), "unused leads ready,", sum(l["priority"] == "A" for l in R), "of them A.", len(book.raw), "more found and not checked yet.", len(jobs(cfg, book)), "searches not used in the last", REUSE_DAYS, "days.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("cmd", choices=["run", "test", "types", "add", "skip", "status"]); p.add_argument("args", nargs="*"); p.add_argument("--dir", default="."); p.add_argument("--target", type=int); p.add_argument("--dry", action="store_true")
    a = p.parse_args(); f = os.path.join(a.dir, "agency.json")
    if not os.path.exists(f): sys.exit("No agency.json here. Run this from your agency folder, or pass --dir.")
    cfg = json.load(open(f, encoding="utf-8"))
    {"run": run, "test": quick, "types": types, "add": add, "skip": skip, "status": status}[a.cmd](cfg, a.dir, a)
