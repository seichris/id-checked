// Runs the whole app on this computer with made-up GitHub and UAE PASS servers.
// Nothing leaves the machine and no accounts are needed.
import { createServer } from "node:http";
import { startWorld } from "../test/fakes.ts";

const world = await startWorld({ env: "staging", ports: { app: 3000, github: 3001, uaepass: 3002 } });
await world.openPr();

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
createServer((_req, res) => {
  const run = world.github.runs.at(-1);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Pretend PR #12</title><h1>Pretend PR #12 by @alice</h1>
<h2>${escape(run?.output.title ?? "")} (${run?.conclusion})</h2><pre style="white-space:pre-wrap">${escape(run?.output.summary ?? "")}</pre>
<p><a href="${run?.details_url}">Details</a>. Reload this page after you change something.</p>`);
}).listen(3003, "127.0.0.1", () => {
  console.log("The app:             http://127.0.0.1:3000   (you are signed in to pretend GitHub as @alice)");
  console.log("A pretend PR to see: http://127.0.0.1:3003");
  console.log("Press Ctrl+C to stop.");
});
