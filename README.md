# ARJAX Agency Kit

**Tell Claude Code your niche. Get leads, first emails, quotations, agreements and a private dashboard to run the whole agency.**

This is the system I run my own video studio on, rebuilt so it works for any service: websites, ads, SEO, design, automation, video.

> Set up my agency. Niche: dental clinics. Sub-niche: private practices that do implants. I build websites with online booking.

Claude asks for the few things only you know (name, prices, cities) and then sets it up part by part.

## What you get

| Part | What it does |
|---|---|
| **Leads** | Up to 200 new businesses a week in your niche and cities, from public data. Email, phone and website where public, plus what their site is missing. Nobody twice. |
| **Outreach** | A first email per lead built on one true detail. You approve, it sends from your Gmail on weekdays, follows up twice and stops at the first reply. |
| **Documents** | Quotation, service agreement, invoice and receipt as clean PDFs in your name and colour. |
| **OS** | A dashboard only you can open: leads, orders, part payments, automatic receipts, deliveries, tasks, profit and cash. Runs free on your own Google account. |
| **Schedule** | Weekly lead run, and a 7 am email with the day's tasks, replies, unpaid invoices and work due. |

## Install

In Claude Code:

```
/plugin marketplace add arjunsaxena3105-ship-it/arjax-agency-kit
/plugin install agency-kit@arjax
```

Or copy the folder `skills/agency-kit` into `.claude/skills/` in your home folder (for every project) or in one project.

Then open Claude Code in an empty folder and say what you do and for whom.

**You need:** Claude Code, Python 3.9+ (`python -m pip install requests duckdb openpyxl`), Chrome or Edge for the PDFs, and for the dashboard Node.js and a Gmail account. No paid tools and no API keys. Works on Windows, Mac and Linux, tested on Windows.

## What to expect, honestly

- **200 is a target.** A narrow niche in two cities may have 90 reachable businesses. Then you get 90 and a suggestion where to look next. Nothing is made up to fill the list.
- **Nothing is sent without you.** Every first email waits for your approval, and sending is off until you switch it on.
- **Leads are not clients.** The kit does the searching and the paperwork. The sample, the call and the work are yours.
- **Putting the dashboard online takes about ten minutes of your clicks,** because Google wants you to sign in and allow your own script. You can try it on your computer first without any account.
- **The agreement is a template, not legal advice.** Have someone local read it before a big job. Check the cold email rules of the countries you write to.
- **Receipts, not tax invoices.** If you are registered for GST, VAT or sales tax, you need your own tax invoice.

## What is inside

```
skills/agency-kit/
  SKILL.md                 how Claude runs the kit
  agency.example.json      the one settings file, with a made-up agency
  scripts/check.py         what is set up, what is missing
  parts/leads/             the lead finder
  parts/outreach/          how to write first emails that get answers
  parts/documents/         quotation, agreement, invoice, receipt
  parts/os/                the dashboard (Google Apps Script) and its tests
  parts/schedule/          weekly and daily runs
```

Your own data (leads, clients, prices) stays in your agency folder and your Google account, never in the kit.

## Where the leads come from

Business listings: [Overture Maps Foundation](https://overturemaps.org), open data from Meta, Microsoft, Foursquare and others. City search: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Shows: Apple's public podcast search and each show's public feed. Contacts also come from the businesses' own websites.

MIT licence. QR code library by Kazuhiko Arase (MIT).
