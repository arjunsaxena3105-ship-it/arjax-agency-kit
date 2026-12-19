"""Makes a quotation, service agreement, invoice or receipt as a PDF, in the agency's own name and colour.

  python make_doc.py quote     client.json
  python make_doc.py agreement client.json
  python make_doc.py invoice   client.json
  python make_doc.py receipt   client.json

Run it from the folder that holds agency.json (or pass --dir). client.json is described in GUIDE.md.
Output: documents/<number> <client>.pdf, plus the .html it was made from. --no-pdf writes the html only.
"""
import argparse, base64, datetime as dt, html, json, mimetypes, os, re, shutil, subprocess, sys, tempfile

KINDS = {"quote": ("Quotation", "Q"), "agreement": ("Service agreement", "A"), "invoice": ("Invoice", "I"), "receipt": ("Receipt", "R")}
SIGNS = {"INR": "₹", "USD": "$", "GBP": "£", "EUR": "€", "AUD": "A$", "CAD": "C$", "NZD": "NZ$", "SGD": "S$", "AED": "AED ", "ZAR": "R", "JPY": "¥", "CHF": "CHF "}
e = lambda s: html.escape(str(s if s is not None else ""))


def money(n, cur):
    n = round(float(n), 2); whole, cents = f"{abs(n):.2f}".split(".")
    if cur == "INR" and len(whole) > 3: whole = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", whole[:-3]) + "," + whole[-3:]
    else: whole = f"{int(whole):,}"
    return ("-" if n < 0 else "") + SIGNS.get(cur, cur + " ") + whole + ("" if cents == "00" else "." + cents)


def day(s):
    d = dt.date.fromisoformat(s) if isinstance(s, str) else s
    return f"{d.day} {d:%b %Y}"


def need(d, *names):
    miss = [n for n in names if d.get(n) in (None, "", [])]
    if miss: sys.exit("Missing in the client file: " + ", ".join(miss) + ". Ask for it, do not guess.")


def lines(items, tag="ul"): return f"<{tag}>" + "".join(f"<li>{e(i)}</li>" for i in items) + f"</{tag}>"


def lead_in(s):
    """'Footage: text' gets a bold first word."""
    m = re.match(r"([^:]{2,40}): (.+)", s, re.S)
    return f"<li><b>{e(m[1])}:</b> {e(m[2])}</li>" if m else f"<li>{e(s)}</li>"


CSS = """
@page { size: A4; margin: 0 }
* { box-sizing: border-box; margin: 0; padding: 0 }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact }
body { font: 400 10.4pt/1.5 Manrope, 'Segoe UI', Arial, sans-serif; color: #1f2a2c; background: PAPER }
.page { width: 210mm; min-height: 297mm; padding: 15mm; position: relative; break-after: page; background: PAPER }
.page:last-child { break-after: auto }
.bar { display: flex; justify-content: space-between; padding-bottom: 5mm; border-bottom: 1.2px solid #1f2a2c; letter-spacing: .2em; font-size: 8.6pt; text-transform: uppercase }
.bar b { font-weight: 700 } .bar span { color: #5d6a6c; letter-spacing: .14em }
.serif, h1, h2 { font-family: 'Cormorant Garamond', Georgia, serif; font-weight: 500; line-height: 1.08 }
.kick { color: ACCENT; letter-spacing: .18em; font-size: 8.6pt; font-weight: 700; text-transform: uppercase; margin: 6mm 0 2mm }
h1 { font-size: 41pt; letter-spacing: -.01em } h1 i, h2 i { color: ACCENT; font-weight: 500 }
h2 { font-size: 21pt; margin: 7mm 0 3mm }
.sub { color: #5d6a6c; max-width: 165mm; margin-top: 3mm }
.meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5mm; border: solid #d8d5cd; border-width: 1px 0; padding: 4mm 0; margin: 6mm 0 }
.meta small, .tag { display: block; color: #5d6a6c; letter-spacing: .14em; font-size: 7.4pt; text-transform: uppercase } .meta b { font-weight: 600; overflow-wrap: anywhere }
.cards { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5mm 4.5mm }
.card { border: 1px solid #d8d5cd; border-radius: 4.5mm; background: #fffefb; padding: 6mm; position: relative; break-inside: avoid }
.card .name { display: flex; justify-content: space-between; align-items: baseline; gap: 3mm; font-size: 19pt; margin: 2mm 0 1mm } .card .qty { font-weight: 700; border-bottom: 1px solid #d8d5cd; padding-bottom: 2.5mm; margin-bottom: 3mm }
.card li { list-style: none; padding-left: 4.5mm; position: relative; margin: 1.6mm 0; font-size: 9.6pt } .card li::before { content: ''; position: absolute; left: 0; top: 2.2mm; width: 1.5mm; height: 1.5mm; border-radius: 50%; background: ACCENT }
.hot { background: #1f2a2c; color: #fffefb; border-color: #1f2a2c } .hot .tag { color: #c6cfcf } .hot .qty { border-color: #4a5658 } .hot li::before { background: #fffefb }
.flag { position: absolute; top: -3.2mm; right: 6mm; background: ACCENT; color: #fff; border-radius: 4mm; padding: 1mm 3.4mm; font-size: 7.2pt; font-weight: 700; letter-spacing: .13em; text-transform: uppercase }
table { width: 100%; border-collapse: collapse; background: #fffefb } th, td { text-align: left; padding: 2.1mm 3.5mm; border: 1px solid #e2dfd7; vertical-align: top } th { font-weight: 600; color: #5d6a6c; background: #f1eee7 } .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap } .compare td:not(:first-child), .compare th:not(:first-child) { text-align: center } .total td { font-weight: 700; font-size: 12pt }
.steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4.5mm } .steps div { border-top: 2px solid #1f2a2c; padding-top: 2.5mm; font-size: 9.2pt; color: #5d6a6c } .steps b { display: block; color: #1f2a2c; font-size: 10.4pt } .steps i { font: 500 15pt 'Cormorant Garamond', Georgia, serif; color: ACCENT }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 9mm } ol.terms { padding-left: 5mm; font-size: 9.4pt } ol.terms li { margin: 1.2mm 0 } ol.terms li::marker { color: ACCENT; font-weight: 700 }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; margin-top: 5mm } .sign { border-bottom: 1.2px solid #1f2a2c; height: 22mm; display: flex; align-items: flex-end } .sign img { max-height: 21mm; max-width: 100% } .signs small { color: #5d6a6c }
.foot { border-top: 1px solid #d8d5cd; padding-top: 4mm; margin-top: 8mm; display: flex; justify-content: space-between; align-items: baseline; font-size: 9pt; color: #5d6a6c } .foot .serif { font-size: 15pt; font-style: italic; color: #1f2a2c }
.paid { display: inline-block; border: 2px solid ACCENT; color: ACCENT; font-weight: 700; letter-spacing: .16em; padding: 1.5mm 5mm; border-radius: 2mm; margin-top: 6mm }
.doc .page { min-height: 0; padding: 0 } .doc h1 { font-size: 27pt; margin-bottom: 2mm } .doc h2 { font-size: 17pt; margin: 7mm 0 2mm; break-after: avoid } .doc p { margin: 2mm 0 } .doc ul, .doc ol { padding-left: 6mm } .doc li { margin: 1.4mm 0 } .doc table { margin: 3mm 0 } .doc tr, .doc li { break-inside: avoid }
"""


# A page with a little too much on it is scaled down to one sheet instead of spilling one line onto the next.
FIT = """<script>document.fonts.ready.then(function () { document.querySelectorAll('.page').forEach(function (p) {
  var d = document.createElement('div'), z = 1; while (p.firstChild) d.appendChild(p.firstChild); p.appendChild(d);
  while (p.scrollHeight > 1123 && z > .7) { z -= .02; d.style.zoom = z; } }); });</script>"""


def shell(cfg, title, body, flowing=False):
    accent = cfg["agency"].get("accent", "#1f5f5b")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", accent): sys.exit("agency.accent must look like #1f5f5b")
    css = CSS.replace("ACCENT", accent).replace("PAPER", "#ffffff" if flowing else "#f4f1eb")
    if flowing: css = css.replace("@page { size: A4; margin: 0 }", "@page { size: A4; margin: 20mm 20mm 18mm; @bottom-right { content: counter(page) ' / ' counter(pages); font: 8pt Arial; color: #888 } }")
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{e(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;1,500&family=Manrope:wght@400;600;700&display=swap">
<style>{css}</style></head><body class="{'doc' if flowing else ''}">{body}{'' if flowing else FIT}</body></html>"""


def signature(cfg, folder):
    p = cfg["documents"].get("signature_image")
    if not p: return ""
    p = os.path.join(folder, p)
    if not os.path.exists(p): sys.exit("The signature image was not found: " + p)
    return f'<img alt="" src="data:{mimetypes.guess_type(p)[0] or "image/png"};base64,{base64.b64encode(open(p, "rb").read()).decode()}">'


def foot(a, text): return f'<div class="foot"><span class="serif">{e(text)}</span><span>{e(" · ".join(x for x in (a.get("phone"), a.get("email")) if x))}</span></div>'


def title_html(name):
    """The last word in italics, as on the cover of the quotation."""
    w = name.split(); return e(" ".join(w[:-1])) + " <i>" + e(w[-1]) + "</i>" if len(w) > 1 else "<i>" + e(name) + "</i>"


def quote(cfg, c, no, folder):
    a, d = cfg["agency"], cfg["documents"]; packs = c.get("packages") or cfg["packages"]; cur = c.get("currency") or a["currencies"][0]; need(c, "client")
    if not packs: sys.exit("No packages. Add them to agency.json or to the client file.")
    for p in packs: need(p, "name", "price")
    made = c.get("date") or dt.date.today().isoformat(); until = c.get("valid_until") or (dt.date.fromisoformat(made) + dt.timedelta(days=d.get("valid_days", 7))).isoformat()
    qty = lambda p: f"{p['quantity']} {cfg['unit'] if p['quantity'] == 1 else cfg['units']}" if p.get("quantity") else ""
    before = {id(p): packs[i - 1]["name"] for i, p in enumerate(packs) if i and p.get("includes_previous")}
    card = lambda p: f"""<div class="card {'hot' if p.get('highlight') else ''}">{f'<span class="flag">{e(p["tag"])}</span>' if p.get('tag') else ''}<span class="tag">{e(p.get('note', ''))}</span>
<div class="name serif"><span>{e(p['name'])}</span><span>{money(p['price'], cur)}</span></div><div class="qty">{e(qty(p))}</div>{lines(([f'Everything in {before[id(p)]}, plus'] if id(p) in before else []) + p.get('items', []))}</div>"""
    own = []   # what each package holds, with what it takes over from the one before; counts have their own row
    for i, p in enumerate(packs): own.append((own[-1] if id(p) in before else []) + [x for x in p.get("items", []) if not x[:1].isdigit()])
    every = list(dict.fromkeys(i for x in own for i in x))
    rows = [("Price", [f"<b>{money(p['price'], cur)}</b>" for p in packs]), (cfg["units"].capitalize(), [e(p.get("quantity") or "—") for p in packs])] + ([("Duration", [e(p["note"]) for p in packs])] if all(p.get("note") for p in packs) else [])
    rows += [(i, ["✓" if i in x else "—" for x in own]) for i in every[:9]] if len(packs) > 1 else []
    table = "<table class='compare'><tr><th>Included</th>" + "".join(f"<th class='serif' style='font-size:13pt'>{e(p['name'])}</th>" for p in packs) + "</tr>" + "".join(f"<tr><td>{e(n)}</td>" + "".join(f"<td>{v}</td>" for v in vs) + "</tr>" for n, vs in rows) + "</table>"
    short = len(packs) <= 2   # room for the steps on page 1
    steps = c.get("steps") or cfg["documents"].get("steps") or [["Say yes", "Pick a package and sign below."], ["Start", f"We begin once the {d.get('advance_percent', 50)}% advance arrives."], ["Review", f"You see the work and send your changes."], ["Finish", "Final files reach you after the balance."]]
    adv, rev = d.get("advance_percent", 50), d.get("revisions", 2)
    terms = ([f"{adv}% advance to start, balance on delivery."] if 0 < adv < 100 else ["Full payment before work starts."] if adv == 100 else []) + [f"Up to {rev} round{'s' * (rev != 1)} of changes per {cfg['unit']}."] + d.get("terms", []) + c.get("terms", []) + [f"This quotation is valid until {day(until)}."]
    how = '<h2>How it <i>works</i></h2><div class="steps">' + ''.join(f'<div><i>{n:02}</i><b>{e(s[0])}</b>{e(s[1])}</div>' for n, s in enumerate(steps[:4], 1)) + '</div>'
    bar = lambda x: f'<div class="bar"><b>{e(a["name"])}</b><span>Quotation no. {e(no)}{x}</span></div>'
    body = f"""<section class="page">{bar('')}<p class="kick">{e(c.get('headline') or cfg['service'] + ' proposal')}</p><h1>{title_html(c['client'])}</h1><p class="sub">{e(c.get('summary', ''))}</p>
<div class="meta"><div><small>Prepared for</small><b>{e(c['client'])}</b></div><div><small>Prepared by</small><b>{e(a['name'])}</b></div><div><small>Date</small><b>{day(made)}</b></div><div><small>Valid until</small><b>{day(until)}</b></div></div>
<div class="cards">{''.join(map(card, packs))}</div>{how if short else ''}</section>
<section class="page">{bar(' · Page 2 of 2')}<h2>Compare <i>packages</i></h2>{table}{'' if short else how}
<div class="two"><div><h2>Terms</h2><ol class="terms">{''.join(f'<li>{e(x)}</li>' for x in terms)}</ol></div><div><h2>Acceptance</h2><p>Package chosen: ______________________</p><div class="signs"><div><div class="sign"></div><small>For {e(c['client'])}</small></div><div><div class="sign">{signature(cfg, folder)}</div><small>For {e(a['name'])}</small></div></div></div></div>
{foot(a, 'Thank you. We look forward to working with you.')}</section>"""
    return shell(cfg, f"Quotation {no} for {c['client']}", body)


def agreement(cfg, c, no, folder):
    a, d = cfg["agency"], cfg["documents"]; need(c, "client", "client_person", "deliverables", "fee", "term"); need(d, "jurisdiction")
    cur, me, them = c.get("currency") or a["currencies"][0], a["name"], c.get("client_word") or d.get("client_word") or "the Client"; Them = them[0].upper() + them[1:]
    fee, adv = float(c["fee"]), c.get("advance_percent", d.get("advance_percent", 50)); first = round(fee * adv / 100, 2); rev = c.get("revisions", d.get("revisions", 2)); monthly = bool(c.get("monthly"))
    per = (" per month" if "month" in c["term"] else f" per {c['term']}") if monthly else ""; made = c.get("date") or dt.date.today().isoformat()
    pays = ([("Advance", adv, first, "Received on " + day(c["advance_received"]) if c.get("advance_received") else "Due before work starts")] if first else []) + ([("Balance", 100 - adv, fee - first, c.get("balance_due") or "Due within 3 days of the last delivery")] if fee - first > 0.004 else [])
    ul = lambda L: "<ul>" + "".join(map(lead_in, L)) + "</ul>"
    duties = c.get("client_duties") or [f"Send {me} everything needed for the work on time.", "Check that all facts, claims and prices in the work are right before it is published.", "Review each item and send changes within 3 days."]
    sections = [
        ("Parties", f"<p><b>Service provider:</b> {e(me)}, represented by {e(a['owner'])}, {e(a['city'])}, {e(a['country'])}. {e(' · '.join(x for x in (a.get('phone'), a.get('email')) if x))}</p><p><b>Client:</b> {e(c['client'])}, represented by {e(c['client_person'])}{', ' + e(c['client_address']) if c.get('client_address') else ''}. Called “{e(them)}” in this agreement.</p>"),
        ("Scope of work", f"<p>{e(me)} will deliver:</p>" + lines(c["deliverables"], "ol") + (f"<p>This agreement <b>does not include</b> {e(c['not_included'])}. These can be added under a separate quote.</p>" if c.get("not_included") else "<p>Anything not listed here can be added under a separate quote.</p>")),
        ("Term", ul([f"This agreement runs for {c['term']}, starting on {day(c['start']) if c.get('start') else 'the date both parties sign it'}."] + (["It can be renewed on the same terms if both parties agree in writing (email or chat counts) before it ends.", "Each renewed period has its own work and fee. Unused items do not carry over unless both parties agree."] if monthly else []))),
        ("Fee and payment", f"<p>The fee is <b>{money(fee, cur)}{per}</b>.</p><table><tr><th>Payment</th><th class='num'>Amount</th><th>Status</th></tr>" + "".join(f"<tr><td>{n} ({p:g}%)</td><td class='num'>{money(x, cur)}</td><td>{e(s)}</td></tr>" for n, p, x, s in pays) + f"<tr class='total'><td>Total</td><td class='num'>{money(fee, cur)}</td><td></td></tr></table>"),
        ("Delivery and changes", ul((c.get("delivery") or []) + [f"Changes: {them} gets up to {rev} round{'s' * (rev != 1)} of changes per {cfg['unit']}. An item with no reply within 3 days counts as approved.", "Late material: if what we need arrives late, delivery moves by the same number of days."] + d.get("terms", []) + c.get("terms", []))),
        (f"What {them} does", lines(duties, "ol")),
        ("Ownership, privacy and portfolio", ul([f"Ownership: once the full fee is paid, {them} owns the finished work.", f"Material: everything {them} sends stays theirs. {me} uses it only for this work.", f"Privacy: {me} keeps all private information it receives private.", f"Portfolio: {me} may show the finished work in its portfolio only with written permission from {them}."])),
        ("Ending the agreement", ul([f"By {them}: {them} may end this agreement with 7 days’ written notice." + (" The advance is not refunded once work has started." if first else "") + " Items finished by then are delivered.", "For a broken promise: either party may end it if the other breaks it and does not fix that within 7 days of written notice.", f"Unpaid balance: if a payment is more than 15 days late, {me} may pause the work until it is paid.", f"Liability: the total liability of {me} is limited to the fee paid for that period. Results such as views, sales or rankings are not promised.", "Changes to this agreement: only in writing, agreed by both parties.", f"Law: this agreement follows the law of {c.get('law') or a['country']}. A dispute is first discussed in good faith, then falls under the courts of {d['jurisdiction']}."])),
    ]
    body = f"<h1>Service agreement: {e(c['client'])}</h1><p style='color:#5d6a6c'>No. {e(no)} · {day(made)}</p><p>{e(me)} will do the work below for {e(c['client'])} over {e(c['term'])}, for a fee of {money(fee, cur)}{per}.</p>"
    body += "".join(f"<h2>{n}. {e(t)}</h2>{x}" for n, (t, x) in enumerate(sections, 1))
    sign = signature(cfg, folder) if c.get("sign_for_agency") else ""
    body += f"<div style='break-inside:avoid'><h2>{len(sections) + 1}. Signatures</h2><p>By signing below, both parties agree to these terms.</p><table><tr><th></th><th>For {e(me)}</th><th>For {e(c['client'])}</th></tr><tr><td>Name</td><td>{e(a['owner'])}</td><td>{e(c['client_person'])}</td></tr><tr><td>Signature</td><td style='height:26mm'>{sign.replace('<img', '<img style=max-height:22mm') if sign else ''}</td><td></td></tr><tr><td>Date</td><td></td><td></td></tr></table></div>"
    return shell(cfg, f"Service agreement {no}, {c['client']}", body, True)


def bill(cfg, c, no, receipt):
    a = cfg["agency"]; need(c, "client", "lines"); cur = c.get("currency") or a["currencies"][0]
    for l in c["lines"]: need(l, "what", "price")
    total = round(sum(float(l["price"]) * float(l.get("quantity", 1)) for l in c["lines"]), 2); before = float(c.get("already_paid", 0)); made = c.get("date") or dt.date.today().isoformat()
    if receipt: need(c, "amount_received", "paid_by", "reference")
    now = float(c["amount_received"]) if receipt else float(c.get("due_now", total - before)); left = round(total - before - (now if receipt else 0), 2)
    if now <= 0 or left < 0 or now > total - before + .004: sys.exit(f"The amounts do not add up: total {total}, already paid {before}, now {now}.")
    rows = "".join(f"<tr><td>{e(l['what'])}</td><td class='num'>{float(l.get('quantity', 1)):g}</td><td class='num'>{money(l['price'], cur)}</td><td class='num'>{money(float(l['price']) * float(l.get('quantity', 1)), cur)}</td></tr>" for l in c["lines"])
    sums = [("Total", total, "")] + ([("Already paid", before, "")] if before else []) + ([("Received now", now, "total"), ("Still to pay", left, "")] if receipt else [("To pay now", now, "total")])
    rows += "".join(f"<tr class='{k}'><td colspan='3'>{n}</td><td class='num'>{money(x, cur)}</td></tr>" for n, x, k in sums)
    facts = [("From", a["name"]), ("To", c["client"]), ("Date", day(made)), ("Paid by" if receipt else "Pay by", f"{c['paid_by']}, {c['reference']}" if receipt else day(c["due_date"]) if c.get("due_date") else "On receipt")]
    ways = cfg["documents"].get("payment_details") or []; word = "Receipt" if receipt else "Invoice"
    if not receipt and not ways: sys.exit("No way to pay. Add documents.payment_details to agency.json, for example [\"UPI: name@bank\", \"Bank: ...\"].")
    body = f"""<section class="page"><div class="bar"><b>{e(a['name'])}</b><span>{word} {e(no)}</span></div><p class="kick">{word}</p><h1 style="font-size:32pt">{title_html(c['client'])}</h1>
<div class="meta">{''.join(f'<div><small>{e(k)}</small><b>{e(v)}</b></div>' for k, v in facts)}</div><table><tr><th>Work</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Amount</th></tr>{rows}</table>
{('<span class="paid">PAID IN FULL</span>' if left == 0 else '') if receipt else '<h2>How to <i>pay</i></h2>' + lines(ways) .replace('<ul>', '<ul style="list-style:none">') + f'<p style="margin-top:3mm">Please write {e(no)} in the payment note.</p>'}
{foot(a, 'Thank you.')}</section>"""
    return shell(cfg, f"{word} {no} for {c['client']}", body)


def browser():
    for n in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge", "microsoft-edge", "brave"):
        if shutil.which(n): return shutil.which(n)
    for base in (os.environ.get("PROGRAMFILES", ""), os.environ.get("PROGRAMFILES(X86)", ""), os.environ.get("LOCALAPPDATA", ""), "/Applications"):
        for p in (r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe", "Google Chrome.app/Contents/MacOS/Google Chrome", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Chromium.app/Contents/MacOS/Chromium"):
            if base and os.path.exists(os.path.join(base, p)): return os.path.join(base, p)


def to_pdf(src, out):
    b = browser()
    if not b: print("No Chrome or Edge found. Open this file in any browser and print it to PDF:", src); return
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:   # its own profile, so an open browser window is not disturbed
        subprocess.run([b, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={tmp}", "--no-pdf-header-footer", "--virtual-time-budget=6000", f"--print-to-pdf={os.path.abspath(out)}", "file:///" + os.path.abspath(src).replace("\\", "/")], capture_output=True, timeout=90)
    if not os.path.exists(out): sys.exit("The browser did not make a PDF. Open this file and print it to PDF: " + src)
    print(out)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("kind", choices=KINDS); p.add_argument("client"); p.add_argument("--dir", default="."); p.add_argument("--no-pdf", action="store_true"); a = p.parse_args()
    cfg = json.load(open(os.path.join(a.dir, "agency.json"), encoding="utf-8")); c = json.load(open(a.client, encoding="utf-8")); cfg.setdefault("documents", {})
    out = os.path.join(a.dir, "documents"); os.makedirs(out, exist_ok=True); book = os.path.join(out, "numbers.json"); nums = json.load(open(book)) if os.path.exists(book) else {}
    word, letter = KINDS[a.kind]; no = c.get("number") or f"{cfg['agency'].get('prefix', 'AG')}-{letter}{nums.get(a.kind, 0) + 1:03}"   # pass "number" to remake a document under its old number
    page = quote(cfg, c, no, a.dir) if a.kind == "quote" else agreement(cfg, c, no, a.dir) if a.kind == "agreement" else bill(cfg, c, no, a.kind == "receipt")
    name = os.path.join(out, f"{no} {word} " + re.sub(r'[<>:"/\\|?*]', "", c["client"])[:60].strip())
    if not c.get("number") and os.path.exists(name + ".html"): sys.exit("That number is already used: " + name)
    with open(name + ".html", "w", encoding="utf-8") as f: f.write(page)
    if not c.get("number"): nums[a.kind] = nums.get(a.kind, 0) + 1; json.dump(nums, open(book, "w"))
    if os.path.exists(name + ".pdf"): os.remove(name + ".pdf")
    print(name + ".html") if a.no_pdf else to_pdf(name + ".html", name + ".pdf")
