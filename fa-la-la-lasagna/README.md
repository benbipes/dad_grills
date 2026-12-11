# 🎄 Fa la la la lasagna! — Domico's Lodge Voting App

A mobile-friendly voting web app for the **Fa la la la lasagna!** competition on **Sunday, December 13, 2026 at 4:00 PM** at **Domico's Lodge**.

## Live GitHub Pages Links

- **Guest Voting Page:** https://benbipes.github.io/dad_grills/fa-la-la-lasagna/
- **Host Admin Page (PIN `6663`):** https://benbipes.github.io/dad_grills/fa-la-la-lasagna/admin.html
- **Printable QR Table Sign:** https://benbipes.github.io/dad_grills/fa-la-la-lasagna/print-sign.html

## Connect Google Sheets Backend (2-Minute One-Time Setup)

GitHub Pages hosts the frontend for free, while a free **Google Sheet + Apps Script** stores all shared votes, live standings, and last-minute chef additions:

1. Create a blank Google Sheet at [sheets.new](https://sheets.new) and name it **Fa la la la lasagna! Votes**.
2. In the Google Sheet menu, click **Extensions → Apps Script**.
3. Delete any starter code, paste the entire contents of [`google-apps-script/Code.gs`](./google-apps-script/Code.gs), and click **Save**.
4. Click **Deploy → New deployment** → click the gear icon next to *Select type* → choose **Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
5. Click **Deploy**, click **Authorize access** (if Google shows "Google hasn't verified this app", click **Advanced → Go to Untitled project (unsafe) → Allow** — it's your own script on your own sheet).
6. Copy the **Web app URL** (ends in `/exec`) and paste it into `APPS_SCRIPT_URL` in [`config.js`](./config.js), then commit & push to `main`.

On the very first visit, the script automatically creates and seeds three tabs in your Google Sheet (`Entries`, `Ballots`, and `Settings`) with all 10 Dinner Lasagnas and 4 Dessert Lasagnas!

## Features

- **Mobile-First Ballot:** Guests vote for **1 Dinner Lasagna** and **1 Dessert Lasagna** with zero login friction (1 anonymous ballot per phone).
- **Live Results Right After Voting + 8:00 PM Final Reveal:** Guests unlock live auto-updating results immediately after casting their ballot; everyone sees final winners at **8:00 PM EST on Dec 13**.
- **Host Admin Panel (`admin.html`, PIN `6663`):**
  - **Live Results (Auto-Refresh Every 3s):** Real-time leader summary, standings bars, ballot counter, and timestamped vote log.
  - **Quick-Add Last-Minute Entries** and **Edit / Update TBD Names** (flags `"No clue yet!"`, `"Working on it"`, `"Not sure yet!"`, `"Have to look at Pinterest yet"`).
  - **CSV Export** + direct live view inside your Google Sheet.
  - **Printable QR Table Sign (`print-sign.html`)** pointing straight to your GitHub Pages voting URL.

## Run Locally (Optional SQLite Mode)

When `APPS_SCRIPT_URL` in `config.js` is empty (`''`) and you run on `localhost`, the app automatically uses the local Node.js + SQLite backend:

```bash
cd fa-la-la-lasagna
npm install
npm start
```
