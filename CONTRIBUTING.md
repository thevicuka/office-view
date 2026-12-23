# Contributing to Office View

Thanks for helping. Office View is small on purpose: one Bun server, plain browser JavaScript, no build step.

## Run it locally

```sh
bun install
bun run demo        # http://localhost:4077, logins anna / office-demo and ben / office-demo
```

`bun run demo` uses a throwaway data folder and test mode, so you can open more people in one browser with `?as=Cara` in the URL. For a normal run, use `bun run dev` with a `.env` (see `.env.example`).

## Before you open a pull request

```sh
bun run typecheck
bun run lint
bun run format:check   # bun run format fixes it
bun test
```

CI runs the same four commands and builds the Docker image.

## Where things live

| Path                                                              | What it is                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `src/server.ts`                                                   | HTTP + WebSocket server: static files, sign-in, presence and signalling   |
| `src/lib/office.ts`                                               | The office state: players, rooms, locks, desks, chat, goals               |
| `src/lib/office-input.ts`, `office-ids.ts`, `office-limits.ts`    | What browsers may send, public ids, and the office's timings and limits   |
| `src/lib/auth.ts`, `src/lib/accounts.ts`                          | Sign-in, sessions and the SQLite accounts table                           |
| `src/lib/meetings.ts`, `src/lib/recording.ts`, `src/lib/drive.ts` | Scheduled meetings and recordings to Google Drive                         |
| `src/lib/games/`                                                  | Server side of table tennis and the racing game                           |
| `public/`                                                         | The browser app (no bundler)                                              |
| `map.json`, `gen-map.js`                                          | Rooms, walls and seats; `node gen-map.js` rebuilds `map.json`             |
| `plan/`, `tools/`                                                 | Floor-plan sources and the sprite and track generators (`plan/README.md`) |
| `scripts/user.ts`                                                 | `bun run user`: add, list and manage accounts                             |

## How the code is organised

- The server is plain TypeScript run by Bun, with no framework: `src/server.ts` wires the modules together, and each `src/lib/*.ts` module exports a `create...` factory that takes its dependencies (data folder, accounts, mailer), so tests build them with fakes.
- State is kept in memory and saved as JSON files in the data folder (`src/lib/store.ts` writes them atomically); accounts are in SQLite.
- The browser app is plain JavaScript in `public/` with no bundler. TypeScript covers `src/` and `scripts/`; ESLint and Prettier cover everything, `public/` included, except vendored third-party files (`public/race/vendor/`, `public/denoise/`).
- `src/lib/office.ts` (the live office: presence, rooms, calls, desks, chat) and `public/app.js` (the page) are the largest files. Splitting them by feature is welcome; keep each step small and covered by the existing tests.

## Guidelines

- Keep pull requests small and focused. One change per PR.
- Add or update a test when you change behaviour on the server.
- Do not add a dependency without a good reason; say why in the PR.
- Art, sprites and sounds must be your own work or under a license compatible with AGPL-3.0. Name the source in the PR.
- Never commit secrets, `.env` files or real user data.

## License

By contributing, you agree that your contributions are licensed under the GNU AGPL-3.0, the same license as the project.
