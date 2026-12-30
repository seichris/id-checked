// Prints a link that opens GitHub's "new app" form with the right settings filled in.
const base = process.env.BASE_URL?.replace(/\/$/, "");
if (!base?.startsWith("https://")) {
  console.error("Set BASE_URL to the public https address of your server first. GitHub has to be able to reach it.");
  process.exit(1);
}
const org = process.argv[2];
const url = new URL(org ? `https://github.com/organizations/${org}/settings/apps/new` : "https://github.com/settings/apps/new");
const params: [string, string][] = [
  ["name", "ID checked"],
  ["description", "Shows “ID checked” on a pull request after its author verifies with UAE PASS."],
  ["url", base],
  ["callback_urls[]", `${base}/auth/github/callback`],
  ["public", "true"],
  ["webhook_active", "true"],
  ["webhook_url", `${base}/webhooks/github`],
  ["events[]", "pull_request"],
  ["checks", "write"],
  ["pull_requests", "write"],
];
for (const [key, value] of params) url.searchParams.append(key, value);
console.log(url.href);
