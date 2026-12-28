import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Signs small values kept in cookies. The purpose stops one kind of cookie being used as another. */
export class Signer {
  readonly #secret: string;

  constructor(secret: string) {
    this.#secret = secret;
  }

  mac(purpose: string, value: string): string {
    return createHmac("sha256", this.#secret).update(`${purpose}\n${value}`).digest("base64url");
  }

  seal(purpose: string, data: object, maxAgeSeconds: number): string {
    const body = Buffer.from(JSON.stringify({ data, exp: Date.now() + maxAgeSeconds * 1000 })).toString("base64url");
    return `${body}.${this.mac(purpose, body)}`;
  }

  open<T>(purpose: string, sealed: string | undefined): T | null {
    const [body, mac, ...rest] = (sealed ?? "").split(".");
    if (!body || !mac || rest.length || !safeEqual(mac, this.mac(purpose, body))) return null;
    const { data, exp } = JSON.parse(Buffer.from(body, "base64url").toString()) as { data: T; exp: number };
    return exp > Date.now() ? data : null;
  }
}

export function readCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) cookies.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return cookies;
}
