import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseReferralNotifyEmails } from "./referral-notify-emails";

describe("parseReferralNotifyEmails", () => {
  it("returns empty for blank input", () => {
    assert.deepEqual(parseReferralNotifyEmails(""), []);
    assert.deepEqual(parseReferralNotifyEmails(null), []);
  });

  it("splits, trims, and dedupes case-insensitively", () => {
    assert.deepEqual(
      parseReferralNotifyEmails("  a@x.com , B@x.com , b@x.com  "),
      ["a@x.com", "B@x.com"]
    );
  });

  it("drops invalid tokens", () => {
    assert.deepEqual(parseReferralNotifyEmails("not-an-email, ok@joshua.tree.org"), [
      "ok@joshua.tree.org",
    ]);
  });
});