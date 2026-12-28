# ID checked

GitHub App that shows "ID checked" on a PR after the author verifies with UAE PASS. See README.md for behaviour and setup.

## Commands

- `npm run typecheck && npm test`: run both before every commit
- `npm run demo`: the full flow with made-up servers, on ports 3000 to 3003

## Rules that must hold

The tests cover most of these. If a change makes one fail, fix the change, not the test.

1. "ID checked" and its date are the only things shown by default. Everything else is opt-in and starts unticked.
2. Details that aren't ticked are never written to the database, logs or GitHub.
3. The Emirates ID number, phone, email and gender are never offered, stored or shown.
4. Only UAE PASS level SOP3 counts as checked.
5. Staging never produces a green check or the words "ID checked" on a PR. The UAE PASS address comes from `UAEPASS_ENV` only, so don't add a setting for it.
6. The check is never a failure. It is optional and must not block a merge.
7. Checks belong to commits, so two PRs can share one. It is green only if every author is checked.
8. Unticking or removing must update every existing check, and tell the person if GitHub refused.
9. One UAE PASS person links to one GitHub account.
10. Never describe the check as a sign of code quality or trustworthiness.

## Layout

- `src/disclosure.ts`: the complete list of opt-in details. Start here to add or remove one.
- `src/checks.ts`: wording of the PR check, and keeping GitHub in step with the database
- `src/uaepass.ts`, `src/github.ts`: the two outside services
- `src/server.ts`: routes, sessions, webhooks
- `src/store.ts`: SQLite
- `test/fakes.ts`: stand-in GitHub and UAE PASS servers, shared with the demo

Node runs the TypeScript directly, so only use syntax that can be stripped (no enums or parameter properties). Avoid runtime dependencies.
