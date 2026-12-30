import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { Browser, startWorld, type World } from "./fakes.ts";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const PRIVATE = ["784000000000001", "971500000001", "resident@example.com", "uuid-resident-0001", "Male"];
const OPTIONAL = ["SAMPLE", "RESIDENT", "ZZQ", "Citizen or resident"];

let world: World;
const folders: string[] = [];
const start = async (options?: Parameters<typeof startWorld>[0]) => (world = await startWorld(options));
function databaseFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "id-checked-"));
  folders.push(folder);
  return folder;
}
const readAll = (folder: string) => readdirSync(folder).map((f) => readFileSync(join(folder, f), "latin1")).join("");

afterEach(async () => {
  await world?.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

describe("homepage", () => {
  it("says the pull requests are examples, and what a test server shows instead", async () => {
    await start({ env: "staging" });
    const page = await new Browser(world).page("/");
    assert.match(page, /An example, not real pull requests\. On this test server, the check says “Test only/);
    assert.match(page, /class="test-bar"/);
  });

  it("has nothing the security policy would block", async () => {
    await start();
    const page = await new Browser(world).page("/");
    assert.doesNotMatch(page, /On this test server/);
    assert.doesNotMatch(page, /<script|<img|<iframe|\sstyle=/);
  });
});

describe("what is shown", () => {
  it("shows only ID checked by default, and stores nothing else about the person", async () => {
    const folder = databaseFolder();
    await start({ databasePath: join(folder, "test.db") });
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    const account = await browser.verify("resident");

    const run = world.github.runFor(SHA_A);
    assert.equal(run?.conclusion, "success");
    assert.equal(run?.output.title, "ID checked: @alice");
    const publicPage = await browser.page("/u/101");
    const database = readAll(folder);
    for (const value of [...PRIVATE, ...OPTIONAL]) {
      for (const [where, text] of Object.entries({ check: JSON.stringify(run), publicPage, account, database })) {
        assert.ok(!text.includes(value), `${value} found in ${where}`);
      }
    }
  });

  it("shows a detail only when it is ticked", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("resident", ["name"]);
    const summary = world.github.runFor(SHA_A)?.output.summary ?? "";
    assert.match(summary, /- Name: SAMPLE RESIDENT/);
    assert.doesNotMatch(summary, /Nationality|UAE status/);
    const page = await browser.page("/u/101");
    assert.match(page, /SAMPLE RESIDENT/);
    assert.doesNotMatch(page, /Nationality|UAE status/);
  });

  it("ignores requests to show details that aren't on the list", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("resident", ["idn", "mobile", "email", "gender", "uuid", "__proto__"]);
    const text = JSON.stringify(world.github.runFor(SHA_A)) + (await browser.page("/u/101"));
    for (const value of PRIVATE) assert.ok(!text.includes(value), value);
  });

  it("tells visitors and residents apart when that is ticked", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("visitor", ["residency", "nationality"]);
    const summary = world.github.runFor(SHA_A)?.output.summary ?? "";
    assert.match(summary, /- UAE status: Visitor/);
    assert.match(summary, /- Nationality: DEU/);
  });

  it("shows citizens and residents as one group, and never the Emirates ID number behind it", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("resident", ["residency"]);
    const run = world.github.runFor(SHA_A);
    assert.match(run?.output.summary ?? "", /- UAE status: Citizen or resident/);
    assert.doesNotMatch(run?.output.title ?? "", /resident/i);
    const shown = JSON.stringify(run) + (await browser.page("/u/101"));
    for (const value of PRIVATE) assert.ok(!shown.includes(value), value);
  });

  it("doesn't let a name add markup, links or mentions", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("hostile", ["name"]);
    const line = world.github.runFor(SHA_A)?.output.summary.split("\n").find((l) => l.startsWith("- Name:")) ?? "";
    assert.ok(line);
    assert.doesNotMatch(line.slice("- Name:".length), /[<>[\]()@*]/);
    assert.ok(!(await browser.page("/u/101")).includes("<img"));
  });
});

describe("changing your mind", () => {
  it("removes a detail everywhere when it is unticked, without a new UAE PASS sign-in", async () => {
    const folder = databaseFolder();
    await start({ databasePath: join(folder, "test.db") });
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr({ sha: SHA_A });
    await world.openPr({ sha: SHA_B, action: "synchronize" });
    await browser.verify("resident", ["name", "nationality"]);
    const signIns = world.uaepass.tokenRequests;

    const saved = await browser.submit("/account/save", [["show", "nationality"]]);
    assert.equal(saved.headers.get("location"), "/");
    assert.equal(world.uaepass.tokenRequests, signIns);
    for (const sha of [SHA_A, SHA_B]) {
      const summary = world.github.runFor(sha)?.output.summary ?? "";
      assert.doesNotMatch(summary, /SAMPLE/);
      assert.match(summary, /Nationality: ZZQ/);
    }
    assert.ok(readAll(folder).includes("ZZQ"));
    assert.ok(!readAll(folder).includes("SAMPLE"));

    await browser.submit("/account/remove");
    assert.ok(!readAll(folder).includes("ZZQ"));
  });

  it("asks for UAE PASS again before showing something new", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    const response = await browser.submit("/account/save", [["show", "name"]]);
    assert.ok(response.headers.get("location")?.startsWith(`${world.uaepass.origin}/idshub/authorize?`));
    assert.deepEqual(world.store.getVerification(101)?.shared, {});
  });

  it("deletes the record and resets every PR check on removal", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr({ sha: SHA_A });
    await world.openPr({ sha: SHA_B, number: 13 });
    await browser.verify("resident", ["name"]);
    await browser.submit("/account/remove");
    for (const sha of [SHA_A, SHA_B]) {
      const run = world.github.runFor(sha);
      assert.equal(run?.conclusion, "neutral");
      assert.equal(run?.output.title, "ID not checked: @alice");
      assert.doesNotMatch(run?.output.summary ?? "", /SAMPLE/);
    }
    assert.equal(world.store.getVerification(101), null);
    assert.equal((await browser.request("/u/101")).status, 404);
  });

  it("says so when GitHub can't be updated, and lets the person retry", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("resident", ["name"]);
    world.github.failUpdates = true;
    await browser.submit("/account/remove");
    assert.match(await browser.page(), /1 GitHub update is pending/);
    world.github.failUpdates = false;
    await browser.submit("/account/retry");
    assert.doesNotMatch(await browser.page(), /update is pending|Update now/);
    assert.equal(world.github.runFor(SHA_A)?.output.title, "ID not checked: @alice");
  });
});

describe("who counts as checked", () => {
  for (const person of ["basic", "advanced"]) {
    it(`turns away the ${person} account`, async () => {
      await start();
      const browser = new Browser(world);
      await browser.signIn();
      assert.match(await browser.verify(person, ["name"]), /hasn&#39;t had a face or fingerprint check/);
      assert.equal(world.store.getVerification(101), null);
    });
  }

  it("never says ID checked when using staging, and forgets staging records in production", async () => {
    const databasePath = join(databaseFolder(), "test.db");
    await start({ env: "staging", databasePath });
    const browser = new Browser(world);
    await browser.signIn();
    await world.openPr();
    await browser.verify("resident");
    const run = world.github.runFor(SHA_A);
    assert.equal(run?.conclusion, "neutral");
    assert.equal(run?.output.title, "Test only, no ID was checked: @alice");
    assert.match(await browser.page("/u/101"), /<h1>Test only/);
    await world.stop();

    await start({ env: "production", databasePath });
    assert.equal(world.store.getVerification(101), null);
  });

  it("links one person to one GitHub account", async () => {
    await start();
    const alice = new Browser(world);
    await alice.signIn(101);
    await alice.verify("resident");
    const mallory = new Browser(world);
    await mallory.signIn(202);
    assert.match(await mallory.verify("resident"), /already linked to another GitHub account/);
    assert.equal(world.store.getVerification(202), null);

    await alice.submit("/account/remove");
    await mallory.verify("resident");
    assert.ok(world.store.getVerification(202));
  });
});

describe("pull requests", () => {
  it("shows a neutral check at first, then updates it after the ID check", async () => {
    await start();
    await world.openPr();
    assert.equal(world.github.runFor(SHA_A)?.conclusion, "neutral");
    assert.equal(world.github.runFor(SHA_A)?.output.title, "ID not checked: @alice");
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    assert.equal(world.github.runFor(SHA_A)?.conclusion, "success");
    assert.equal(world.github.runs.length, 1);
  });

  it("isn't green for someone who reuses a checked person's commit", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    await world.openPr({ number: 12, author: 101 });
    assert.equal(world.github.runFor(SHA_A)?.conclusion, "success");
    await world.openPr({ number: 99, author: 202 });
    const run = world.github.runFor(SHA_A);
    assert.equal(run?.conclusion, "neutral");
    assert.equal(run?.output.title, "ID checked: @alice. Not checked: @mallory");
  });

  it("ends up right when the ID check finishes while GitHub is still creating the check", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    world.github.slowCreateMs = 300;
    const opening = world.openPr();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await browser.verify("resident");
    await opening;
    assert.equal(world.github.runFor(SHA_A)?.conclusion, "success");
    assert.equal(world.github.runs.length, 1);
  });

  it("rejects unsigned webhooks and ignores bots", async () => {
    await start();
    assert.equal(await world.webhook("pull_request", { action: "opened" }, "sha256=bad"), 401);
    assert.equal(await world.openPr({ type: "Bot" }), 204);
    assert.equal(world.github.runs.length, 0);
  });

  it("refreshes a check when someone re-runs it", async () => {
    await start();
    await world.openPr();
    const run = world.github.runFor(SHA_A);
    assert.ok(run);
    run.output = { title: "stale", summary: "" };
    await world.webhook("check_run", {
      action: "rerequested", installation: { id: 7 }, repository: { id: 55, full_name: "octo/repo" }, check_run: { head_sha: SHA_A },
    });
    assert.equal(world.github.runFor(SHA_A)?.output.title, "ID not checked: @alice");
  });
});

describe("sign-in safety", () => {
  it("refuses a UAE PASS reply in a browser that didn't start it", async () => {
    await start();
    const victim = new Browser(world);
    await victim.signIn(101);
    const attacker = new Browser(world);
    await attacker.signIn(202);
    const begun = await attacker.submit("/account/save");
    const state = new URL(begun.headers.get("location") ?? "").searchParams.get("state");
    await victim.request(`/auth/uaepass/callback?code=${world.uaepass.issueCode("resident")}&state=${state}`);
    assert.equal(world.store.getVerification(101), null);
    assert.equal(world.store.getVerification(202), null);
    assert.equal(world.uaepass.tokenRequests, 0);
  });

  it("refuses a wrong state, a reused reply and a changed cookie", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.submit("/account/save");
    await browser.request(`/auth/uaepass/callback?code=${world.uaepass.issueCode("resident")}&state=wrong`);
    await browser.request(`/auth/uaepass/callback?code=${world.uaepass.issueCode("resident")}&state=wrong`);
    assert.equal(world.uaepass.tokenRequests, 0);

    const sealed = browser.cookies.get("idc_session") ?? "";
    const forged = Buffer.from(JSON.stringify({ data: { id: 202, login: "mallory" }, exp: Date.now() + 9e6 })).toString("base64url");
    browser.cookies.set("idc_session", `${forged}.${sealed.split(".")[1]}`);
    assert.match(await browser.page(), /Sign in with GitHub/);
  });

  it("saves nothing when the person cancels in UAE PASS", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    const begun = await browser.submit("/account/save", [["show", "name"]]);
    const state = new URL(begun.headers.get("location") ?? "").searchParams.get("state");
    await browser.request(`/auth/uaepass/callback?error=access_denied&state=${state}`);
    assert.match(await browser.page(), /nothing was saved/);
    assert.equal(world.store.getVerification(101), null);
    assert.equal(world.uaepass.tokenRequests, 0);
  });

  it("doesn't link a sign-in started for one GitHub account to another", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn(101);
    const begun = await browser.submit("/account/save");
    const state = new URL(begun.headers.get("location") ?? "").searchParams.get("state");
    const flow = browser.cookies.get("idc_flow") ?? "";
    await browser.signIn(202);
    browser.cookies.set("idc_flow", flow);
    await browser.request(`/auth/uaepass/callback?code=${world.uaepass.issueCode("resident")}&state=${state}`);
    assert.equal(world.store.getVerification(202), null);
    assert.equal(world.uaepass.tokenRequests, 0);
  });

  it("refuses forms without the page's token", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    const response = await browser.request("/account/remove", { method: "POST", body: new URLSearchParams() });
    assert.equal(response.status, 403);
    assert.ok(world.store.getVerification(101));
  });
});

describe("public page", () => {
  it("follows the account when its username changes, and admits when it can't tell", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    world.github.users.set(101, "alice-renamed");
    const response = await browser.request("/u/101");
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
    assert.match(await response.text(), /@alice-renamed/);
  });

  it("admits when GitHub can't confirm the username", async () => {
    await start();
    const browser = new Browser(world);
    await browser.signIn();
    await browser.verify("resident");
    world.github.failLookups = true;
    assert.match(await browser.page("/u/101"), /couldn't confirm this account's current username/);
  });
});
