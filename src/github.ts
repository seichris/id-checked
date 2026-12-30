import { createHash, createHmac, createSign, timingSafeEqual } from "node:crypto";
import type { Config } from "./config.ts";

export interface GitHubUser {
  id: number;
  login: string;
}

export interface CheckOutput {
  conclusion: "success" | "neutral";
  title: string;
  summary: string;
  detailsUrl: string;
}

export const CHECK_NAME = "ID check";

class NotFound extends Error {}

interface IssueComment {
  id: number;
  body: string;
  user: { type: string };
  performed_via_github_app?: { id: number } | null;
}

export class GitHub {
  readonly #config: Config;
  readonly #tokens = new Map<number, { token: string; expiresAt: number }>();
  readonly #logins = new Map<number, { login: string | null; expiresAt: number }>();
  readonly redirectUri: string;

  constructor(config: Config) {
    this.#config = config;
    this.redirectUri = `${config.baseUrl}/auth/github/callback`;
  }

  authorizeUrl(state: string, verifier: string): string {
    const url = new URL("/login/oauth/authorize", this.#config.github.webUrl);
    url.search = new URLSearchParams({
      client_id: this.#config.github.clientId,
      redirect_uri: this.redirectUri,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    return url.href;
  }

  /** Finds out who signed in. The user's token is used once and never stored. */
  async fetchSignedInUser(code: string, verifier: string): Promise<GitHubUser> {
    const response = await fetch(new URL("/login/oauth/access_token", this.#config.github.webUrl), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.#config.github.clientId,
        client_secret: this.#config.github.clientSecret,
        redirect_uri: this.redirectUri,
        code,
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(8000),
    });
    // GitHub reports a bad code with status 200 and an "error" field.
    const body = (await response.json()) as { access_token?: unknown; error?: unknown };
    if (!response.ok || typeof body.access_token !== "string") {
      throw new Error(`GitHub sign-in failed (${String(body.error ?? response.status)})`);
    }
    const user = (await this.#api("GET", "/user", body.access_token)) as Partial<GitHubUser>;
    if (typeof user.id !== "number" || typeof user.login !== "string") throw new Error("GitHub sent no user");
    return { id: user.id, login: user.login };
  }

  /**
   * The account's username right now. Usernames can be changed and then taken by
   * someone else, so public pages go by account ID and look the name up.
   * Returns null if GitHub can't be asked, for example over the rate limit.
   */
  async currentLogin(githubId: number): Promise<string | null> {
    const cached = this.#logins.get(githubId);
    if (cached && cached.expiresAt > Date.now()) return cached.login;
    let login: string | null = null;
    try {
      const user = (await this.#api("GET", `/user/${githubId}`)) as Partial<GitHubUser>;
      if (user.id === githubId && typeof user.login === "string") login = user.login;
    } catch {
      // Handled by the caller, which says the name couldn't be confirmed.
    }
    if (this.#logins.size > 5000) this.#logins.clear();
    this.#logins.set(githubId, { login, expiresAt: Date.now() + (login ? 10 : 1) * 60_000 });
    return login;
  }

  verifyWebhook(body: Buffer, signature: string | undefined): boolean {
    const expected = Buffer.from(
      `sha256=${createHmac("sha256", this.#config.github.webhookSecret).update(body).digest("hex")}`,
    );
    const given = Buffer.from(signature ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  async createCheckRun(installationId: number, repo: string, headSha: string, output: CheckOutput): Promise<number> {
    const token = await this.#installationToken(installationId);
    const run = (await this.#api("POST", `/repos/${repo}/check-runs`, token, {
      name: CHECK_NAME,
      head_sha: headSha,
      ...checkBody(output),
    })) as { id: number };
    return run.id;
  }

  async updateCheckRun(installationId: number, repo: string, checkRunId: number, output: CheckOutput): Promise<void> {
    const token = await this.#installationToken(installationId);
    await this.#api("PATCH", `/repos/${repo}/check-runs/${checkRunId}`, token, checkBody(output));
  }

  /** This app's own comments, oldest first. A marker copied by another user or bot is never authority to edit theirs. */
  async findComments(installation: number, repo: string, pr: number, marker: string): Promise<number[]> {
    const token = await this.#installationToken(installation);
    const ours: number[] = [];
    for (let page = 1; ; page++) {
      const path = `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`;
      const comments = (await this.#api("GET", path, token)) as IssueComment[];
      for (const c of comments) {
        const isOurs = c.user?.type === "Bot" && String(c.performed_via_github_app?.id) === this.#config.github.appId;
        if (isOurs && c.body?.includes(marker)) ours.push(c.id);
      }
      if (comments.length < 100) return ours;
    }
  }

  async createComment(installation: number, repo: string, pr: number, body: string): Promise<number> {
    const token = await this.#installationToken(installation);
    const comment = await this.#api("POST", `/repos/${repo}/issues/${pr}/comments`, token, { body }) as IssueComment;
    if (!Number.isSafeInteger(comment.id)) throw new Error("Missing GitHub comment ID");
    return comment.id;
  }

  /** A 404 can mean the installation lost access. Confirm absence before forgetting the ID. */
  async changeComment(installation: number, repo: string, pr: number, id: number, body: string | null): Promise<boolean> {
    const token = await this.#installationToken(installation);
    try {
      await this.#api(body ? "PATCH" : "DELETE", `/repos/${repo}/issues/comments/${id}`, token, body ? { body } : undefined);
      return true;
    } catch (error) {
      if (!(error instanceof NotFound)) throw error;
      await this.#api("GET", `/repos/${repo}/issues/${pr}/comments?per_page=1`, token);
      return false;
    }
  }

  async #installationToken(installationId: number): Promise<string> {
    const cached = this.#tokens.get(installationId);
    if (cached && cached.expiresAt - Date.now() > 60_000) return cached.token;
    const body = (await this.#api(
      "POST",
      `/app/installations/${installationId}/access_tokens`,
      this.#appJwt(),
    )) as { token: string; expires_at: string };
    this.#tokens.set(installationId, { token: body.token, expiresAt: Date.parse(body.expires_at) });
    return body.token;
  }

  #appJwt(): string {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    // Backdated a minute, as GitHub advises, in case the clocks differ.
    const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
      iat: now - 60,
      exp: now + 540,
      iss: this.#config.github.appId,
    })}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(this.#config.github.privateKey, "base64url");
    return `${unsigned}.${signature}`;
  }

  async #api(method: string, path: string, token?: string, body?: object): Promise<unknown> {
    const response = await fetch(this.#config.github.apiUrl + path, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "id-checked",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 204) return null;
    if (response.status === 404) throw new NotFound(`GitHub ${method} ${path} failed (404)`);
    if (!response.ok) throw new Error(`GitHub ${method} ${path} failed (${response.status})`);
    return response.json();
  }
}

function checkBody(output: CheckOutput): object {
  return {
    status: "completed",
    conclusion: output.conclusion,
    details_url: output.detailsUrl,
    output: { title: output.title, summary: output.summary },
  };
}
