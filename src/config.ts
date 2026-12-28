import { readFileSync } from "node:fs";

export type UaePassEnv = "staging" | "production";

export interface Config {
  baseUrl: string;
  port: number;
  databasePath: string;
  sessionSecret: string;
  personIdKey: string;
  github: {
    webUrl: string;
    apiUrl: string;
    appId: string;
    clientId: string;
    clientSecret: string;
    webhookSecret: string;
    privateKey: string;
  };
  uaepass: {
    env: UaePassEnv;
    origin: string;
    clientId: string;
    clientSecret: string;
  };
}

// The address always follows from the environment. There is deliberately no
// setting for it: a server pointed at any other host must not be able to
// publish "ID checked".
const UAEPASS_ORIGIN: Record<UaePassEnv, string> = {
  staging: "https://stg-id.uaepass.ae",
  production: "https://id.uaepass.ae",
};

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const need = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing setting: ${name}`);
    return value;
  };
  const secret = (name: string): string => {
    const value = need(name);
    if (value.length < 32) throw new Error(`${name} must be at least 32 characters`);
    return value;
  };

  const base = new URL(need("BASE_URL"));
  const isLocal = base.hostname === "localhost" || base.hostname === "127.0.0.1";
  if (base.protocol !== "https:" && !isLocal) throw new Error("BASE_URL must use https");
  if (base.pathname !== "/") throw new Error("BASE_URL must not include a path");

  const uaepassEnv = need("UAEPASS_ENV");
  if (uaepassEnv !== "staging" && uaepassEnv !== "production") {
    throw new Error('UAEPASS_ENV must be "staging" or "production"');
  }
  const uaepassClientId = need("UAEPASS_CLIENT_ID");
  if (uaepassEnv === "production" && uaepassClientId === "sandbox_stage") {
    throw new Error("sandbox_stage is a staging login. Production needs credentials issued by UAE PASS.");
  }

  const sessionSecret = secret("SESSION_SECRET");
  const personIdKey = secret("PERSON_ID_KEY");
  if (sessionSecret === personIdKey) throw new Error("SESSION_SECRET and PERSON_ID_KEY must differ");

  return {
    baseUrl: base.origin,
    port: Number(env.PORT ?? 3000),
    databasePath: env.DATABASE_PATH?.trim() || "./data/id-checked.db",
    sessionSecret,
    personIdKey,
    github: {
      webUrl: "https://github.com",
      apiUrl: "https://api.github.com",
      appId: need("GITHUB_APP_ID"),
      clientId: need("GITHUB_CLIENT_ID"),
      clientSecret: need("GITHUB_CLIENT_SECRET"),
      webhookSecret: need("GITHUB_WEBHOOK_SECRET"),
      // Hosts that only offer env variables often store the key with "\n" in it.
      privateKey:
        env.GITHUB_PRIVATE_KEY?.replaceAll("\\n", "\n") ||
        readFileSync(need("GITHUB_PRIVATE_KEY_PATH"), "utf8"),
    },
    uaepass: {
      env: uaepassEnv,
      origin: UAEPASS_ORIGIN[uaepassEnv],
      clientId: uaepassClientId,
      clientSecret: need("UAEPASS_CLIENT_SECRET"),
    },
  };
}
