import assert from "node:assert/strict";
import { it } from "node:test";
import { loadConfig } from "../src/config.ts";

const good = {
  BASE_URL: "https://id.example.com",
  SESSION_SECRET: "s".repeat(64),
  PERSON_ID_KEY: "p".repeat(64),
  GITHUB_APP_ID: "1",
  GITHUB_CLIENT_ID: "c",
  GITHUB_CLIENT_SECRET: "s",
  GITHUB_WEBHOOK_SECRET: "w",
  GITHUB_PRIVATE_KEY: "line1\\nline2",
  UAEPASS_ENV: "staging",
  UAEPASS_CLIENT_ID: "sandbox_stage",
  UAEPASS_CLIENT_SECRET: "sandbox_stage",
};

it("ties the UAE PASS address to the environment", () => {
  assert.equal(loadConfig(good).uaepass.origin, "https://stg-id.uaepass.ae");
  const live = loadConfig({ ...good, UAEPASS_ENV: "production", UAEPASS_CLIENT_ID: "real" });
  assert.equal(live.uaepass.origin, "https://id.uaepass.ae");
  assert.equal(live.github.privateKey, "line1\nline2");
});

it("refuses unsafe settings", () => {
  const refused: [object, RegExp][] = [
    [{ UAEPASS_ENV: "production" }, /staging login/],
    [{ UAEPASS_ENV: "prod" }, /must be/],
    [{ BASE_URL: "http://id.example.com" }, /https/],
    [{ SESSION_SECRET: "short" }, /32/],
    [{ SESSION_SECRET: "p".repeat(64) }, /differ/],
    [{ PERSON_ID_KEY: "" }, /Missing/],
  ];
  for (const [change, message] of refused) assert.throws(() => loadConfig({ ...good, ...change }), message);
});
