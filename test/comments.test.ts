import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { Browser, startWorld, type World } from "./fakes.ts";

let w: World;
async function setup(env: "staging" | "production" = "staging") {
  w = await startWorld({ env });
  const browser = new Browser(w);
  await browser.signIn();
  return browser;
}
afterEach(async () => w?.stop());

describe("PR conversation", () => {
  it("uses the combined category and an explicit staging disclaimer, only after opt-in", async () => {
    const browser = await setup();
    await w.openPr();
    await browser.verify("resident", ["name", "nationality"]);
    assert.equal(w.github.comments.length, 0);
    await browser.verify("resident", ["name", "nationality", "residency"]);
    const comment = w.github.comments[0]!;
    assert.equal(comment.repo, "octo/repo");
    assert.equal(comment.pr, 12);
    assert.match(comment.body, /^\*\*Test only\*\* · 🇦🇪 \*\*UAE citizen or resident\*\*/);
    assert.doesNotMatch(comment.body, /ID checked|ZZQ|SAMPLE|784000|uuid-|@/);
    assert.equal(w.github.runs[0]?.conclusion, "neutral");
    await browser.submit("/account/save", [["show","name"]]);
    assert.equal(w.github.comments.length, 0);
    assert.equal(w.github.commentSequence, 1);
  });

  it("keeps a single dated comment per PR across retries, pushes, and shared commits", async () => {
    const browser = await setup("production");
    await browser.verify("visitor", ["residency"]);
    await Promise.all([w.openPr(), w.openPr(), w.openPr({ action: "synchronize", sha: "b".repeat(40) })]);
    await w.openPr({ number: 22, author: 202 });
    await w.openPr({ number: 23, type: "Bot" });
    assert.equal(w.github.commentSequence, 1);
    const original = w.github.comments[0]!;
    assert.match(original.body, /^🇦🇪 \*\*Visitor\*\*/);
    assert.match(original.body, /\d{1,2} \w+ \d{4}/);
    assert.doesNotMatch(original.body, /Test only|resident|citizen/i);
    await w.openPr({ number: 30 });
    assert.deepEqual(w.github.comments.map(c => c.pr), [12, 30]);
    await browser.submit("/account/remove");
    assert.equal(w.github.comments.length, 0);
  });

  it("recovers a lost POST result without trusting copied markers or duplicating the comment", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    w.github.loseCommentResponse = true;
    assert.equal(await w.openPr(), 500);
    const original = w.github.comments[0]!;
    const copy = { ...original, id: 444, performed_via_github_app: { id: 2 } };
    w.github.comments.unshift(copy);
    w.github.loseCommentResponse = false;
    assert.equal(await w.openPr(), 204);
    assert.equal(w.github.commentSequence, 1);
    assert.equal(w.store.getComment(55, 12)?.id, original.id);
    await browser.submit("/account/remove");
    assert.deepEqual(w.github.comments, [copy]);
  });

  it("removes every copy of its own comment on opt-out, and nobody else's", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    await w.openPr();
    const original = w.github.comments[0]!;
    // GitHub can finish a slow create after we gave up on it and posted another.
    const late = { ...original, id: 900 };
    const quoted = { ...original, id: 901, user: { type: "User" }, performed_via_github_app: { id: 2 } };
    w.github.comments.push(late, quoted);
    await browser.submit("/account/save");
    assert.deepEqual(w.github.comments, [quoted]);
    assert.doesNotMatch(await browser.page(), /Update now/);
  });

  it("finds its earlier comment instead of posting again when its own record is missing", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    await w.openPr();
    w.store.setComment(55, 12, null);
    await w.openPr();
    assert.equal(w.github.commentSequence, 1);
    await browser.submit("/account/remove");
    assert.equal(w.github.comments.length, 0);
  });

  it("leaves no comment when someone opts out while it is being posted", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    w.github.slowCommentsMs = 150;
    const opening = w.openPr();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await browser.submit("/account/remove");
    await opening;
    assert.equal(w.github.comments.length, 0);
    assert.equal(w.store.getComment(55, 12), null);
    assert.doesNotMatch(await browser.page(), /Update now/);
  });

  it("updates in place on re-run and recovers when a moderator deleted the comment", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    await w.openPr();
    const rerun = () => w.webhook("check_run", {
      action: "rerequested", installation: { id: 7 }, repository: { id: 55, full_name: "octo/repo" },
      check_run: { head_sha: "a".repeat(40) },
    });
    w.github.comments[0]!.body = "stale";
    await rerun();
    assert.match(w.github.comments[0]!.body, /🇦🇪/);
    assert.equal(w.github.commentSequence, 1);
    w.github.comments.pop();
    await rerun();
    assert.equal(w.github.comments.length, 1);
    assert.equal(w.github.commentSequence, 2);
  });

  it("keeps failed comment removals retryable even when the check is current", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    await w.openPr();
    w.github.denyComments = true;
    await browser.submit("/account/remove");
    assert.match(await browser.page(), /Update now/);
    assert.doesNotMatch(w.github.runs[0]!.output.summary, /Citizen or resident/);
    assert.equal(w.github.comments.length, 1);
    w.github.denyComments = false;
    await browser.submit("/account/retry");
    assert.doesNotMatch(await browser.page(), /Update now/);
    assert.equal(w.github.comments.length, 0);
  });

  it("withdraws the comment even if the check update fails", async () => {
    const browser = await setup();
    await browser.verify("resident", ["residency"]);
    await w.openPr();
    w.github.failUpdates = true;
    await browser.submit("/account/remove");
    assert.equal(w.github.comments.length, 0);
    assert.match(await browser.page(), /Update now/);
  });
});
