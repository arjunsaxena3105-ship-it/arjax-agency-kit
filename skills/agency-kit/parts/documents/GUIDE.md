# Documents

`make_doc.py` turns `agency.json` plus one small client file into a PDF. Run it from the agency folder:

```
python KIT/parts/documents/make_doc.py quote clients/iron-yard-quote.json
```

Kinds: `quote`, `agreement`, `invoice`, `receipt`. Output goes to `documents/`, numbered by itself (NL-Q001, NL-A001 and so on). It prints through Chrome or Edge. Keep client files in `clients/`.

If the OS is online, let the OS send invoices and receipts: it records the payment and emails the receipt by itself. Use these two kinds only without it.

## Client files

Ask for anything that is missing. A wrong name or amount in a signed paper is a real problem, so never fill a gap with a guess.

**quote**: only `client` is needed. Packages and prices come from `agency.json`.
```json
{ "client": "Iron Yard Gym", "headline": "Short videos that fill your morning batches",
  "summary": "One or two sentences on what this client gets, in their words.",
  "packages": [], "terms": ["Anything special for this client."], "valid_until": "2027-01-15" }
```
Leave `packages` out to use the standard ones, or list one to four with `name`, `price`, `quantity`, `note`, `items`, and `highlight` with a short `tag` on the one you suggest. `"includes_previous": true` means everything in the package before it, plus its own items. Write `headline` and `summary` for this client, about their customers, not about the agency. Promise work, never results.

**agreement**: copy the facts from the accepted quotation.
```json
{ "client": "Iron Yard Gym", "client_person": "Rohan Mehta", "client_address": "Baner, Pune",
  "deliverables": ["8 edited reels, vertical 9:16, from footage the Gym sends."],
  "not_included": "shooting, posting, or paid ads", "fee": 9999, "term": "4 weeks", "monthly": true,
  "advance_received": "2027-01-04", "client_duties": ["Send all footage within the first week."],
  "delivery": ["Speed: 4 reels every week after the footage arrives."] }
```
`client_word` is what the client is called in the text ("the Gym"). Make `not_included` specific: most arguments start there. If people are filmed, or health, money or children are involved, add the duty to get consent and to check claims.

**invoice**: `client`, `lines` with `what`, `price` and `quantity`, and optionally `due_now`, `already_paid`, `due_date`. Needs `documents.payment_details` in `agency.json`, for example `["UPI: name@bank", "Bank: Example Bank, account 123, code ABC"]`.

**receipt**: `client`, `lines`, `amount_received`, `paid_by`, `reference`, and `already_paid` for a second part. Only after the money has arrived.

Add `"number": "NL-Q004"` to remake a document under its old number. Add `"currency"` when the client pays in another one.

## Before you hand it over

Open the PDF and look at every page: names, amounts, dates, nothing cut off, no empty second page. The invoice and receipt are plain ones. If the owner is registered for VAT, GST or sales tax, say that a tax invoice needs extra fields that this does not have.

A signature image is used only if the owner gives one (`documents.signature_image`, a path inside the agency folder). On an agreement it appears only with `"sign_for_agency": true`, after the owner says this one may be signed.
