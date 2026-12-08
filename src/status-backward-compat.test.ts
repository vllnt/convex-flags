import { describe, expect, test } from "vitest";

import { flagFields } from "./component/validators.js";
import { evaluateFlag, withStatus } from "./shared.js";

/**
 * Regression guard for #5 — a required `status` field broke deploys for any
 * consumer with flag rows written before `status` existed. The expand fix makes
 * `status` optional and reads an absent status as `"active"`.
 */
describe("status backward compatibility (#5)", () => {
  test("the schema validator accepts a row without `status` (legacy data)", () => {
    expect(flagFields.status.isOptional).toBe("optional");
  });

  test("a flag with no `status` is evaluated as active, not disabled", () => {
    expect(evaluateFlag("legacy", { value: true }, {})).toEqual({
      reason: "flag",
      value: true,
    });
  });

  test("a status-less flag still runs targeting (absent status !== archived)", () => {
    expect(
      evaluateFlag(
        "legacy",
        { rules: [{ conditions: [], value: "RULE" }], value: "BASE" },
        {},
      ),
    ).toEqual({ reason: "rule", value: "RULE" });
  });

  test("an explicitly archived flag is still disabled", () => {
    expect(
      evaluateFlag("k", { status: "archived", value: "BASE" }, {}),
    ).toEqual({
      reason: "disabled",
      value: "BASE",
    });
  });

  test("withStatus materializes an absent status as active for returned docs", () => {
    const legacyRow: {
      key: string;
      status?: "active" | "archived";
      value: boolean;
    } = {
      key: "legacy",
      value: true,
    };
    expect(withStatus(legacyRow).status).toBe("active");
  });

  test("withStatus preserves an explicit status", () => {
    const archivedRow = { key: "k", status: "archived" as const, value: true };
    expect(withStatus(archivedRow).status).toBe("archived");
  });
});
