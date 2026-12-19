# OS

A private dashboard that only the owner can open, running for free on their own Google account: Google Sheets keeps the data, Apps Script runs the page and the timers. Screens: Home (tasks, what is waiting, meetings), Pipeline (leads, email approval), Orders (invoice, part payments, receipts, deliveries), Money (revenue, profit by month, cash), Settings.

Runs by itself once it is online, with the computer off: payment checks every 10 minutes, replies every hour, morning email around 7, approved outreach around 11 on weekdays.

## Show it first (2 minutes, no account)

```
python KIT/parts/os/setup.py
cd os
node tools/dev-server.js ../leads/DATE.csv
```

Open http://localhost:5180. This is the real dashboard with their name and leads, on simulated Google. Nothing is saved when it stops. In Claude Code use the preview tool for the server if there is one. Let the owner click around before asking them to set up anything.

## Put it online (about 10 minutes, the owner signs in)

Run the commands yourself from the `os` folder. The owner does the steps marked **owner**, because they are logins and permissions.

1. **owner**: turn on "Google Apps Script API" at https://script.google.com/home/usersettings
2. `npx @google/clasp login`, and the **owner** signs in with the Gmail account the agency uses.
3. `npx @google/clasp create-script --title "AGENCY OS" --type standalone --rootDir src`. This replaces `src/appsscript.json`, so run `setup.py` again right after it.
4. `npx @google/clasp push --force`, then `npx @google/clasp create-deployment`. The address is `https://script.google.com/macros/s/DEPLOYMENT_ID/exec`.
5. **owner**: open the address and allow the permissions. Google shows "Google hasn't verified this app" because it is their own private script: Advanced, then Go to the app. Explain what it asks for: its own spreadsheet, sending mail, and reading mail to notice replies.
6. **owner**: press **Set up**. This makes the Google Sheet and starts the timers. It opens in test mode.

Later changes: edit `agency.json`, run `setup.py`, `npx @google/clasp push --force`, then `npx @google/clasp update-deployment DEPLOYMENT_ID` so the address stays the same. Write the address and deployment id into `os/ADDRESS.txt`. Command names differ a little between clasp versions: check `npx @google/clasp --help` if one is not found.

## First use, in this order

1. Settings: payment details, postal address, opening balance. The **owner** types payment keys, nobody else.
2. Still in test mode: make one order for yourself, send the invoice, mark it paid, look at the receipt that arrives. **Clear test data**.
3. Pipeline: **Import leads** with the week's CSV. Read and approve emails.
4. Switch to live mode. Check one real invoice as a preview, then turn on emails to clients.
5. Turn on outreach when the approved emails are good. Start at 10 to 20 a day.

Each switch is the owner's decision. Say what it does before they press it.

## Good to know

- Ways to be paid on an invoice: bank details, the owner's own payment link, UPI with a QR code (rupees), Razorpay links that are noticed by themselves (rupees). Everything else is one tap on **Mark paid**.
- Only Razorpay payments are noticed automatically. The OS cannot see a bank account.
- Receipts, not tax invoices.
- A wrong payment entry is fixed in the sheet's `Payments` tab, then **Resend receipt**.
- Columns may be moved in the sheet but not renamed. Outreach sends from the owner's Gmail, so its daily limits apply.

## Changing the code

`node --test test/*.test.js` from the `os` folder runs the tests on simulated Google and Razorpay. Change the files in the agency's `os` folder only for something special to that agency, and note it down: `setup.py` copies the kit's files over them. `src/Core.js` holds the money rules, `src/Outreach.js` everything about sending.
