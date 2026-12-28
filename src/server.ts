import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Checks } from "./checks.ts";
import type { Config } from "./config.ts";
import { type FieldName, keepShared, parseFields, pickShared } from "./disclosure.ts";
import { GitHub, type GitHubUser } from "./github.ts";
import { accountPage, homePage, messagePage, publicPage, STYLE } from "./pages.ts";
import { randomToken, readCookies, safeEqual, Signer } from "./security.ts";
import { AlreadyLinkedError, type Store } from "./store.ts";
import { isIdChecked, UaePass } from "./uaepass.ts";

type Flow =
  | { kind: "github"; state: string; verifier: string }
  | { kind: "uaepass"; state: string; githubId: number; fields: FieldName[] };

const NOTES = {
  checked: "Done. Your ID check is linked to your GitHub account.",
  saved: "Saved.",
  removed: "Your ID check was removed and your record deleted.",
  signedOut: "You're signed out.",
  githubFailed: "GitHub sign-in didn't finish. Please try again.",
  uaepassFailed: "UAE PASS sign-in didn't finish, so nothing was saved. Please try again.",
  notVerified:
    "This UAE PASS account hasn't had a face or fingerprint check, so we can't use it. Verify it in the UAE PASS app, then try again.",
  alreadyLinked:
    "This UAE PASS account is already linked to another GitHub account. Each person can link one. Remove the ID check there first.",
} as const;
type Note = keyof typeof NOTES;

const SESSION_SECONDS = 60 * 60;
const FLOW_SECONDS = 10 * 60;
const FORM_LIMIT = 16 * 1024;
const WEBHOOK_LIMIT = 25 * 1024 * 1024; // GitHub's own maximum

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createApp(config: Config, store: Store): Server {
  const github = new GitHub(config);
  const uaepass = new UaePass(config);
  const checks = new Checks(config, store, github);
  const signer = new Signer(config.sessionSecret);

  const secure = config.baseUrl.startsWith("https:");
  const cookieName = (name: string) => `${secure ? "__Host-" : ""}${name}`;
  const setCookie = (res: ServerResponse, name: string, value: string, maxAge: number) =>
    res.appendHeader(
      "set-cookie",
      `${cookieName(name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`,
    );

  const csp = [
    "default-src 'none'",
    "style-src 'self'",
    // Browsers apply this to redirects after a form is sent, so the sign-in hosts must be listed.
    `form-action 'self' ${config.uaepass.origin} https://*.uaepass.ae`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

  function sendPage(res: ServerResponse, status: number, body: string): void {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": csp,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  }

  function redirect(res: ServerResponse, location: string, note?: Note): void {
    if (note) setCookie(res, "idc_note", signer.seal("note", { note }, 60), 60);
    res.writeHead(303, { location, "cache-control": "no-store", "referrer-policy": "no-referrer" }).end();
  }

  function session(req: IncomingMessage): { user: GitHubUser; csrf: string } | null {
    const sealed = readCookies(req.headers.cookie).get(cookieName("idc_session"));
    const user = signer.open<GitHubUser>("session", sealed);
    return user && sealed ? { user, csrf: signer.mac("csrf", sealed) } : null;
  }

  function takeNote(req: IncomingMessage, res: ServerResponse): string | null {
    const sealed = readCookies(req.headers.cookie).get(cookieName("idc_note"));
    if (!sealed) return null;
    setCookie(res, "idc_note", "", 0);
    const opened = signer.open<{ note: Note }>("note", sealed);
    return opened ? NOTES[opened.note] : null;
  }

  function startFlow(res: ServerResponse, flow: Flow): void {
    setCookie(res, "idc_flow", signer.seal("flow", flow, FLOW_SECONDS), FLOW_SECONDS);
  }

  /** Accepts a sign-in reply only in the browser that started it, and only once. */
  function finishFlow<K extends Flow["kind"]>(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    kind: K,
  ): { flow: Extract<Flow, { kind: K }>; code: string } | null {
    const flow = signer.open<Flow>("flow", readCookies(req.headers.cookie).get(cookieName("idc_flow")));
    setCookie(res, "idc_flow", "", 0);
    const code = url.searchParams.get("code");
    if (!flow || flow.kind !== kind || !code) return null;
    if (!safeEqual(flow.state, url.searchParams.get("state") ?? "")) return null;
    return { flow: flow as Extract<Flow, { kind: K }>, code };
  }

  async function readForm(req: IncomingMessage): Promise<{ user: GitHubUser; form: URLSearchParams }> {
    const current = session(req);
    if (!current) throw new HttpError(401, "You were signed out. Please sign in again.");
    const form = new URLSearchParams((await readBody(req, FORM_LIMIT)).toString());
    if (!safeEqual(form.get("csrf") ?? "", current.csrf)) {
      throw new HttpError(403, "This page was out of date. Go back, reload it and try again.");
    }
    return { user: current.user, form };
  }

  /** Waits a few seconds for PR checks to update. Anything slower carries on in the background. */
  async function syncBriefly(githubId: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 5000);
    });
    await Promise.race([checks.syncAllFor(githubId), limit]);
    clearTimeout(timer);
  }

  async function handleWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req, WEBHOOK_LIMIT);
    if (!github.verifyWebhook(body, req.headers["x-hub-signature-256"] as string | undefined)) {
      throw new HttpError(401, "Bad signature");
    }
    const event = req.headers["x-github-event"];
    const payload = JSON.parse(body.toString()) as WebhookPayload;
    const repo = payload.repository;
    const installationId = payload.installation?.id;

    if (repo && installationId) {
      const pr = payload.pull_request;
      if (event === "pull_request" && pr && ["opened", "reopened", "synchronize"].includes(payload.action ?? "")) {
        // Bots can't have an ID, so a check would only be noise.
        if (pr.user.type !== "Bot") {
          store.savePullHead(
            { repoId: repo.id, prNumber: pr.number, headSha: pr.head.sha, githubId: pr.user.id, login: pr.user.login },
            repo.full_name,
            installationId,
          );
          await checks.sync(repo.id, pr.head.sha);
        }
      } else if (event === "check_run" && payload.action === "rerequested" && payload.check_run) {
        await checks.sync(repo.id, payload.check_run.head_sha, true);
      }
    }
    res.writeHead(204).end();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", config.baseUrl);
    const route = `${req.method} ${url.pathname}`;

    switch (route) {
      case "GET /healthz":
        res.writeHead(200, { "content-type": "text/plain" }).end("ok");
        return;

      case "GET /style.css":
        res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" });
        res.end(STYLE);
        return;

      case "GET /": {
        const note = takeNote(req, res);
        const current = session(req);
        if (!current) return sendPage(res, 200, homePage(config, note));
        const view = {
          ...current,
          note,
          verification: store.getVerification(current.user.id),
          outOfDate: checks.countOutOfDate(current.user.id),
        };
        return sendPage(res, 200, accountPage(config, view));
      }

      case "GET /auth/github/start": {
        const flow = { kind: "github", state: randomToken(), verifier: randomToken() } as const;
        startFlow(res, flow);
        return redirect(res, github.authorizeUrl(flow.state, flow.verifier));
      }

      case "GET /auth/github/callback": {
        const reply = finishFlow(req, res, url, "github");
        if (!reply) return redirect(res, "/", "githubFailed");
        let user: GitHubUser;
        try {
          user = await github.fetchSignedInUser(reply.code, reply.flow.verifier);
        } catch (error) {
          logError(error);
          return redirect(res, "/", "githubFailed");
        }
        setCookie(res, "idc_session", signer.seal("session", user, SESSION_SECONDS), SESSION_SECONDS);
        return redirect(res, "/");
      }

      case "POST /account/save": {
        const { user, form } = await readForm(req);
        const fields = parseFields(form.getAll("show"));
        const current = store.getVerification(user.id);
        if (current && fields.every((name) => current.shared[name])) {
          store.setShared(user.id, keepShared(current.shared, fields));
          await syncBriefly(user.id);
          return redirect(res, "/", "saved");
        }
        // Showing something new needs a fresh UAE PASS sign-in, because unchosen details aren't kept.
        const state = randomToken();
        startFlow(res, { kind: "uaepass", state, githubId: user.id, fields });
        return redirect(res, uaepass.authorizeUrl(state));
      }

      case "GET /auth/uaepass/callback": {
        const reply = finishFlow(req, res, url, "uaepass");
        const current = session(req);
        if (!reply || !current || current.user.id !== reply.flow.githubId) {
          return redirect(res, "/", "uaepassFailed");
        }
        return redirect(res, uaepass.logoutUrl("/"), await link(current.user, reply.code, reply.flow.fields));
      }

      case "POST /account/remove": {
        const { user } = await readForm(req);
        store.removeVerification(user.id);
        await syncBriefly(user.id);
        return redirect(res, "/", "removed");
      }

      case "POST /account/retry": {
        const { user } = await readForm(req);
        await syncBriefly(user.id);
        return redirect(res, "/");
      }

      case "POST /signout":
        await readForm(req);
        setCookie(res, "idc_session", "", 0);
        return redirect(res, "/", "signedOut");

      case "POST /webhooks/github":
        return handleWebhook(req, res);
    }

    const publicId = /^GET \/u\/(\d{1,15})$/.exec(route)?.[1];
    if (publicId) {
      const verification = store.getVerification(Number(publicId));
      if (verification) {
        return sendPage(res, 200, publicPage(config, verification, await github.currentLogin(verification.githubId)));
      }
      return sendPage(res, 404, messagePage(config, "No ID check", "This GitHub account has no ID check."));
    }
    throw new HttpError(404, "There's nothing at this address.");
  }

  async function link(user: GitHubUser, code: string, fields: FieldName[]): Promise<Note> {
    try {
      const profile = await uaepass.fetchProfile(code);
      if (!isIdChecked(profile)) return "notVerified";
      store.saveVerification(
        {
          githubId: user.id,
          login: user.login,
          checkedAt: new Date().toISOString(),
          shared: pickShared(profile, fields),
        },
        uaepass.personHash(profile.uuid),
      );
    } catch (error) {
      if (error instanceof AlreadyLinkedError) return "alreadyLinked";
      logError(error);
      return "uaepassFailed";
    }
    await syncBriefly(user.id);
    return "checked";
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) logError(error);
      if (res.headersSent) return res.destroy();
      if (req.url?.startsWith("/webhooks/")) return res.writeHead(status).end();
      const text = error instanceof HttpError ? error.message : "Something went wrong on our side. Please try again.";
      sendPage(res, status, messagePage(config, status === 404 ? "Page not found" : "That didn't work", text));
    });
  });
}

interface WebhookPayload {
  action?: string;
  installation?: { id: number };
  repository?: { id: number; full_name: string };
  pull_request?: { number: number; head: { sha: string }; user: { id: number; login: string; type: string } };
  check_run?: { head_sha: string };
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "That request was too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Logs the message only. Responses from UAE PASS hold personal data and are never logged. */
function logError(error: unknown): void {
  console.error(error instanceof Error ? error.message : "Unknown error");
}
