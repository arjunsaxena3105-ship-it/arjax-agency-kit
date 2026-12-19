# Leads

`leads.py` collects businesses from public data, opens each one's website, notes what is missing, scores them and writes the week's list. No account or key needed. Run it from the agency folder:

```
python KIT/parts/leads/leads.py types "Leeds, UK" dent     which kinds of business exist there
python KIT/parts/leads/leads.py test                       first area only, prints a sample
python KIT/parts/leads/leads.py run                        the full list
```

It needs `python -m pip install requests duckdb openpyxl`. One city takes about a minute, sometimes several on a slow connection, so run `run` in the background. It saves after every city: if it stops, run it again and it goes on from there.

## 1. Pick the source

| Their clients are | Use | Settings |
|---|---|---|
| Businesses with an address (clinics, gyms, cafes, law firms, builders, salons) | `leads.places` | `types` and `areas` |
| People with an audience (coaches, founders, consultants, authors) | `leads.podcasts` | `terms` like "business coach" and `countries` like `US`, `GB`, `IN`. The country is the shop searched, not where the person lives |
| Both, or neither covers it | both, plus finding by hand | see step 4 |

**types** are category names from the map data, such as `dental_clinic` or `gym`. Do not guess them: run `types` with a city and a word. A parent name such as `restaurant` also finds everything under it.

**areas** are cities or districts with the country, for example `"Pune, India"`. List at least five. Each area is used once every 60 days, so a 200-a-week target needs new areas over time. For local work put the owner's own city first.

**name_has / name_not** are search patterns on the business name, for narrow sub-niches (`"implant|cosmetic"`) or to leave some out (`"hospital|university"`). Branches of big chains are left out unless `"chains": true`.

**must_have**: `any`, `email` or `phone`. Use `email` only if the owner will do nothing but email, because it cuts the list a lot.

## 2. Say which gaps matter

`gaps` is what this agency can fix, most important first. It decides the score and the first line of the email.

| The agency sells | gaps |
|---|---|
| Websites | `no_website`, `site_down`, `not_mobile`, `no_https`, `old_footer` |
| Booking, automation, chat | `no_booking`, `no_chat` |
| Social media, short video | `no_instagram`, `no_youtube` |
| SEO | `no_description`, `not_mobile`, `no_https` |
| Ads | `no_pixel`, `no_booking` |

The script reads the homepage and up to three more pages. It says nothing about a site that blocked it, that it could not fully read, or that does not name the business (map data sometimes links somebody else's page). It is careful, not perfect: some pages build buttons late, so open a site yourself before an email claims something is missing from it. Even so, "no Instagram link on the website" does not mean they have no Instagram. Keep that difference in every sentence you write.

## 3. Test, then judge

Run `test` and read the sample as the owner would. Are these businesses that could pay? Is anything off-niche? Fix `types` and `name_not`, then test again. Two rounds are usually enough. At most a quarter of a list is priority A, because A means "write to these first". If there are almost no A leads, choose different gaps.

Then `run`. It writes `leads/DATE.csv` (for the OS) and `leads/DATE.xlsx` (for reading). Nobody who was on an earlier list comes up again.

## 4. When it falls short

The script says so and never fills up with poor fits. In this order:

1. Add areas or types and run again.
2. Search the web yourself for directories, associations and "best X in Y" pages, open each business's **own** website, and save what you find as JSON for `leads.py add FILE.json`. Fields: `business`, `website`, `email`, `email_at` (the page where you saw it), `phone`, `instagram`, `area`, `country`, `name`, `notes`. Take an email only from a page you opened.
3. Tell the owner the real number and which areas or neighbouring niche would give more.

Do not sign in to social networks, work around a login wall or a captcha, or scrape a site that says no.

## 5. Hand over

Give the two files, the counts by priority, and the five best leads with one real reason each. To keep someone off future lists: `leads.py skip "Business name"`.
