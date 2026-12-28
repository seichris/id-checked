import { createHmac } from "node:crypto";
import type { Config } from "./config.ts";

// Follows "Authentication > Web application" on docs.uaepass.ae.

const SCOPE = [
  "urn:uae:digitalid:profile:general",
  "urn:uae:digitalid:profile:general:profileType",
  "urn:uae:digitalid:profile:general:unifiedId",
].join(" ");
const ACR = "urn:safelayer:tws:policies:authentication:level:low";

export interface UaePassProfile {
  /** SOP1 is unverified. Only SOP3 has had a face or fingerprint check. */
  level: string;
  uuid: string;
  fullName: string | null;
  nationality: string | null;
  residency: "Citizen or resident" | "Visitor" | null;
}

export function isIdChecked(profile: UaePassProfile): boolean {
  return profile.level === "SOP3";
}

export class UaePass {
  readonly #config: Config;
  readonly redirectUri: string;

  constructor(config: Config) {
    this.#config = config;
    this.redirectUri = `${config.baseUrl}/auth/uaepass/callback`;
  }

  authorizeUrl(state: string): string {
    const url = new URL("/idshub/authorize", this.#config.uaepass.origin);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.#config.uaepass.clientId,
      redirect_uri: this.redirectUri,
      scope: SCOPE,
      state,
      acr_values: ACR,
      ui_locales: "en",
    }).toString();
    return url.href;
  }

  /** Ends the UAE PASS browser session, so the next person at a shared computer has to sign in. */
  logoutUrl(returnPath: string): string {
    const url = new URL("/idshub/logout", this.#config.uaepass.origin);
    url.searchParams.set("redirect_uri", this.#config.baseUrl + returnPath);
    return url.href;
  }

  async fetchProfile(code: string): Promise<UaePassProfile> {
    const { origin, clientId, clientSecret } = this.#config.uaepass;

    // The documented request puts the parameters in the query string. Codes last about 10 seconds.
    const tokenUrl = new URL("/idshub/token", origin);
    tokenUrl.search = new URLSearchParams({
      grant_type: "authorization_code",
      redirect_uri: this.redirectUri,
      code,
    }).toString();
    const tokenResponse = await fetch(tokenUrl, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "content-type": "multipart/form-data; charset=UTF-8",
        accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenResponse.ok) throw new Error(`UAE PASS token request failed (${tokenResponse.status})`);
    const { access_token: token } = (await tokenResponse.json()) as { access_token?: unknown };
    if (typeof token !== "string" || !token) throw new Error("UAE PASS sent no access token");

    const infoResponse = await fetch(new URL("/idshub/userinfo", origin), {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!infoResponse.ok) throw new Error(`UAE PASS profile request failed (${infoResponse.status})`);
    return readProfile(await infoResponse.json());
  }

  /** A keyed hash, so the database can spot the same person twice without holding their UAE PASS ID. */
  personHash(uuid: string): string {
    return createHmac("sha256", this.#config.personIdKey).update(uuid).digest("hex");
  }
}

/** Reads the few values this app uses. Everything else in the response is ignored. */
export function readProfile(body: unknown): UaePassProfile {
  const raw = (body ?? {}) as Record<string, unknown>;
  const text = (key: string): string | null => {
    const value = raw[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const level = text("userType");
  const uuid = text("uuid");
  if (!level || !uuid) throw new Error("UAE PASS sent a profile without a user type or ID");

  // Only citizens and residents have an Emirates ID number ("idn"). Its presence is used, never its value.
  let residency: UaePassProfile["residency"] = null;
  const profileType = String(raw.profileType ?? "");
  if (profileType === "2") residency = "Visitor";
  else if (profileType === "1" || text("idn")) residency = "Citizen or resident";

  return {
    level,
    uuid,
    // Names arrive as "AMAR,,,,KHAN,,".
    fullName: text("fullnameEN")?.split(/[,\s]+/).filter(Boolean).join(" ") || null,
    nationality: text("nationalityEN"),
    residency,
  };
}
