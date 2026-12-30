import { createHash } from "node:crypto";
import type { Config } from "./config.ts";
import { FIELD_NAMES, OPTIONAL_FIELDS } from "./disclosure.ts";
import type { CheckOutput, GitHub } from "./github.ts";
import type { CheckRun, PullHead, Store, Verification } from "./store.ts";

export interface Author {
  head: PullHead;
  verification: Verification | null;
}

export interface SyncResult {
  updated: number;
  failed: number;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
}

/** Turns ASCII punctuation into entities, so a name can't add links, mentions or formatting to a PR. */
export function escapeMarkdown(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[!-/:-@[-`{-~]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * What the check says for one commit.
 *
 * GitHub attaches checks to commits, not to PRs. If someone opens a second PR
 * with a commit from a checked person's PR, both PRs show the same check. So the
 * check names every author, and is only green when all of them are checked.
 */
export function renderCheck(authors: Author[], config: Pick<Config, "baseUrl" | "uaepass">): CheckOutput {
  const { baseUrl, uaepass } = config;
  const isTest = uaepass.env !== "production";
  const checked = authors.filter((a) => a.verification);
  const unchecked = authors.filter((a) => !a.verification);
  const names = (list: Author[]) => [...new Set(list.map((a) => `@${a.head.login}`))].join(", ");

  const sections = authors.map(({ head, verification }) => {
    const who = `**@${head.login}**, who opened #${head.prNumber}`;
    if (!verification) {
      return `${who}, hasn't linked an ID check. It's optional. If this is you, you can [add one](${baseUrl}/).`;
    }
    const when = formatDate(verification.checkedAt);
    const lines = [
      isTest
        ? `${who}, used a UAE PASS **test** login on ${when}. No real ID was checked.`
        : `${who}, had their ID checked through UAE PASS on ${when}.`,
    ];
    const shared = FIELD_NAMES.filter((name) => verification.shared[name]);
    if (shared.length) {
      lines.push("", `Also shared by @${head.login}:`, "");
      for (const name of shared) {
        lines.push(`- ${OPTIONAL_FIELDS[name].label}: ${escapeMarkdown(verification.shared[name] ?? "")}`);
      }
    }
    return lines.join("\n");
  });

  let title: string;
  if (!checked.length) title = `ID not checked: ${names(unchecked)}`;
  else if (isTest) title = `Test only, no ID was checked: ${names(checked)}`;
  else if (unchecked.length) title = `ID checked: ${names(checked)}. Not checked: ${names(unchecked)}`;
  else title = `ID checked: ${names(checked)}`;

  const only = authors.length === 1 ? authors[0] : undefined;
  return {
    // Never "failure": an ID check is optional and must not block anyone's work.
    conclusion: checked.length && !unchecked.length && !isTest ? "success" : "neutral",
    title,
    summary: [...sections, "This is about who opened the pull request. It isn't a review of the code."].join("\n\n"),
    detailsUrl: only?.verification ? `${baseUrl}/u/${only.head.githubId}` : `${baseUrl}/`,
  };
}

const COMMENT_MARKER = "<!-- id-checked:uae-status -->";

/** Each conversation belongs to one PR author, even when commits are shared. */
export function renderStatusComment(v: Verification | null, env: Config["uaepass"]["env"]): string | null {
  const status = v?.shared.residency;
  if (!v || (status !== "Citizen or resident" && status !== "Visitor")) return null;
  const label = status === "Visitor" ? "Visitor" : "UAE citizen or resident";
  const date = formatDate(v.checkedAt);
  const title = env !== "production" ? `**Test only** · 🇦🇪 **${label}**` : `🇦🇪 **${label}**`;
  const detail = env !== "production"
    ? `The PR author used a UAE PASS test account on ${date}. This does not verify real citizenship or residency.`
    : `The PR author shared this UAE PASS status from ${date}. It may have changed since then.`;
  return [title, detail, COMMENT_MARKER].join("\n\n");
}

export class Checks {
  readonly #config: Config;
  readonly #store: Store;
  readonly #github: GitHub;
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(config: Config, store: Store, github: GitHub) {
    this.#config = config;
    this.#store = store;
    this.#github = github;
  }

  /** Makes the check on GitHub match the database. Does nothing if it already does. */
  async sync(repoId: number, headSha: string, force = false): Promise<void> {
    // A check failure must not prevent withdrawal of a public comment, or vice versa.
    const jobs = [
      this.#locked(`check/${repoId}/${headSha}`, () => this.#syncNow(repoId, headSha, force)),
      ...this.#store.pullHeads(repoId, headSha).map(head =>
        this.#locked(`comment/${repoId}/${head.prNumber}`, () => this.#syncComment(head, force))),
    ];
    const results = await Promise.allSettled(jobs);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  async #locked(key: string, work: () => Promise<void>): Promise<void> {
    const previous = this.#locks.get(key) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(work);
    this.#locks.set(key, current);
    try {
      await current;
    } finally {
      if (this.#locks.get(key) === current) this.#locks.delete(key);
    }
  }

  #comment(head: PullHead) {
    const previous = this.#store.getComment(head.repoId, head.prNumber);
    const body = renderStatusComment(this.#store.getVerification(head.githubId), this.#config.uaepass.env);
    const digest = body ? digestOf(body) : null;
    return { previous, body, digest, dirty: body ? previous?.shown !== digest : previous !== null };
  }

  async #syncComment(head: PullHead, force: boolean): Promise<void> {
    const { repoId, prNumber, headSha } = head;
    const run = this.#store.getCheckRun(repoId, headSha);
    const { previous, body, digest, dirty } = this.#comment(head);
    if (!run || (!dirty && !(force && body))) return;
    const { installationId, repoName } = run;
    let id = previous?.id ?? null;
    // Record the in-flight write before waiting for anything, so a simultaneous
    // opt-out or lost HTTP response always leaves a retryable record.
    this.#store.setComment(repoId, prNumber, { id, shown: null });
    if (!id || !body || force) {
      // GitHub can finish a create after we gave up on it. Look for every copy, so
      // a comment is never posted twice and none outlives an opt-out.
      const found = await this.#github.findComments(installationId, repoName, prNumber, COMMENT_MARKER);
      id ??= found[0] ?? null;
      this.#store.setComment(repoId, prNumber, { id, shown: null });
      for (const copy of found) {
        if (copy !== id) await this.#github.changeComment(installationId, repoName, prNumber, copy, null);
      }
    }
    if (id && !await this.#github.changeComment(installationId, repoName, prNumber, id, body)) id = null;
    if (body && !id) {
      this.#store.setComment(repoId, prNumber, { id: null, shown: null });
      id = await this.#github.createComment(installationId, repoName, prNumber, body);
    }
    this.#store.setComment(repoId, prNumber, body ? { id, shown: digest } : null);
  }

  async #syncNow(repoId: number, headSha: string, force: boolean): Promise<void> {
    const run = this.#store.getCheckRun(repoId, headSha);
    if (!run) return;
    const output = this.#render(run);
    const digest = digestOf(output);
    if (run.checkRunId === null) {
      const id = await this.#github.createCheckRun(run.installationId, run.repoName, headSha, output);
      this.#store.setCheckRun(repoId, headSha, id, digest);
    } else if (force || run.shown !== digest) {
      await this.#github.updateCheckRun(run.installationId, run.repoName, run.checkRunId, output);
      this.#store.setCheckRun(repoId, headSha, run.checkRunId, digest);
    }
  }

  /** Updates every check on this person's PRs, including on older commits. */
  async syncAllFor(githubId: number): Promise<SyncResult> {
    const result: SyncResult = { updated: 0, failed: 0 };
    const queue = this.#outOfDate(githubId);
    const worker = async () => {
      for (let run = queue.pop(); run; run = queue.pop()) {
        try {
          await this.sync(run.repoId, run.headSha);
          result.updated++;
        } catch (error) {
          result.failed++;
          console.error("Could not update a check:", error instanceof Error ? error.message : error);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return result;
  }

  countOutOfDate(githubId: number): number {
    return this.#outOfDate(githubId).length;
  }

  #outOfDate(githubId: number): CheckRun[] {
    const pending = new Set<string>();
    return this.#store.checkRunsFor(githubId).filter(run => {
      let dirty = run.shown !== digestOf(this.#render(run));
      for (const head of this.#store.pullHeads(run.repoId, run.headSha)) {
        const key = `${head.repoId}/${head.prNumber}`;
        if (head.githubId === githubId && !pending.has(key) && this.#comment(head).dirty) {
          pending.add(key);
          dirty = true;
        }
      }
      return dirty;
    });
  }

  #render(run: CheckRun): CheckOutput {
    const authors = this.#store
      .pullHeads(run.repoId, run.headSha)
      .map((head) => ({ head, verification: this.#store.getVerification(head.githubId) }));
    return renderCheck(authors, this.#config);
  }
}

function digestOf(output: CheckOutput | string): string {
  return createHash("sha256").update(JSON.stringify(output)).digest("hex");
}
