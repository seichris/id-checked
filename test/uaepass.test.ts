import assert from "node:assert/strict";
import { it } from "node:test";
import { readProfile } from "../src/uaepass.ts";

it("reads UAE status only from what UAE PASS documents, and leaves it out when unsure", () => {
  const status = (extra: object) => readProfile({ userType: "SOP3", uuid: "u", ...extra }).residency;
  assert.equal(status({ profileType: "1" }), "Citizen or resident");
  assert.equal(status({ idn: "784000000000001" }), "Citizen or resident");
  assert.equal(status({ profileType: "2" }), "Visitor");
  // Nationality says nothing about status, not even "ARE".
  assert.equal(status({ nationalityEN: "ARE" }), null);
});
