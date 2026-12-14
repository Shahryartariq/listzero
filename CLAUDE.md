# Listzero

A to-do list for busy minds: quick add, a Today view to bring to zero, focus mode. Works offline and syncs across devices. Live: https://listzero.vercel.app

## Stack

React 19, TypeScript, Vite, Better Auth, Drizzle, PostgreSQL, Vitest, Playwright. The API is in `server/` and `api/`.

Package manager: npm. Node.js: 22 (see `.nvmrc`).

## Commands

- `npm run dev`: start the dev server
- `npm run build`: production build
- `npm run lint`: lint
- `npm run typecheck`: type-check
- `npm test`: unit tests
- `npm run test:e2e`: browser tests (Playwright)
- `npm run db:generate`: create a migration from schema changes

Other scripts are in `package.json`.

## Rules

- Never commit to `main`. Work on a branch and open a pull request.
- Before opening a pull request, run `npm run lint`, `npm run typecheck` and `npm test`. CI runs on every pull request.
- Write commit messages and pull request titles as one plain sentence that says what changed.
- Never commit secrets or `.env` files. A new environment variable also goes in `.env.example`, with no real value.
- This is a Vite app, not Next.js. There are no server components.
- The app must work with no account and offline: tasks live in the browser first, and sync is optional. Do not make a feature depend on being signed in unless it is about sync or sharing.
- `npm run dev` starts the web app; `npm run api` starts the local API.
- Database changes: edit the Drizzle schema, then run `npm run db:generate` to create a migration in `drizzle/`. Never edit a migration that is already merged.
- Add user-visible changes to `CHANGELOG.md`.
- When behaviour or setup changes, update `README.md` in the same pull request.
