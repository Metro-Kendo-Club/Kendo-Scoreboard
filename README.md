# Kendo Scoreboard

Live scoring and tournament management for kendo events, built to run **without internet**.

One laptop runs the server. Operator tablets and court display screens connect to it over the local Wi-Fi or network with an ordinary web browser, so there's nothing to install on them. Every point is saved the moment it's scored, so screens can drop off the network or the laptop can restart mid-match without losing the score or the time.

## Features

- **Live scoring per court:** a tablet-friendly operator screen with men, kote, do, tsuki and hansoku; an automatic point on every second hansoku; unlimited undo; timer start, stop and adjust; encho (overtime); and declaring a winner by decision or forfeit.
- **Court displays:** a full-screen scoreboard for spectators with names, dojos, point marks (M, K, D, T, H), hansoku, a large timer and the next match. It scales to any screen.
- **Server-side timers:** every screen shows the same time, and a refreshed or reconnected screen picks up exactly where it was.
- **Players and divisions:** add players by hand or import a CSV (or paste from a spreadsheet) with a duplicate check. Each division sets its own match time, points to win and encho rules.
- **Brackets:** single elimination with automatic byes, built three ways: seeded, random, or **draw order**, where you place every player on the chart yourself. Winners advance automatically.
- **Court queues:** assign matches to courts, reorder them, and move them between courts. Operators load the next match from their queue.
- **Admin corrections:** swap players before a match or correct a result afterwards. Every change is logged with a reason.
- **History:** every match with its full point-by-point log, each player's record, and **Export CSV** for Excel or Google Sheets.
- **PDF results:** one PDF per division with the medal placings, the bracket chart and all results, printed through the Edge or Chrome already on the laptop.
- **Tournament archive:** past tournaments are kept, viewable, reopenable (for example, day two of an event) and deletable.
- **Optional admin PIN** to stop others on the network from changing anything.

## What you need

- **One laptop** to run the server: Windows, macOS or Linux.
- **[Node.js 24 LTS](https://nodejs.org/)**. Newer versions usually work but aren't tested.
- **Microsoft Edge or Google Chrome** on that laptop, only for PDF export. Edge comes with Windows.
- **Tablets, phones or screens** for the courts, with any modern browser.
- **A local network** that all devices join: venue Wi-Fi, a travel router, or the laptop's hotspot. No internet is needed during the event.

## Installation

You need internet **once**, to download the code and its packages. After that, everything runs offline.

```bash
git clone https://github.com/MerwinMoreno/Kendo-Scoreboard.git
cd Kendo-Scoreboard
npm install
```

## Starting the server

```bash
npm start
```

This builds the web app and starts the server. It prints the addresses to open on other devices:

```
Kendo Scoreboard is running. Open on any device on this network:
  http://localhost:3000/admin
  http://192.168.1.20:3000/admin
  http://192.168.1.20:3000/court/1/operator   (courts 1-4)
  http://192.168.1.20:3000/court/1/display
```

Use the address that starts with your laptop's network IP (here `192.168.1.20`) on the other devices. `localhost` only works on the laptop itself.

To stop the server, press **Ctrl+C** in its window. If Windows asks "Terminate batch job (Y/N)?", type **Y**.

> **Windows firewall:** the first time, Windows may ask whether Node.js can use the network. Allow it on **private networks**, or the tablets and displays won't be able to connect.

### Try it with sample data

To start with a demo tournament (4 courts, 8 players, matches already queued), start the server with `DEMO` set to `1`. Demo data is only added when the database is empty.

```powershell
# Windows PowerShell
$env:DEMO=1; npm start
```

```bash
# macOS / Linux
DEMO=1 npm start
```

## Running a tournament

1. **Open the admin** on the laptop at `http://localhost:3000` and create your tournament with its number of courts.
2. **Divisions tab:** create your divisions and set their match time, points to win and encho rules.
3. **Players tab:** add players by hand, or import a CSV with the columns `name`, `dojo` and optionally `division`. New divisions in the file are created for you.
   ```csv
   name,dojo,division
   Kenji Tanaka,Metro Ken,Men's Open
   Maria Santos,Metro Ken,Women's Open
   ```
4. **Brackets tab:** check each division's entrants, then generate its bracket:
   - **Use seeds:** type seed numbers (1 = strongest). Top seeds are kept apart and get the byes.
   - **Draw order:** type each player's exact place on the chart, top to bottom (1 fights 2, 3 fights 4, …). Leave a number unused to give a bye.
   - **Random draw.**
5. **Courts tab:** move matches into each court's queue and set their order.
6. **On each court**, open on a tablet `http://<laptop-ip>:3000/court/<number>/operator`, and on the display screen `http://<laptop-ip>:3000/court/<number>/display`. Double-click the display to go full screen.
7. **Operators** tap **Load**, start the timer and score. **Finish match** confirms the result, and the winner moves on in the bracket automatically.
8. **Afterwards:** use **History** for results and logs, **Export CSV** for a spreadsheet, and **PDF** on the Brackets or Divisions tab for printable results.

### Venue-day tips

- **Rehearse** with the demo data before the event, on the actual network and devices.
- **Use a dedicated router or hotspot** if you can. Busy venue Wi-Fi is the most common cause of dropped screens.
- **Keep the laptop plugged in,** and turn off sleep and automatic updates for the day.
- **If a screen loses its connection,** it shows a "reconnecting" notice and catches up by itself once the network is back. Operator buttons are disabled while it's offline, so taps can't be applied twice.
- **If the laptop restarts,** start the server again. Scores, queues and running timers resume where they were.
- **Back up the database** by copying the `data` folder (see below) between sessions or at the end of the day.

## Event day setup

Use this when the devices can't all join one network, for example when court staff score from phones on mobile data. A free [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) gives the server laptop a public `https://` link. It needs no Cloudflare account or domain, and the app needs no changes. Run through the rehearsal checklist in [MKC-185](https://linear.app/chiawase/issue/MKC-185/reach-the-scoreboard-over-mobile-data-via-a-cloudflare-quick-tunnel) the day before.

1. **Get the server laptop online** with a phone hotspot or pocket Wi-Fi. Other laptops can join the same hotspot.
2. **Install `cloudflared` once**, while you have internet (the day before is best):
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
   On macOS: `brew install cloudflared`. If the Mac doesn't have [Homebrew](https://brew.sh/), download it in Terminal instead (for an Intel Mac, replace `arm64` with `amd64`):
   ```bash
   curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz | tar -xz
   ```
   This puts `cloudflared` in the current folder. In step 4, run it from that folder as `./cloudflared` instead of `cloudflared`.
3. **Start the server** with `npm start`.
4. **In a second window, start the tunnel**, and leave the window open all day:
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
   It prints a link like `https://some-random-words.trycloudflare.com`.
5. **Share the link** in the volunteers' group chat, with the screen paths added: `<link>/court/1/operator`, `<link>/court/1/display`, `<link>/admin`, and so on for each court. Anyone with the link can open those pages, so share it only with volunteers and set an `ADMIN_PIN`.

**If the tunnel restarts,** it gets a **new link** and the old one stops working (error 530). Copy the new link from the `cloudflared` window and post it in the chat again. Scores aren't affected, because everything is saved on the server laptop.

**If the internet drops:**

- Devices on the hotspot keep working through the local address the server prints, `http://<laptop-ip>:3000`.
- Phones can join the hotspot's Wi-Fi and use that address too. They must be on the Wi-Fi, not mobile data. This works with no internet at all, so it's also a full setup on its own.
- If Windows asks whether to let Node.js through the firewall, choose **Allow**, including on private networks, or other devices can't connect.
- Some hotspots block devices from reaching each other ("client isolation" or "AP isolation"). Check that a phone can open the address the night before, and turn that setting off if it can't.
- The laptop's address can change when it reconnects to the hotspot. Restart the server to see the current address, and share it again.
- If the local address fails as well, score on paper scoresheets and enter the results in the admin afterwards.

Quick Tunnels have no uptime guarantee, which is why the local address and paper are the fallbacks.

## Settings

Settings are environment variables, set before `npm start`. For example, in PowerShell: `$env:ADMIN_PIN="2468"; npm start`.

| Variable       | Default         | What it does                                                                            |
| -------------- | --------------- | --------------------------------------------------------------------------------------- |
| `ADMIN_PIN`    | _(none)_        | Requires this PIN for any change in the admin. Viewing and court screens don't need it. |
| `PORT`         | `3000`          | The port the server listens on.                                                         |
| `DB_PATH`      | `data/kendo.db` | Where the database file is stored.                                                      |
| `BROWSER_PATH` | auto-detected   | Edge or Chrome to use for PDF export, if it isn't found automatically.                  |
| `HOST`         | `0.0.0.0`       | The network interface to listen on. The default means all of them.                      |
| `DEMO`         | _(off)_         | Set to `1` to load sample data into an empty database.                                  |

### Where your data lives

Everything (tournaments, players, brackets, results, match logs) is in a single SQLite file, `data/kendo.db`, next to the code. To back it up, copy the whole `data` folder while the server is stopped. To move to another laptop, copy the folder into the same place there.

## Development

```bash
npm run dev:server   # server with auto-reload (port 3000, demo data)
npm run dev:web      # web app with hot reload at http://localhost:5173
npm test             # all tests
npm run typecheck    # TypeScript checks
npm run lint         # ESLint
npm run format       # Prettier
```

**Contributing:** every change has an issue in Linear (team Metro Kendo Club, `MKC-…`) and goes through a pull request into `main`, never a direct push. Branch with the issue's Linear branch name, put `MKC-<n>` in the PR title and `Fixes MKC-<n>` in its description, and CI runs the checks above on it. The full agreement, for people and coding agents alike, is in [`AGENTS.md`](AGENTS.md).

**Built with:** TypeScript, Node.js, Fastify, Socket.IO, SQLite (better-sqlite3 + Drizzle), React, Vite and Tailwind CSS. PDFs use puppeteer-core with the installed browser.

**How it's organised:**

| Folder    | Contents                                                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/` | Scoring rules, the match state machine, bracket generation, CSV handling and shared types. Pure code, used by both server and web, and covered by most of the tests. |
| `server/` | API, live connections, database, timers, history and PDF reports.                                                                                                    |
| `web/`    | Admin, operator and display screens.                                                                                                                                 |

Every match is stored as a log of events (points, hansoku, timer actions, undos, admin edits), and the score is rebuilt from that log. That's what makes undo, history and crash recovery reliable.
