import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { UaePassEnv } from "./config.ts";
import type { Shared } from "./disclosure.ts";

export interface Verification {
  githubId: number;
  login: string;
  checkedAt: string;
  shared: Shared;
}

export interface PullHead {
  repoId: number;
  prNumber: number;
  headSha: string;
  githubId: number;
  login: string;
}

export interface CheckRun {
  repoId: number;
  headSha: string;
  repoName: string;
  installationId: number;
  checkRunId: number | null;
  /** Digest of what the check on GitHub says now, so out-of-date checks can be found. */
  shown: string | null;
}

export interface CommentState {
  // A null ID means the create request may have reached GitHub before we lost the response.
  id: number | null;
  shown: string | null;
}

export class AlreadyLinkedError extends Error {}

// Every verification belongs to one UAE PASS environment, and reads only see the
// current one. Test records can't turn into real ones when a server goes live.
export class Store {
  readonly #db: DatabaseSync;
  readonly #env: UaePassEnv;

  constructor(path: string, env: UaePassEnv) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.#env = env;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      -- Overwrite deleted data, and keep no write-ahead log that could still hold it.
      PRAGMA journal_mode = DELETE;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS verifications (
        env TEXT NOT NULL,
        github_id INTEGER NOT NULL,
        login TEXT NOT NULL,
        person_hash TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        shared TEXT NOT NULL,
        PRIMARY KEY (env, github_id),
        UNIQUE (env, person_hash)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS pull_heads (
        repo_id INTEGER NOT NULL,
        pr_number INTEGER NOT NULL,
        head_sha TEXT NOT NULL,
        github_id INTEGER NOT NULL,
        login TEXT NOT NULL,
        PRIMARY KEY (repo_id, pr_number, head_sha)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS pull_heads_by_author ON pull_heads (github_id);
      CREATE INDEX IF NOT EXISTS pull_heads_by_commit ON pull_heads (repo_id, head_sha);
      CREATE TABLE IF NOT EXISTS status_comments (
        repo_id INTEGER NOT NULL,
        pr_number INTEGER NOT NULL,
        comment_id INTEGER,
        shown TEXT,
        PRIMARY KEY (repo_id, pr_number)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS check_runs (
        repo_id INTEGER NOT NULL,
        head_sha TEXT NOT NULL,
        repo_name TEXT NOT NULL,
        installation_id INTEGER NOT NULL,
        check_run_id INTEGER,
        shown TEXT,
        PRIMARY KEY (repo_id, head_sha)
      ) STRICT;
    `);
  }

  getVerification(githubId: number): Verification | null {
    const row = this.#db
      .prepare("SELECT github_id, login, checked_at, shared FROM verifications WHERE env = ? AND github_id = ?")
      .get(this.#env, githubId);
    if (!row) return null;
    return {
      githubId: Number(row.github_id),
      login: String(row.login),
      checkedAt: String(row.checked_at),
      shared: JSON.parse(String(row.shared)) as Shared,
    };
  }

  saveVerification(v: Verification, personHash: string): void {
    const other = this.#db
      .prepare("SELECT 1 FROM verifications WHERE env = ? AND person_hash = ? AND github_id <> ?")
      .get(this.#env, personHash, v.githubId);
    if (other) throw new AlreadyLinkedError();
    this.#db
      .prepare(
        `INSERT INTO verifications (env, github_id, login, person_hash, checked_at, shared) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (env, github_id) DO UPDATE SET
           login = excluded.login, person_hash = excluded.person_hash,
           checked_at = excluded.checked_at, shared = excluded.shared`,
      )
      .run(this.#env, v.githubId, v.login, personHash, v.checkedAt, JSON.stringify(v.shared));
  }

  setShared(githubId: number, shared: Shared): void {
    this.#db
      .prepare("UPDATE verifications SET shared = ? WHERE env = ? AND github_id = ?")
      .run(JSON.stringify(shared), this.#env, githubId);
  }

  removeVerification(githubId: number): void {
    this.#db.prepare("DELETE FROM verifications WHERE env = ? AND github_id = ?").run(this.#env, githubId);
  }

  savePullHead(head: PullHead, repoName: string, installationId: number): void {
    this.#db
      .prepare(
        `INSERT INTO pull_heads (repo_id, pr_number, head_sha, github_id, login) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (repo_id, pr_number, head_sha) DO UPDATE SET login = excluded.login`,
      )
      .run(head.repoId, head.prNumber, head.headSha, head.githubId, head.login);
    this.#db
      .prepare(
        `INSERT INTO check_runs (repo_id, head_sha, repo_name, installation_id) VALUES (?, ?, ?, ?)
         ON CONFLICT (repo_id, head_sha) DO UPDATE SET
           repo_name = excluded.repo_name, installation_id = excluded.installation_id`,
      )
      .run(head.repoId, head.headSha, repoName, installationId);
    this.#db
      .prepare("UPDATE verifications SET login = ? WHERE github_id = ? AND login <> ?")
      .run(head.login, head.githubId, head.login);
  }

  pullHeads(repoId: number, headSha: string): PullHead[] {
    return this.#db
      .prepare(
        "SELECT repo_id, pr_number, head_sha, github_id, login FROM pull_heads WHERE repo_id = ? AND head_sha = ? ORDER BY pr_number",
      )
      .all(repoId, headSha)
      .map((row) => ({
        repoId: Number(row.repo_id),
        prNumber: Number(row.pr_number),
        headSha: String(row.head_sha),
        githubId: Number(row.github_id),
        login: String(row.login),
      }));
  }

  getCheckRun(repoId: number, headSha: string): CheckRun | null {
    const row = this.#db.prepare("SELECT * FROM check_runs WHERE repo_id = ? AND head_sha = ?").get(repoId, headSha);
    return row ? toCheckRun(row) : null;
  }

  checkRunsFor(githubId: number): CheckRun[] {
    return this.#db
      .prepare(
        `SELECT DISTINCT c.* FROM check_runs c
         JOIN pull_heads p ON p.repo_id = c.repo_id AND p.head_sha = c.head_sha
         WHERE p.github_id = ?`,
      )
      .all(githubId)
      .map(toCheckRun);
  }

  setCheckRun(repoId: number, headSha: string, checkRunId: number, shown: string): void {
    this.#db
      .prepare("UPDATE check_runs SET check_run_id = ?, shown = ? WHERE repo_id = ? AND head_sha = ?")
      .run(checkRunId, shown, repoId, headSha);
  }

  getComment(repoId: number, prNumber: number): CommentState | null {
    const row = this.#db.prepare("SELECT * FROM status_comments WHERE repo_id = ? AND pr_number = ?").get(repoId, prNumber);
    if (!row) return null;
    return {
      id: row.comment_id === null ? null : Number(row.comment_id),
      shown: row.shown === null ? null : String(row.shown),
    };
  }

  setComment(repoId: number, prNumber: number, state: CommentState | null): void {
    if (!state) {
      this.#db.prepare("DELETE FROM status_comments WHERE repo_id = ? AND pr_number = ?").run(repoId, prNumber);
      return;
    }
    this.#db.prepare(
      `INSERT INTO status_comments (repo_id, pr_number, comment_id, shown) VALUES (?, ?, ?, ?)
       ON CONFLICT (repo_id, pr_number) DO UPDATE SET comment_id = excluded.comment_id, shown = excluded.shown`,
    ).run(repoId, prNumber, state.id, state.shown);
  }

  close(): void {
    this.#db.close();
  }
}

function toCheckRun(row: Record<string, unknown>): CheckRun {
  return {
    repoId: Number(row.repo_id),
    headSha: String(row.head_sha),
    repoName: String(row.repo_name),
    installationId: Number(row.installation_id),
    checkRunId: row.check_run_id === null ? null : Number(row.check_run_id),
    shown: row.shown === null ? null : String(row.shown),
  };
}
