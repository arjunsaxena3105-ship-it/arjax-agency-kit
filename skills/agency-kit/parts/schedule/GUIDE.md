# Schedule

Three layers. Set up only what the owner will use.

**1. In the OS, always on.** Payment checks, replies, outreach and the morning email run on Google's side. The starter tasks come from `tasks` in `agency.json` (`title`, `repeat`: `daily`, `weekly`, `monthly`, and `day`: 0 = Sunday to 6 for weekly, the date for monthly). They are added once, at the first Set up. Later ones go in on the Home screen. Four to six good tasks beat twenty.

**2. Weekly leads with Claude.** Best result, because Claude also writes the first emails. Use the scheduling tool you have:

- Claude desktop app: create a scheduled task, weekly, at a time the computer is on (Sunday evening suits most). It runs only while the app is open.
- No such tool: use layer 3 and let the owner ask for the emails on Monday.

Use this prompt, with the real paths filled in:

> Use the agency-kit skill. Agency folder: PATH. Do this week's leads without asking questions: run check.py, then leads.py run. If it is short, add sensible new areas close to the ones in agency.json and run again, at most twice. Then follow the outreach guide and rewrite the first emails of the 25 best leads in this week's CSV, each with one true detail from their own website. Contact nobody and switch nothing on. Finish with: how many leads, how many A, the five best with a reason, what fell short, and the path of the CSV to import.

Ask the owner before creating it, and say which day and time. Run it once by hand first, so they see what it does and can allow the commands.

**3. Weekly leads without Claude.** The script alone, from the computer's own scheduler:

Windows (PowerShell, one line):
```powershell
schtasks /Create /TN "Agency leads" /SC WEEKLY /D SUN /ST 19:00 /TR "cmd /c cd /d \"C:\path\to\agency\" && python \"C:\path\to\KIT\parts\leads\leads.py\" run > leads\last-run.txt 2>&1"
```

Mac or Linux (`crontab -e`):
```
0 19 * * 0 cd /path/to/agency && python3 /path/to/KIT/parts/leads/leads.py run > leads/last-run.txt 2>&1
```

Check the first run's `last-run.txt` together.

If the owner uses Google Calendar and it is connected, offer to add one weekly hour for outreach and one for money. Do not fill their calendar.
