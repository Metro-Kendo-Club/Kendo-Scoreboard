# Kendo Scoreboard

Live scoring and tournament management for kendo events, run by Metro Kendo Club. One laptop runs the server; operator tablets and court displays open it in a browser over the local network, with no internet needed during the event. Reliability during a live match matters more than features or polish.

`README.md` covers features, setup, settings and the event-day runbook. The original MVP brief is `kendo-scoreboard-mvp-prompt.md` (background, not the spec: the current app and its Linear issues decide how things work).

## Layout and commands

npm workspaces, TypeScript throughout, Node 24 (`.nvmrc`).

| Folder    | Contents                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `shared/` | Scoring rules, the match state machine, bracket generation, CSV handling and shared types. Pure code, most of the tests. |
| `server/` | Fastify API, Socket.IO, SQLite (better-sqlite3 + Drizzle, migrations in `server/drizzle/`), timers, PDF reports.         |
| `web/`    | React + Vite + Tailwind admin, operator and display screens.                                                             |

Every match is a log of events (points, hansoku, timer actions, undos, admin edits) and the score is rebuilt from that log. Keep it that way: undo, history and crash recovery depend on it.

```bash
npm run dev:server   # server with auto-reload, port 3000, demo data
npm run dev:web      # web app with hot reload
npm run typecheck && npm run lint && npm run format:check && npm test   # what CI runs
```

## Working agreements

- Work is tracked in Linear (team Metro Kendo Club, `MKC-…`; Scoreboard work goes in the "Scoreboard post-MVP" project). **Every change has an MKC issue.** When asked for a change that has none, create one first (or ask the requester which one it belongs to), assigned to the requester.
- When starting an issue, move it to In Progress and branch off `main` using Linear's branch name (e.g. `feature/mkc-193-…`, shown as "Git branch name" on the issue).
- Never push to `main`. Every change goes through a pull request into `main`, so CI runs on the branch first.
- Put the issue ID in the PR title, e.g. `feat: … (MKC-193)`, and start the description with `Fixes MKC-193` (the template in `.github/pull_request_template.md` has the line). The branch name, title and that line are how Linear links the PR to the issue. Once it does, `linear-code[bot]` comments on the PR with the issue, and the PR shows on the issue in Linear. If neither happens, the ID is missing or wrong.
- This repo is a fork of `MerwinMoreno/Kendo-Scoreboard`. Open PRs with `gh pr create --repo Metro-Kendo-Club/Kendo-Scoreboard --base main`, so they never go to the upstream repo.
- Assign the PR to the person who asked for the change. Don't merge until they say so.
- Commit titles are one line in the same style as the PR title: `feat: …`, `fix: …` or `chore: …`, ending with `(MKC-n)`.
- Keep docs current: when a change adds, renames or removes a script, route, setting, top-level folder or event-day step, update `README.md` and this file in the same PR.
- Sample data in tests and demo seeds is fictional. Never put a real player's or member's personal details in the repo.
