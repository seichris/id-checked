// Stand-ins for GitHub and UAE PASS, used by the tests and by `npm run demo`.
import { createHash, createHmac, createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Config, UaePassEnv } from "../src/config.ts";
import { createApp } from "../src/server.ts";
import { Store } from "../src/store.ts";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

export const PEOPLE: Record<string, { label: string; info: Record<string, unknown> }> = {
  resident: {
    label: "Verified resident",
    info: {
      sub: "SUB1", userType: "SOP3", uuid: "uuid-resident-0001", idn: "784000000000001", fullnameEN: "SAMPLE,,,,RESIDENT,,",
      firstnameEN: "SAMPLE", lastnameEN: "RESIDENT", nationalityEN: "ZZQ", gender: "Male", mobile: "971500000001",
      email: "resident@example.com",
    },
  },
  visitor: {
    label: "Verified visitor",
    info: {
      sub: "SUB2", userType: "SOP3", uuid: "uuid-visitor-0002", profileType: "2", unifiedID: "100000002",
      fullnameEN: "EXAMPLE,VISITOR", nationalityEN: "DEU", mobile: "971500000002", email: "visitor@example.com",
    },
  },
  advanced: {
    label: "Older verified account, no face or fingerprint check (SOP2)",
    info: { sub: "SUB3", userType: "SOP2", uuid: "uuid-advanced-0003", idn: "784000000000003", fullnameEN: "OLDER,ACCOUNT" },
  },
  basic: {
    label: "Unverified account (SOP1)",
    info: { sub: "SUB4", userType: "SOP1", uuid: "uuid-basic-0004", firstnameEN: "BASIC", email: "basic@example.com" },
  },
  hostile: {
    label: "Name with markup in it",
    info: {
      sub: "SUB5", userType: "SOP3", uuid: "uuid-hostile-0005", idn: "784000000000005",
      fullnameEN: "<img src=x> [click](https://evil.example) @octocat **bold**", nationalityEN: "ARE",
    },
  },
};

export interface FakeRun {
  id: number;
  repo: string;
  head_sha: string;
  name: string;
  status: string;
  conclusion: string;
  details_url: string;
  output: { title: string; summary: string };
}

async function listen(server: Server, port = 0): Promise<string> {
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function body(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

export class FakeGitHub {
  users = new Map<number, string>([[101, "alice"], [202, "mallory"]]);
  /** Who is signed in to GitHub in the pretend browser. */
  signedInAs = 101;
  runs: FakeRun[] = [];
  comments: { id: number; repo: string; pr: number; body: string; user: { type: string }; performed_via_github_app: { id: number } }[] = [];
  commentSequence = 0;
  loseCommentResponse = false;
  denyComments = false;
  slowCommentsMs = 0;
  failUpdates = false;
  failLookups = false;
  slowCreateMs = 0;
  origin = "";
  readonly #codes = new Map<string, { id: number; challenge: string }>();
  readonly server = createServer((req, res) => void this.#handle(req, res));

  async start(port?: number): Promise<void> {
    this.origin = await listen(this.server, port);
  }

  runFor(sha: string): FakeRun | undefined {
    return this.runs.filter((r) => r.head_sha === sha).at(-1);
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", this.origin);
    const text = await body(req);

    if (url.pathname === "/login/oauth/authorize") {
      const code = randomBytes(8).toString("hex");
      this.#codes.set(code, { id: this.signedInAs, challenge: url.searchParams.get("code_challenge") ?? "" });
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.href }).end();
      return;
    }
    if (url.pathname === "/login/oauth/access_token") {
      const form = new URLSearchParams(text);
      const grant = this.#codes.get(form.get("code") ?? "");
      this.#codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!grant || grant.challenge !== challenge) return json(res, 200, { error: "bad_verification_code" });
      return json(res, 200, { access_token: `user-${grant.id}` });
    }

    const auth = req.headers.authorization?.replace("Bearer ", "") ?? "";
    if (url.pathname === "/user") {
      const id = Number(auth.replace("user-", ""));
      return json(res, 200, { id, login: this.users.get(id) });
    }
    const userId = /^\/user\/(\d+)$/.exec(url.pathname)?.[1];
    if (userId) {
      if (this.failLookups) return json(res, 403, { message: "rate limited" });
      return json(res, 200, { id: Number(userId), login: this.users.get(Number(userId)) });
    }
    if (/^\/app\/installations\/\d+\/access_tokens$/.test(url.pathname)) {
      const [head, claims, signature] = auth.split(".");
      const valid = createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature ?? "", "base64url");
      if (!valid) return json(res, 401, { message: "bad JWT" });
      return json(res, 201, { token: "installation-token", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }

    const thread = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(url.pathname);
    const single = /^\/repos\/([^/]+\/[^/]+)\/issues\/comments\/(\d+)$/.exec(url.pathname);
    if ((thread || single) && auth === "installation-token") {
      if (this.denyComments) return json(res, 403, {});
      if (this.slowCommentsMs) await new Promise((r) => setTimeout(r, this.slowCommentsMs));
      if (thread) {
        const repo = thread[1]!;
        const pr = Number(thread[2]);
        if (req.method === "GET") {
          const start = (Number(url.searchParams.get("page") || 1) - 1) * 100;
          return json(res, 200, this.comments.filter(c => c.repo === repo && c.pr === pr).slice(start, start + 100));
        }
        if (req.method === "POST") {
          const created = { repo, pr, id: ++this.commentSequence, body: JSON.parse(text).body,
            user: { type: "Bot" }, performed_via_github_app: { id: 1 } };
          this.comments.push(created);
          return this.loseCommentResponse ? json(res, 502, {}) : json(res, 201, created);
        }
      } else if (single) {
        const target = this.comments.find(c => c.id === Number(single[2]) && c.repo === single[1]);
        if (!target) return json(res, 404, {});
        if (req.method === "DELETE") {
          this.comments.splice(this.comments.indexOf(target), 1);
          res.writeHead(204).end();
          return;
        }
        if (req.method === "PATCH") {
          target.body = JSON.parse(text).body;
          return json(res, 200, target);
        }
      }
    }

    const run = /^\/repos\/([^/]+\/[^/]+)\/check-runs(?:\/(\d+))?$/.exec(url.pathname);
    if (run && auth === "installation-token") {
      const data = JSON.parse(text) as Partial<FakeRun>;
      if (req.method === "POST") {
        if (this.slowCreateMs) await new Promise((r) => setTimeout(r, this.slowCreateMs));
        const created = { ...data, id: this.runs.length + 1, repo: run[1] } as FakeRun;
        this.runs.push(created);
        return json(res, 201, created);
      }
      const existing = this.runs.find((r) => r.id === Number(run[2]));
      if (this.failUpdates || !existing) return json(res, 502, { message: "nope" });
      return json(res, 200, Object.assign(existing, data));
    }
    json(res, 404, { message: `no fake for ${req.method} ${url.pathname}` });
  }
}

export class FakeUaePass {
  origin = "";
  tokenRequests = 0;
  readonly #codes = new Map<string, string>();
  readonly #tokens = new Map<string, string>();
  readonly server = createServer((req, res) => void this.#handle(req, res));

  async start(port?: number): Promise<void> {
    this.origin = await listen(this.server, port);
  }

  issueCode(person: string): string {
    const code = randomBytes(8).toString("hex");
    this.#codes.set(code, person);
    return code;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", this.origin);
    const query = url.searchParams;

    if (url.pathname === "/idshub/authorize") {
      const links = Object.entries(PEOPLE).map(([key, person]) => {
        const back = new URL(query.get("redirect_uri") ?? "");
        back.searchParams.set("code", this.issueCode(key));
        back.searchParams.set("state", query.get("state") ?? "");
        return `<li><a href="${back.href.replaceAll("&", "&amp;")}">${person.label}</a></li>`;
      });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Stand-in for UAE PASS</title><h1>Stand-in for UAE PASS (local demo)</h1>
<p>This is not UAE PASS. Pick a made-up person to continue as:</p><ul>${links.join("")}</ul>`);
      return;
    }
    if (url.pathname === "/idshub/token" && req.method === "POST") {
      this.tokenRequests++;
      const basic = Buffer.from(req.headers.authorization?.replace("Basic ", "") ?? "", "base64").toString();
      const person = this.#codes.get(query.get("code") ?? "");
      this.#codes.delete(query.get("code") ?? "");
      if (basic !== "client:client-secret") return json(res, 401, { error: "invalidCredentials" });
      if (!person || query.get("grant_type") !== "authorization_code" || !query.get("redirect_uri")) {
        return json(res, 400, { error: "invalid_grant" });
      }
      const token = randomBytes(8).toString("hex");
      this.#tokens.set(token, person);
      return json(res, 200, { access_token: token, token_type: "Bearer", expires_in: 3600 });
    }
    if (url.pathname === "/idshub/userinfo") {
      const person = this.#tokens.get(req.headers.authorization?.replace("Bearer ", "") ?? "");
      return person ? json(res, 200, PEOPLE[person]?.info) : json(res, 401, { error: "invalid_token" });
    }
    if (url.pathname === "/idshub/logout") {
      res.writeHead(302, { location: query.get("redirect_uri") ?? "/" }).end();
      return;
    }
    json(res, 404, {});
  }
}

export interface World {
  config: Config;
  github: FakeGitHub;
  uaepass: FakeUaePass;
  store: Store;
  base: string;
  webhook(event: string, payload: object, signature?: string): Promise<number>;
  openPr(options?: { number?: number; sha?: string; author?: number; type?: string; action?: string }): Promise<number>;
  stop(): Promise<void>;
}

export async function startWorld(options: {
  env?: UaePassEnv;
  databasePath?: string;
  ports?: { app: number; github: number; uaepass: number };
} = {}): Promise<World> {
  const github = new FakeGitHub();
  const uaepass = new FakeUaePass();
  await Promise.all([github.start(options.ports?.github), uaepass.start(options.ports?.uaepass)]);

  const config: Config = {
    baseUrl: "http://127.0.0.1",
    port: 0,
    databasePath: options.databasePath ?? ":memory:",
    sessionSecret: "test-session-secret-test-session-secret",
    personIdKey: "test-person-id-key-test-person-id-key-00",
    github: {
      webUrl: github.origin,
      apiUrl: github.origin,
      appId: "1",
      clientId: "gh-client",
      clientSecret: "gh-secret",
      webhookSecret: "hook-secret",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    },
    uaepass: { env: options.env ?? "production", origin: uaepass.origin, clientId: "client", clientSecret: "client-secret" },
  };

  // The app needs its own address before it starts, so take a free port first.
  if (options.ports) config.baseUrl = `http://127.0.0.1:${options.ports.app}`;
  else {
    const probe = createServer();
    config.baseUrl = await listen(probe);
    await new Promise((resolve) => probe.close(resolve));
  }
  const store = new Store(config.databasePath, config.uaepass.env);
  const app = createApp(config, store);
  await listen(app, Number(new URL(config.baseUrl).port));

  const webhook: World["webhook"] = async (event, payload, signature) => {
    const text = JSON.stringify(payload);
    const good = `sha256=${createHmac("sha256", config.github.webhookSecret).update(text).digest("hex")}`;
    const response = await fetch(`${config.baseUrl}/webhooks/github`, {
      method: "POST",
      headers: { "x-github-event": event, "x-hub-signature-256": signature ?? good, "content-type": "application/json" },
      body: text,
    });
    return response.status;
  };

  return {
    config, github, uaepass, store, webhook,
    base: config.baseUrl,
    openPr: ({ number = 12, sha = "a".repeat(40), author = 101, type = "User", action = "opened" } = {}) =>
      webhook("pull_request", {
        action,
        installation: { id: 7 },
        repository: { id: 55, full_name: "octo/repo" },
        pull_request: { number, head: { sha }, user: { id: author, login: github.users.get(author), type } },
      }),
    stop: async () => {
      for (const server of [app, github.server, uaepass.server]) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      store.close();
    },
  };
}

/** A tiny browser: keeps cookies and can send the forms on the page. */
export class Browser {
  readonly #world: World;
  readonly cookies = new Map<string, string>();

  constructor(world: World) {
    this.#world = world;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(new URL(path, this.#world.base), {
      ...init,
      redirect: "manual",
      headers: { ...(init.headers as object), cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      if (line.includes("Max-Age=0")) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async page(path = "/"): Promise<string> {
    return (await this.request(path)).text();
  }

  async signIn(githubId = 101): Promise<void> {
    this.#world.github.signedInAs = githubId;
    const start = await this.request("/auth/github/start");
    const github = await fetch(start.headers.get("location") ?? "", { redirect: "manual" });
    await this.request(github.headers.get("location") ?? "");
  }

  async submit(path: string, fields: [string, string][] = []): Promise<Response> {
    const csrf = /name="csrf" value="([^"]+)"/.exec(await this.page())?.[1] ?? "";
    return this.request(path, { method: "POST", body: new URLSearchParams([["csrf", csrf], ...fields]) });
  }

  /** Goes through UAE PASS as one of PEOPLE and returns the page shown at the end. */
  async verify(person: string, show: string[] = []): Promise<string> {
    const start = await this.submit("/account/save", show.map((name) => ["show", name]));
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    await this.request(`/auth/uaepass/callback?code=${this.#world.uaepass.issueCode(person)}&state=${state}`);
    return this.page();
  }
}
