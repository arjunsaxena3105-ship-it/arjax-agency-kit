"""Checks the lead finder on small made-up websites, without the internet:  python test_leads.py"""
import http.server, os, tempfile, threading, unittest
import leads as L

WORDS = "<p>" + "We look after teeth for the whole family in a calm, friendly practice near the station. " * 12 + "</p>"
GOOD = f"""<html><head><meta name="viewport" content="width=device-width"><meta name="description" content="Family dentist"><script>gtag('x')</script></head><body>{WORDS}
<a href="https://www.instagram.com/goodsmile/">Insta</a><a href="https://www.youtube.com/@goodsmile">YT</a><a href="https://wa.me/123">WhatsApp</a><a href="/book">Book now</a><a href="/contact">Contact</a>
<footer>© 2015-{L.TODAY.year} Good Smile. Site by <a href="mailto:hi@webmaker.example2.org">Web Maker</a></footer></body></html>"""
BARE = f"<html><body>{WORDS}<a href='/contact-us'>Contact</a><footer>Copyright 2019 Bare Dental</footer></body></html>"
PAGES = {"/good": GOOD, "/contact": "<a href='mailto:care@127.org'>x</a><a href='tel:+44 113 000 0000'>call</a>", "/bare": BARE, "/contact-us": "<p>frontdesk.bare@gmail.com</p>", "/icon": BARE.replace("<footer>", "<span class='fab fa-instagram'></span><footer>"), "/long": "<html><body>" + WORDS + "x" * 4_100_000 + "</body></html>", "/app": "<html><body><div id=root></div><script>render()</script></body></html>"}


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        code = 403 if self.path == "/blocked" else 200 if self.path in PAGES else 404
        self.send_response(code); self.send_header("content-type", "text/html; charset=utf-8"); self.end_headers(); self.wfile.write(PAGES.get(self.path, "").encode())

    def log_message(self, *a): pass


class Leads(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); threading.Thread(target=cls.s.serve_forever, daemon=True).start(); cls.u = f"http://127.0.0.1:{cls.s.server_port}"

    @classmethod
    def tearDownClass(cls): cls.s.shutdown(); cls.s.server_close()

    def look(self, path, name="Family Station"): return L.check_site(dict(business=name, area="Leeds", website=self.u + path))

    def test_a_good_site_has_no_gaps_but_https(self):
        r = self.look("/good")
        self.assertEqual(r["found"], ["no_https"]); self.assertTrue(r["read"])
        self.assertEqual(r["instagram"], "https://www.instagram.com/goodsmile"); self.assertEqual(r["phone"], "+44 113 000 0000")
        self.assertNotIn("webmaker", r.get("email", ""))   # the web designer's address is not a contact

    def test_a_bare_site(self):
        r = self.look("/bare")
        for g in ("not_mobile", "old_footer", "no_booking", "no_instagram", "no_youtube", "no_chat", "no_pixel", "no_description"): self.assertIn(g, r["found"])
        self.assertEqual((r["year"], r["email"]), (2019, "frontdesk.bare@gmail.com"))

    def test_says_nothing_about_a_page_it_could_not_read(self):
        self.assertEqual(self.look("/blocked")["found"], []); self.assertEqual(self.look("/missing")["found"], [])
        self.assertFalse({"no_instagram", "no_booking", "not_mobile"} & set(self.look("/app")["found"]))
        self.assertEqual(L.check_site(dict(business="X", area="A", website="https://facebook.com/somebody"))["found"], ["no_website"])

    def test_somebody_elses_website(self):
        r = self.look("/bare", "Iron Yard Gym"); self.assertEqual(r["found"], []); self.assertFalse(r.get("email")); self.assertIn("does not name them", r["notes"])
        for h, own in (("example.com", False), ("g.co", False), ("maps.app.goo.gl", False), ("youtube.com", False), ("rediffmail.com", False), ("ourgymfacebook.com", True), ("bigyoga.in", True), ("dental.bio", True)): self.assertEqual(not L.shared(h), own, h)
        self.assertTrue(L.names_them(dict(business="Beechwood Dental Care", area="Leeds"), "leedsdentalcare.co.uk", "Welcome to Beechwood")); self.assertTrue(L.names_them(dict(business="Fit&Fine Gym", area="Pune"), "fitandfine.in", "Fine gym, get fit"))

    def test_no_false_claims(self):
        self.assertNotIn("no_instagram", self.look("/icon")["found"])   # an icon without a link still says they are there
        for x in ('<a href="/appointments/">Come in</a>', '<a href="https://a.portal.dental/">Patients</a>', "<b>Book consultation</b>", "<a> Book </a>"): self.assertTrue(L.BOOKING.search(x), x)
        for x in ('<a href="/case-books">Books</a>', '<a rel="bookmark">x</a>', '<a href="https://facebook.com/a">f</a>'): self.assertFalse(L.BOOKING.search(x), x)
        self.assertEqual(self.look("/long")["found"], [])               # only half read
        self.assertTrue(L.abroad(dict(area="Pune", country="India"), "newimage.ie")); self.assertFalse(L.abroad(dict(area="Leeds", country="United Kingdom"), "x.co.uk")); self.assertFalse(L.abroad(dict(area="Leeds", country="United Kingdom"), "x.com"))

    def test_first_email_only_says_what_was_seen(self):
        cfg = {"outreach": {"pitch": "P.", "offer": "O?"}}; l = dict(business="Bright Smile | Dentist in Leeds", name="", gaps=["no_booking"], year=0)
        s, b = L.opener(l, cfg); self.assertEqual(s, "A thought for Bright Smile"); self.assertTrue(b.startswith("Hi Bright Smile team,\n\nI was on the Bright Smile website and could not find a way to book online."))
        for gaps in ([], ["no_website"]): self.assertIn("[One true line", L.opener(dict(l, gaps=gaps), cfg)[1])   # the OS refuses to send brackets
        self.assertTrue(L.opener(dict(l, name="Dr Ana Ruiz"), cfg)[1].startswith("Hi Dr Ana Ruiz,")); self.assertTrue(L.opener(dict(l, name="Ana Ruiz"), cfg)[1].startswith("Hi Ana,"))

    def test_nobody_twice(self):
        with tempfile.TemporaryDirectory() as d:
            b = L.Book(d); a = dict(business="A", phone="+44 113 496 0000", website="https://www.a.example2.org/x")
            self.assertEqual(b.queue([a, dict(business="A Ltd", phone="0113 4960000"), dict(business="A2", website="http://a.example2.org")]), 1)
            b.used |= L.keys(a); b.raw = []; b.save(); self.assertEqual(L.Book(d).queue([a]), 0)

    def test_formulas_stay_text(self):
        with tempfile.TemporaryDirectory() as d:
            row = dict(business="=cmd()", name="", email="", phone="+44 1", gaps=[], score=1, priority="C", found=[])
            p = L.write([row], {"agency": {"name": "T"}, "niche": "n"}, d, d)
            with open(p + ".csv", encoding="utf-8-sig") as f: self.assertIn("'=cmd()", f.read())
            self.assertTrue(os.path.exists(p + ".xlsx"))

    def test_bad_addresses(self): self.assertEqual(L.mails("a@sentry.io x@2x.png real.person@clinic.co.uk noreply@x.org logo@3x.webp who@site.couk youremail@gmail.com"), ["real.person@clinic.co.uk"])


if __name__ == "__main__": unittest.main()
