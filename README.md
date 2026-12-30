# ID checked

A GitHub App that shows **ID checked** on a pull request after its author verifies with [UAE PASS](https://docs.uaepass.ae/), the UAE's national digital identity.

By default, that is all it shows. Name, UAE status and nationality are opt-in, one by one.

> **Status: early prototype.** One full test on UAE PASS staging and a real GitHub pull request passed on 29 December 2026. It has never been used with UAE PASS production. It isn't affiliated with or endorsed by UAE PASS or GitHub.

## What people see

| Pull request author | Check on the PR |
| --- | --- |
| Verified with UAE PASS | ✅ `ID checked: @username` |
| Not verified | ⚪ `ID not checked: @username` |
| Used a UAE PASS test account | ⚪ `Test only, no ID was checked: @username` |

The check never fails and never blocks a merge. It says who opened the pull request, not whether the code is any good.

A GitHub App can only add checks in repos where it's installed. For any other repo, paste the link to your public page (`/u/<your GitHub account ID>`) into the PR description. Anyone can paste a link, so readers should compare the username on that page with the PR's author.

## What is shown and stored

| Detail from UAE PASS | Shown | Stored |
| --- | --- | --- |
| ID was checked, and the date | Yes | Yes |
| Full name | Only if ticked | Only if ticked |
| UAE citizen or resident, or visitor | Only if ticked | Only if ticked |
| Nationality | Only if ticked | Only if ticked |
| Emirates ID number, phone, email, gender | Never | Never |
| UAE PASS user ID | Never | As a keyed hash, so one person can link only one GitHub account |

Ticked details appear in the check's details on the pull request and on your public page. They are never in the check's title.

When you share UAE status, the app also posts one comment per pull request. It says **🇦🇪 UAE citizen or resident** or **🇦🇪 Visitor** and includes the date. [UAE PASS](https://docs.uaepass.ae/resources/attributes-list) groups citizens and residents together. The app never guesses from nationality. Staging comments say **Test only**. Turning sharing off or removing your check removes the comment, though copies may remain in notifications.

- **Unticking** a detail deletes it here and rewrites your checks, including on older commits.
- **Removing** your ID check deletes your record and changes your checks to "ID not checked".
- **Backups** may keep deleted details for up to a week. The account page promises this, so don't keep yours for longer.
- **Pull requests:** the server also keeps the repo, number, commit and author of each PR it sees, plus the comment ID and a digest of its text for updates and removal.

Something that was public may already have been copied by others. Removing it here can't undo that.

"ID checked" needs a UAE PASS account at level SOP3, which means a face or fingerprint check. Levels SOP1 and SOP2 are turned away. Visitors can also reach SOP3, so "ID checked" doesn't mean someone lives in the UAE.

**UAE status** can't tell a citizen from a resident, because UAE PASS reports them as one group. Its documentation doesn't say whether it checks that a visa or Emirates ID is still valid. Read the status as what UAE PASS reported on the date of the check, not as proof that someone lives in the UAE now.

## Try it on your computer

You need Node.js 22.18 or newer. No accounts are needed: the demo uses made-up GitHub and UAE PASS servers.

```sh
npm run demo
```

Open http://127.0.0.1:3000, and http://127.0.0.1:3003 to see the pretend pull request.

## Run it for real

1. **Host it.** GitHub must be able to reach your server at a public `https` address. A `Dockerfile` is included. Keep `/data` on a persistent volume. The image has its own health check. Turn off any that your host adds with `curl` or `wget`, because the image has neither.
2. **Fill in the settings.** Copy `.env.example` to `.env` and set `BASE_URL`, `SESSION_SECRET` and `PERSON_ID_KEY`.
3. **Create the GitHub App.** Run `npm run github-app-url` and open the link it prints. For an organisation, add its name: `npm run github-app-url -- my-org`. On GitHub's form, enter a webhook secret and create the app. Then generate a client secret and a private key, and copy all of them into your settings. The server won't start until every setting is filled in.
4. **Install the app** on a repo and open a pull request. The app needs read and write access to Checks and Pull requests. For existing installations, approve the Pull requests permission update to enable comments.

Run one copy of the server at a time. It uses a local SQLite file.

To back up that file while the server runs, use SQLite's `VACUUM INTO`. A plain copy can be broken if the server is writing at that moment. Restoring a backup also brings back anything people have removed or unticked since it was made.

### Staging and production

`UAEPASS_ENV=staging` uses the public test credentials from the UAE PASS docs. There is no shared test user, so [create a staging account](https://docs.uaepass.ae/quick-start-guide-uae-pass-staging-environment/create-uaepass-user) and [upgrade it to SOP3](https://docs.uaepass.ae/quick-start-guide-uae-pass-staging-environment/upgrade-staging-uae-pass-account). Pull requests then say "Test only". Nothing shown on staging is evidence about a real person, including UAE status.

`UAEPASS_ENV=production` needs credentials issued by UAE PASS. Private companies need a UAE trade licence, an approved use case and an assessment. See [their onboarding guide](https://docs.uaepass.ae/getting-onboarded-with-uae-pass). Before going live:

- Ask UAE PASS to confirm that showing a public "ID checked" result is allowed. Their [privacy rules](https://docs.uaepass.ae/security-guidelines/user-data-protection-and-privacy) limit what may be exposed or passed to third parties, and GitHub is one.
- Replace the plain "Continue with UAE PASS" button with their [official button](https://docs.uaepass.ae/guidelines/design-guidelines/button-guidelines).
- Get their written consent before showing the UAE PASS logo beside "Powered by UAE PASS". The [words alone](https://docs.uaepass.ae/guidelines/design-guidelines/button-guidelines/powered-by-uae-pass) are allowed, and are in the footer.
- Get legal advice on UAE data protection law, and publish a privacy policy.

## Known limits

- It proves who linked the GitHub account, not who wrote the code. A verified person can still submit AI-generated or harmful code, lend out their account or have it stolen.
- Someone could be tricked into approving a UAE PASS request that an attacker started. The page shows which GitHub account is being linked, but the UAE PASS app doesn't.
- An ID check doesn't expire yet.
- There is no rate limiting. Put the server behind a proxy that has it.

## Not built yet

- A track record, such as merged pull requests since verifying
- Bans that follow a person to a new GitHub account
- Expiry and re-checking

## Development

```sh
npm ci
npm run typecheck
npm test
```

There are no runtime dependencies. `CLAUDE.md` has the rules a change must not break.
