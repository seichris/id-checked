import { formatDate } from "./checks.ts";
import type { Config } from "./config.ts";
import { FIELD_NAMES, OPTIONAL_FIELDS } from "./disclosure.ts";
import type { GitHubUser } from "./github.ts";
import type { Verification } from "./store.ts";

class Html {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}
type Part = Html | string | number | false | null | undefined | Part[];

function render(part: Part): string {
  if (part instanceof Html) return part.value;
  if (Array.isArray(part)) return part.map(render).join("");
  if (part === false || part === null || part === undefined) return "";
  return String(part).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Escapes every inserted value unless it is already Html. */
function html(strings: TemplateStringsArray, ...parts: Part[]): Html {
  return new Html(strings.reduce((out, s, i) => out + render(parts[i - 1]) + s));
}

type Env = Pick<Config, "uaepass">;

interface PageOptions {
  description?: string;
  wide?: boolean;
}

// UAE PASS allows the words "[product], powered by UAE PASS". Adding their logo needs their written consent:
// https://docs.uaepass.ae/guidelines/design-guidelines/button-guidelines/powered-by-uae-pass
function page(env: Env, title: string, body: Html, { description, wide }: PageOptions = {}): string {
  const isTest = env.uaepass.env !== "production";
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ID checked</title>
${description && html`<meta name="description" content="${description}">`}
<link rel="stylesheet" href="/style.css">
</head>
<body${wide && new Html(' class="wide"')}>
${isTest && html`<p class="test-bar"><strong>Test server.</strong> It uses UAE PASS test accounts, so nothing here proves who anyone is.</p>`}
<main>
<p class="brand"><a href="/">ID checked</a></p>
${body}
</main>
<footer>
<strong>ID checked, powered by UAE PASS</strong>
<p>Not affiliated with or endorsed by UAE PASS or GitHub. <a href="https://github.com/seichris/id-checked">Source code</a></p>
</footer>
</body>
</html>`.value;
}

const notice = (text: string | null) => text && html`<p class="notice" role="status">${text}</p>`;

const PULL_ICON = new Html(
  '<svg class="pull" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="3.5" r="1.75"/><circle cx="4" cy="12.5" r="1.75"/><circle cx="12" cy="12.5" r="1.75"/><path d="M4 5.25v5.5M12 10.75V6a2 2 0 0 0-2-2H7.5M9.25 2 7.25 4l2 2"/></svg>',
);

// Drawn rather than an emoji, because Windows shows flag emoji as letters.
const UAE_FLAG = new Html(
  '<svg class="flag" viewBox="0 0 18 12" aria-hidden="true"><path fill="#00732f" d="M0 0h18v4H0z"/><path fill="#fff" d="M0 4h18v4H0z"/><path fill="#000" d="M0 8h18v4H0z"/><path fill="#f00" d="M0 0h5v12H0z"/></svg>',
);

// Made-up pull requests. The checked one must not look like better code, only like a known person.
const EXAMPLE_PULLS = [
  { title: "Fix typo in README" },
  { title: "Improve performance" },
  { title: "Handle an empty config file", checked: true },
  { title: "Refactor helpers" },
  { title: "Add missing null check" },
];

const LF_SURVEY =
  "https://www.linuxfoundation.org/press/new-lf-research-survey-shows-generative-ai-cuts-open-source-coding-time-in-half-but-25-of-incoming-pull-requests-are-considered-ai-slop";
const GITHUB_POST =
  "https://github.blog/open-source/maintainers/welcome-to-the-eternal-september-of-open-source-heres-what-we-plan-to-do-for-maintainers/";
const UAE_PASS_ABOUT =
  "https://u.ae/en/about-the-uae/digital-uae/digital-transformation/platforms-and-apps/the-uae-pass-app";

export function homePage(env: Env, note: string | null): string {
  const isTest = env.uaepass.env !== "production";
  return page(
    env,
    "AI can write a pull request. It can’t show ID.",
    html`
${notice(note)}
<section class="hero">
<div>
<h1><span>AI can write a pull request.</span> <span>It can’t show ID.</span></h1>
<p class="lead">Show there’s a real person behind yours. Verify once with UAE PASS, the UAE’s national digital identity, and your pull requests say “ID checked” in repos that use this app.</p>
<p><a class="button" href="/auth/github/start">Sign in with GitHub</a></p>
<p class="hint">Only the check and its date are shown, unless you choose to add more.</p>
</div>
<figure>
<ul class="pulls">${EXAMPLE_PULLS.map(
      ({ title, checked }) => html`
<li${checked && new Html(' class="known"')}>${PULL_ICON}<div><strong>${title}</strong>${
        checked
          ? html`<span>${UAE_FLAG}ID checked</span>`
          : html`<span>Opened by someone new</span>`
      }</div></li>`,
    )}
</ul>
<figcaption>An example, not real pull requests.${
      isTest && " On this test server, the check says “Test only, no ID was checked” instead."
    }</figcaption>
</figure>
</section>
<section class="problem">
<p class="figure"><strong>59%</strong> of open source maintainers say contributions have grown since generative AI. <a href="${LF_SURVEY}">Linux Foundation survey, 2026</a></p>
<div>
<h2>Open source needs this now</h2>
<p>AI made pull requests almost free to write. Reviewing them still takes a person, and there aren’t enough hours. <a href="${GITHUB_POST}">Some projects now accept them by invitation only.</a></p>
<p>That shuts out real people too. Maintainers need a quick answer to a simple question: is there a real person here?</p>
</div>
</section>
<section class="answer">
<h2>The UAE already has the answer</h2>
<div class="columns">
<div><h3>Backed by a government</h3><p><a href="${UAE_PASS_ABOUT}">UAE PASS</a> is run by UAE government bodies. We only accept accounts it has verified by face or fingerprint.</p></div>
<div><h3>One person, one account</h3><p>Each UAE PASS identity can be linked to one GitHub account, so nobody can use one ID for a crowd of accounts.</p></div>
<div><h3>Private by default</h3><p>Your name, UAE status and nationality stay off your pull requests unless you tick them. You can remove your ID check at any time.</p></div>
</div>
</section>
<section class="limits">
<h2>What it doesn’t say</h2>
<p>It isn’t a review of the code or a promise about the person, and they may still have used AI. Not having it isn’t a bad sign, and it never blocks a pull request.</p>
</section>`,
    {
      wide: true,
      description:
        "Verify once with UAE PASS, the UAE’s national digital identity, and your pull requests show that your ID was checked.",
    },
  );
}

export interface AccountView {
  user: GitHubUser;
  verification: Verification | null;
  csrf: string;
  note: string | null;
  outOfDate: number;
}

export function accountPage(config: Env & Pick<Config, "baseUrl">, view: AccountView): string {
  const { user, verification, csrf, note, outOfDate } = view;
  const isTest = config.uaepass.env !== "production";
  const token = html`<input type="hidden" name="csrf" value="${csrf}">`;
  const label = isTest ? "Test only, no ID was checked" : "ID checked";

  return page(
    config,
    verification ? "Your ID check" : "Get your ID checked",
    html`
${notice(note)}
<h1>${verification ? "Your ID check" : "Get your ID checked"}</h1>
<p class="who">Signed in to GitHub as <strong>@${user.login}</strong></p>
${
  outOfDate > 0 &&
  html`<form class="notice warn" method="post" action="/account/retry">${token}
<p>${outOfDate === 1 ? "1 GitHub update is pending" : `${outOfDate} GitHub updates are pending`}. Retry to apply your sharing choices to pull request checks and comments.</p>
<button class="plain">Update now</button></form>`
}
<form class="choices" method="post" action="/account/save">
${token}
<div class="columns">
<fieldset>
<legend>Also show, if you want</legend>
<p class="hint">Everything here is off unless you tick it. Ticked details are public on your pull requests. Sharing UAE status also posts a 🇦🇪 comment in the conversation. Untick it to remove the comment. Copies may remain in notifications.</p>
${FIELD_NAMES.map(
  (name) => html`<label><input type="checkbox" name="show" value="${name}" class="pick-${name}"${
    verification?.shared[name] ? new Html(" checked") : ""
  }> ${OPTIONAL_FIELDS[name].choice}</label>`,
)}
</fieldset>
<section class="preview" aria-label="Preview">
<h2>What people will see</h2>
<div class="check">
<p class="check-title"><span class="${isTest ? "dot" : "tick"}" aria-hidden="true"></span>${label}: @${user.login}</p>
<dl>${FIELD_NAMES.map(
      (name) =>
        html`<div class="show-${name}"><dt>${OPTIONAL_FIELDS[name].label}</dt><dd>${
          verification?.shared[name] ?? OPTIONAL_FIELDS[name].example
        }</dd></div>`,
    )}</dl>
</div>
</section>
</div>
${
  verification
    ? html`<p><button class="button">Save</button></p>
<p class="hint">To show something new, you'll sign in to UAE PASS again. We don't keep details you haven't chosen to show.</p>`
    : html`<p><button class="button">Continue with UAE PASS</button></p>
<p class="hint">You need a UAE PASS account verified by face or fingerprint. We never store your Emirates ID number, phone, email or gender.</p>`
}
</form>
${
  verification &&
  html`<h2>Repos that don't use this app</h2>
<p>Paste this link into your pull request description:</p>
<p><a class="link" href="/u/${user.id}">${config.baseUrl}/u/${user.id}</a></p>
<h2>Remove your ID check</h2>
<p>This deletes your record and changes your existing pull requests to “ID not checked”. Backups may keep deleted details for up to a week.</p>
<form method="post" action="/account/remove">${token}<button class="plain danger">Remove my ID check</button></form>`
}
<form class="signout" method="post" action="/signout">${token}<button class="plain">Sign out</button></form>`,
  );
}

export function publicPage(env: Env, verification: Verification, currentLogin: string | null): string {
  const isTest = env.uaepass.env !== "production";
  const login = currentLogin ?? verification.login;
  return page(
    env,
    `@${login}`,
    html`
<h1>${isTest ? "Test only, no ID was checked" : "ID checked"}</h1>
<p class="lead">${
      currentLogin
        ? html`This page is about <a href="https://github.com/${currentLogin}">@${currentLogin}</a> on GitHub.`
        : html`GitHub couldn't confirm this account's current username. When last seen it was @${verification.login}.`
    }</p>
<dl class="facts">
<div><dt>${isTest ? "Test login" : "Checked through UAE PASS"}</dt><dd>${formatDate(verification.checkedAt)}</dd></div>
${FIELD_NAMES.filter((name) => verification.shared[name]).map(
  (name) => html`<div><dt>${OPTIONAL_FIELDS[name].label}</dt><dd>${verification.shared[name]}</dd></div>`,
)}
</dl>
<p>Check that the username above matches the person who opened the pull request. This page isn't a review of their code.</p>`,
  );
}

export function messagePage(env: Env, title: string, text: string): string {
  return page(env, title, html`<h1>${title}</h1><p class="lead">${text}</p><p><a class="button" href="/">Go to the start</a></p>`);
}

export const STYLE = `
:root {
  color-scheme: light dark;
  --ink: light-dark(#17211c, #e6ece8);
  --soft: light-dark(#55625b, #a3b0a9);
  --paper: light-dark(#f6f8f6, #111714);
  --card: light-dark(#ffffff, #1a221e);
  --line: light-dark(#d3dbd6, #334039);
  --green: light-dark(#0f6b45, #58c795);
  --on-green: light-dark(#ffffff, #0c1711);
  --amber: light-dark(#fdf0cf, #3a2f12);
  --red: light-dark(#a3261b, #f0968c);
  --deep: light-dark(#0b3f2b, #0d2c20);
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 1rem/1.55 system-ui, sans-serif; }
body { --side: max(1.25rem, (100% - 43.5rem) / 2); }
body.wide { --side: max(1.25rem, (100% - 66rem) / 2); }
main { padding: 2rem var(--side) 3rem; }
footer { padding: 1rem var(--side) 2rem; color: var(--soft); font-size: .875rem; }
footer p { margin: .15rem 0 0; }
a { color: var(--green); }
.brand { margin: 0 0 2.5rem; font-weight: 650; }
.brand a { color: inherit; text-decoration: none; }
h1 { font-size: clamp(1.75rem, 5vw, 2.4rem); line-height: 1.15; letter-spacing: -.02em; margin: 0 0 1rem; text-wrap: balance; }
h2 { font-size: 1.05rem; margin: 2.25rem 0 .4rem; }
p { margin: 0 0 1rem; max-width: 38rem; }
.lead { font-size: 1.125rem; }
.who { color: var(--soft); }
.hint { color: var(--soft); font-size: .9375rem; }
.button { display: inline-block; font: inherit; font-weight: 600; padding: .7rem 1.2rem; border: 0; border-radius: .5rem; background: var(--green); color: var(--on-green); text-decoration: none; cursor: pointer; }
.plain { font: inherit; padding: .5rem .9rem; border: 1px solid var(--line); border-radius: .5rem; background: transparent; color: inherit; cursor: pointer; }
.danger { color: var(--red); border-color: currentColor; }
:focus-visible { outline: 3px solid var(--green); outline-offset: 2px; }
.test-bar { margin: 0; max-width: none; padding: .6rem 1.25rem; background: var(--amber); text-align: center; font-size: .9375rem; }
.notice { padding: .8rem 1rem; border: 1px solid var(--line); border-radius: .5rem; background: var(--card); max-width: none; }
.warn { background: var(--amber); display: flex; gap: 1rem; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 1.5rem; }
.warn p { margin: 0; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 2rem; margin: 1.5rem 0; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
legend, .preview h2 { padding: 0; margin: 0 0 .4rem; font-size: 1.05rem; font-weight: 650; }
label { display: flex; gap: .65rem; align-items: flex-start; padding: .6rem 0; border-top: 1px solid var(--line); cursor: pointer; }
input[type=checkbox] { width: 1.15rem; height: 1.15rem; margin: .2rem 0 0; flex: none; accent-color: var(--green); }
.check { background: var(--card); border: 1px solid var(--line); border-radius: .5rem; padding: .9rem 1rem; overflow-wrap: anywhere; }
.check-title { margin: 0; font-weight: 600; display: flex; gap: .6rem; }
.tick, .dot { flex: none; width: 1.1rem; height: 1.1rem; margin-top: .22rem; border-radius: 50%; }
.tick { background: var(--green); position: relative; }
.tick::after { content: ""; position: absolute; left: .4rem; top: .2rem; width: .28rem; height: .5rem; border: solid var(--on-green); border-width: 0 .13rem .13rem 0; transform: rotate(45deg); }
.dot { border: .15rem solid var(--soft); }
dl { margin: 0; }
.check dl > div { display: none; margin: .5rem 0 0 1.7rem; }
form:has(.pick-name:checked) .show-name,
form:has(.pick-residency:checked) .show-residency,
form:has(.pick-nationality:checked) .show-nationality { display: block; }
dt { color: var(--soft); font-size: .875rem; }
dd { margin: 0; }
.facts { border-top: 1px solid var(--line); margin: 0 0 1.5rem; }
.facts > div { display: flex; justify-content: space-between; gap: 1rem; padding: .7rem 0; border-bottom: 1px solid var(--line); }
.facts dt { font-size: 1rem; }
.facts dd { text-align: right; font-weight: 600; }
.link { overflow-wrap: anywhere; }
.signout { margin-top: 3rem; }

.wide main { padding: 2rem 0 0; }
.wide main > * { margin-inline: 0; padding-inline: var(--side); }
.wide main > .notice { margin: 0 var(--side) 2rem; padding-inline: 1rem; }
.wide .brand { margin-bottom: clamp(2rem, 6vw, 4rem); }
.wide h1 { font-size: clamp(2.1rem, 5.2vw, 3.4rem); line-height: 1.05; letter-spacing: -.035em; }
.wide h1 span { display: block; text-wrap: balance; }
.wide h2 { margin: 0 0 1rem; font-size: clamp(1.5rem, 3vw, 2rem); line-height: 1.15; letter-spacing: -.02em; text-wrap: balance; }
.wide h3 { margin: 0 0 .3rem; font-size: 1.05rem; }
.wide .columns { margin: 0; }
.hero, .problem { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: clamp(2rem, 5vw, 4.5rem); align-items: center; }
.hero { padding-bottom: clamp(3rem, 7vw, 5.5rem); }
.hero .button { margin-top: .75rem; }
figure { margin: 0; min-width: 0; }
figcaption { margin-top: .9rem; color: var(--soft); font-size: .875rem; }
.pulls { list-style: none; margin: 0; padding: 0; }
.pulls li { display: flex; gap: .85rem; padding: .8rem 1.1rem; border-bottom: 1px solid var(--line); color: var(--soft); }
.pulls li:last-child { border-bottom: 0; }
.pulls strong, .pulls div > span { display: block; }
.pulls strong { font-weight: 550; }
.pulls div > span { font-size: .875rem; }
.pulls .known { margin: -1px -.35rem 0; padding: 1.1rem 1.45rem; border: 0; border-radius: .75rem; background: var(--card); color: var(--ink); box-shadow: 0 0 0 1.5px var(--green), 0 1rem 2.5rem -1rem rgb(0 0 0 / .28); }
.pulls .known strong { font-size: 1.125rem; font-weight: 650; }
.pulls .known div > span { display: flex; align-items: center; gap: .5rem; margin-top: .2rem; color: var(--green); font-size: 1rem; font-weight: 600; }
.pull { flex: none; width: 1.15rem; height: 1.15rem; margin-top: .2rem; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
.known .pull { color: var(--green); }
.flag { flex: none; width: 1.35rem; height: .9rem; border-radius: .125rem; box-shadow: 0 0 0 1px var(--line); }
.problem { --soft: #b4c9be; padding-block: clamp(3rem, 7vw, 5rem); background: var(--deep); color: #f1f7f3; }
.problem a { color: inherit; text-underline-offset: .2em; }
.problem p:last-child { margin: 0; }
.figure { margin: 0; font-size: 1.125rem; }
.figure strong { display: block; margin-bottom: .75rem; font-size: clamp(4.5rem, 13vw, 8.5rem); font-weight: 650; line-height: .85; letter-spacing: -.055em; }
.figure a { display: block; margin-top: .5rem; color: var(--soft); font-size: .9375rem; }
.answer { padding-top: clamp(3rem, 7vw, 5rem); }
.answer .columns { grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); }
.limits { padding-block: clamp(2.5rem, 5vw, 3.5rem) clamp(3rem, 6vw, 4.5rem); }
.limits h2 { font-size: 1.05rem; letter-spacing: 0; margin-bottom: .3rem; }
`;
