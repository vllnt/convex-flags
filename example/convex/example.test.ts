/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";

import type { ConditionOp } from "../../src/shared.js";
import { register } from "../../src/test.js";

import { api } from "./_generated/api.js";
import schema from "./schema.js";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

// ---------------------------------------------------------------------------
// Boolean kill-switch core (back-compat with 0.1.0)
// ---------------------------------------------------------------------------

describe("boolean core", () => {
  test("define inserts a flag; evaluate + isEnabled serve its value", async () => {
    const t = setup();
    const id = await t.mutation(api.mutations.define, {
      description: "rebuilt checkout flow",
      key: "new-checkout",
      value: true,
    });
    expect(typeof id).toBe("string");
    expect(
      await t.query(api.queries.evaluate, { key: "new-checkout" }),
    ).toEqual({
      reason: "flag",
      value: true,
    });
    expect(await t.query(api.queries.isEnabled, { key: "new-checkout" })).toBe(
      true,
    );
  });

  test("define is an upsert: same key keeps the id and updates the value", async () => {
    const t = setup();
    const id1 = await t.mutation(api.mutations.define, {
      key: "f",
      value: false,
    });
    const id2 = await t.mutation(api.mutations.define, {
      key: "f",
      value: true,
    });
    expect(id2).toBe(id1);
    const document = await t.query(api.queries.get, { key: "f" });
    expect(document?.value).toBe(true);
    expect(document?.status).toBe("active");
  });

  test("define fully replaces: a redefinition clears the fields it omits", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      description: "first",
      key: "f",
      rollout: { splits: [{ value: "a", weight: 1 }] },
      rules: [{ conditions: [], value: "b" }],
      value: "a",
      variants: [{ label: "A", value: "a" }],
    });
    await t.mutation(api.mutations.define, { key: "f", value: "c" });
    const document = await t.query(api.queries.get, { key: "f" });
    expect(document).toMatchObject({ key: "f", value: "c" });
    expect(document).not.toHaveProperty("description");
    expect(document).not.toHaveProperty("rollout");
    expect(document).not.toHaveProperty("rules");
    expect(document).not.toHaveProperty("variants");
  });

  test("unknown key → unknown/false; get is null", async () => {
    const t = setup();
    expect(await t.query(api.queries.evaluate, { key: "missing" })).toEqual({
      reason: "unknown",
      value: false,
    });
    expect(await t.query(api.queries.isEnabled, { key: "missing" })).toBe(
      false,
    );
    expect(await t.query(api.queries.get, { key: "missing" })).toBeNull();
  });

  test("unknown key with a caller default → reason default", async () => {
    const t = setup();
    expect(
      await t.query(api.queries.evaluate, {
        default: "fallback",
        key: "missing",
      }),
    ).toEqual({ reason: "default", value: "fallback" });
  });

  test("enable / disable toggle a flag", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "k", value: false });
    await t.mutation(api.mutations.enable, { key: "k" });
    expect(await t.query(api.queries.isEnabled, { key: "k" })).toBe(true);
    await t.mutation(api.mutations.disable, { key: "k" });
    expect(await t.query(api.queries.isEnabled, { key: "k" })).toBe(false);
  });

  test("isEnabled passes its context to the targeting rules", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "pro-only",
      rules: [
        {
          conditions: [{ attribute: "plan", op: "eq", values: ["pro"] }],
          value: true,
        },
      ],
      value: false,
    });
    const pro = { attributes: { plan: "pro" } };
    expect(
      await t.query(api.queries.isEnabled, { context: pro, key: "pro-only" }),
    ).toBe(true);
    expect(await t.query(api.queries.isEnabled, { key: "pro-only" })).toBe(
      false,
    );
  });

  test("list and all reflect every defined flag", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "a", value: true });
    await t.mutation(api.mutations.define, { key: "b", value: false });
    expect(await t.query(api.queries.list, {})).toHaveLength(2);
    expect(await t.query(api.queries.all, {})).toEqual({
      a: { reason: "flag", value: true },
      b: { reason: "flag", value: false },
    });
  });

  test("remove deletes a flag", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "z", value: true });
    await t.mutation(api.mutations.remove, { key: "z" });
    expect(await t.query(api.queries.get, { key: "z" })).toBeNull();
  });

  test("enable / disable / remove / archive / restore on an unknown key throw FLAG_NOT_FOUND", async () => {
    const t = setup();
    for (const fn of [
      api.mutations.enable,
      api.mutations.disable,
      api.mutations.remove,
      api.mutations.archive,
      api.mutations.restore,
    ]) {
      await expect(t.mutation(fn, { key: "nope" })).rejects.toThrow(
        "FLAG_NOT_FOUND",
      );
    }
    await expect(
      t.mutation(api.mutations.setOverride, {
        key: "nope",
        subjectRef: "u",
        value: true,
      }),
    ).rejects.toThrow("FLAG_NOT_FOUND");
  });
});

// ---------------------------------------------------------------------------
// Variants (multivariate)
// ---------------------------------------------------------------------------

describe("variants", () => {
  test("a string-valued flag evaluates to its variant value", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "theme",
      value: "control",
      variants: [{ label: "Control", value: "control" }, { value: "blue" }],
    });
    expect(await t.query(api.queries.evaluate, { key: "theme" })).toEqual({
      reason: "flag",
      value: "control",
    });
    expect(await t.query(api.queries.variantOf, { key: "theme" })).toBe(
      "control",
    );
    // isEnabled on a non-boolean flag is false (value !== true).
    expect(await t.query(api.queries.isEnabled, { key: "theme" })).toBe(false);
    const document = await t.query(api.queries.get, { key: "theme" });
    expect(document?.variants).toHaveLength(2);
  });

  test("a number-valued flag round-trips", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "limit", value: 10 });
    expect(await t.query(api.queries.variantOf, { key: "limit" })).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Targeting rules — every operator, match + no-match + type guards
// ---------------------------------------------------------------------------

type AttributeValue = boolean | number | string;

const OPERATOR_CASES: readonly {
  actual: AttributeValue;
  match: boolean;
  op: ConditionOp;
  operand: AttributeValue[];
}[] = [
  { actual: "a", match: true, op: "eq", operand: ["a"] },
  { actual: "b", match: false, op: "eq", operand: ["a"] },
  { actual: "b", match: true, op: "neq", operand: ["a"] },
  { actual: "a", match: false, op: "neq", operand: ["a"] },
  { actual: "a", match: true, op: "in", operand: ["a", "b"] },
  { actual: "c", match: false, op: "in", operand: ["a", "b"] },
  { actual: "c", match: true, op: "nin", operand: ["a", "b"] },
  { actual: "a", match: false, op: "nin", operand: ["a", "b"] },
  { actual: "hello", match: true, op: "contains", operand: ["ell"] },
  { actual: "hello", match: false, op: "contains", operand: ["xyz"] },
  { actual: 5, match: false, op: "contains", operand: ["ell"] }, // actual not string
  { actual: "hello", match: false, op: "contains", operand: [5] }, // operand not string
  { actual: 10, match: true, op: "gt", operand: [5] },
  { actual: 3, match: false, op: "gt", operand: [5] },
  { actual: "x", match: false, op: "gt", operand: [5] }, // actual not number
  { actual: 10, match: false, op: "gt", operand: ["y"] }, // operand not number
  { actual: 5, match: true, op: "gte", operand: [5] },
  { actual: 4, match: false, op: "gte", operand: [5] },
  { actual: "x", match: false, op: "gte", operand: [5] },
  { actual: 5, match: false, op: "gte", operand: ["y"] },
  { actual: 3, match: true, op: "lt", operand: [5] },
  { actual: 7, match: false, op: "lt", operand: [5] },
  { actual: "x", match: false, op: "lt", operand: [5] },
  { actual: 3, match: false, op: "lt", operand: ["y"] },
  { actual: 5, match: true, op: "lte", operand: [5] },
  { actual: 7, match: false, op: "lte", operand: [5] },
  { actual: "x", match: false, op: "lte", operand: [5] },
  { actual: 5, match: false, op: "lte", operand: ["y"] },
];

describe("targeting operators", () => {
  test.each(OPERATOR_CASES)(
    "$op actual=$actual operand=$operand → match=$match",
    async ({ actual, match, op, operand }) => {
      const t = setup();
      await t.mutation(api.mutations.define, {
        key: "t",
        rules: [
          {
            conditions: [{ attribute: "x", op, values: operand }],
            value: "HIT",
          },
        ],
        value: "BASE",
      });
      const result = await t.query(api.queries.evaluate, {
        context: { attributes: { x: actual } },
        key: "t",
      });
      expect(result).toEqual(
        match
          ? { reason: "rule", value: "HIT" }
          : { reason: "flag", value: "BASE" },
      );
    },
  );

  test("a missing attribute never matches", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "t",
      rules: [
        {
          conditions: [{ attribute: "plan", op: "eq", values: ["pro"] }],
          value: "HIT",
        },
      ],
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, { context: {}, key: "t" }),
    ).toEqual({
      reason: "flag",
      value: "BASE",
    });
  });

  test("an attribute named like an Object member is missing unless the context sets it", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "t",
      rules: [
        {
          conditions: [{ attribute: "constructor", op: "neq", values: ["x"] }],
          value: "HIT",
        },
      ],
      value: "BASE",
    });
    await t.mutation(api.mutations.define, {
      key: "r",
      rollout: {
        by: "toString",
        splits: [
          { value: "A", weight: 1 },
          { value: "B", weight: 1 },
        ],
      },
      value: "BASE",
    });
    const context = { attributes: { plan: "pro" } };
    for (const key of ["t", "r"]) {
      expect(await t.query(api.queries.evaluate, { context, key })).toEqual({
        reason: "flag",
        value: "BASE",
      });
    }
    const own = { attributes: { constructor: "y", toString: "z" } };
    expect(
      await t.query(api.queries.evaluate, { context: own, key: "t" }),
    ).toEqual({
      reason: "rule",
      value: "HIT",
    });
    await expect(
      t
        .query(api.queries.evaluate, { context: own, key: "r" })
        .then((result) => result.reason),
    ).resolves.toBe("rollout");
  });

  test("an empty-condition rule is a catch-all", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "t",
      rules: [{ conditions: [], value: "ALWAYS" }],
      value: "BASE",
    });
    expect(await t.query(api.queries.evaluate, { key: "t" })).toEqual({
      reason: "rule",
      value: "ALWAYS",
    });
  });

  test("first matching rule wins; all conditions in a rule AND together", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "t",
      rules: [
        {
          conditions: [
            { attribute: "plan", op: "eq", values: ["pro"] },
            { attribute: "region", op: "in", values: ["us", "ca"] },
          ],
          value: "FIRST",
        },
        {
          conditions: [{ attribute: "plan", op: "eq", values: ["pro"] }],
          value: "SECOND",
        },
      ],
      value: "BASE",
    });
    // Both conditions of rule 1 hold → FIRST.
    expect(
      await t.query(api.queries.evaluate, {
        context: { attributes: { plan: "pro", region: "us" } },
        key: "t",
      }),
    ).toEqual({ reason: "rule", value: "FIRST" });
    // Rule 1's region fails → rule 2 matches → SECOND.
    expect(
      await t.query(api.queries.evaluate, {
        context: { attributes: { plan: "pro", region: "eu" } },
        key: "t",
      }),
    ).toEqual({ reason: "rule", value: "SECOND" });
  });
});

// ---------------------------------------------------------------------------
// Rollouts — bucketing, by-attribute, fallthrough, degenerate cases
// ---------------------------------------------------------------------------

describe("rollouts", () => {
  test("fallthrough rollout buckets by subjectRef, stably and distributed", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "exp",
      rollout: {
        splits: [
          { value: "A", weight: 50 },
          { value: "B", weight: 50 },
        ],
      },
      value: "BASE",
    });
    const seen = new Set<unknown>();
    let lastForU3: unknown;
    for (const index of Array.from({ length: 30 }).keys()) {
      const r = await t.query(api.queries.evaluate, {
        context: { subjectRef: `u${index}` },
        key: "exp",
      });
      expect(r.reason).toBe("rollout");
      expect(["A", "B"]).toContain(r.value);
      seen.add(r.value);
      if (index === 3) lastForU3 = r.value;
    }
    // Both variants appear (covers both split branches).
    expect(seen).toEqual(new Set(["A", "B"]));
    // Stable: same subject → same value on re-evaluation.
    const again = await t.query(api.queries.evaluate, {
      context: { subjectRef: "u3" },
      key: "exp",
    });
    expect(again.value).toBe(lastForU3);
  });

  test("fractional weights 0.5 / 0.5 serve both values", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "frac",
      rollout: {
        splits: [
          { value: "A", weight: 0.5 },
          { value: "B", weight: 0.5 },
        ],
      },
      value: "BASE",
    });
    const seen = new Set<unknown>();
    for (const index of Array.from({ length: 30 }).keys()) {
      const r = await t.query(api.queries.evaluate, {
        context: { subjectRef: `u${index}` },
        key: "frac",
      });
      expect(r.reason).toBe("rollout");
      seen.add(r.value);
    }
    expect(seen).toEqual(new Set(["A", "B"]));
  });

  test("rollout with no bucketing subject falls through to the flag value", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "exp",
      rollout: { splits: [{ value: "A", weight: 100 }] },
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, { context: {}, key: "exp" }),
    ).toEqual({
      reason: "flag",
      value: "BASE",
    });
  });

  test("rollout buckets by a named attribute", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "exp",
      rollout: { by: "region", splits: [{ value: "A", weight: 100 }] },
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { attributes: { region: "us" } },
        key: "exp",
      }),
    ).toEqual({ reason: "rollout", value: "A" });
  });

  test("a rollout with no positive-weight split falls through", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "exp",
      rollout: { splits: [{ value: "A", weight: 0 }] },
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "exp",
      }),
    ).toEqual({ reason: "flag", value: "BASE" });
  });

  test("a rule outcome can be a rollout; an unbucketable rule rollout falls through", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "exp",
      rules: [
        {
          conditions: [{ attribute: "beta", op: "eq", values: [true] }],
          rollout: { splits: [{ value: "A", weight: 100 }] },
        },
      ],
      value: "BASE",
    });
    // Rule matches + subject present → rollout assigns A.
    expect(
      await t.query(api.queries.evaluate, {
        context: { attributes: { beta: true }, subjectRef: "u1" },
        key: "exp",
      }),
    ).toEqual({ reason: "rollout", value: "A" });
    // Rule matches but no subject to bucket → falls through to flag value.
    expect(
      await t.query(api.queries.evaluate, {
        context: { attributes: { beta: true } },
        key: "exp",
      }),
    ).toEqual({ reason: "flag", value: "BASE" });
  });
});

// ---------------------------------------------------------------------------
// Lifecycle — archive / restore
// ---------------------------------------------------------------------------

describe("lifecycle", () => {
  test("archive skips targeting and serves the base value as disabled; restore re-activates", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rules: [{ conditions: [], value: "RULE" }],
      value: "BASE",
    });
    await expect(
      t.query(api.queries.evaluate, { key: "k" }),
    ).resolves.toHaveProperty("reason", "rule");
    await t.mutation(api.mutations.archive, { key: "k" });
    expect(await t.query(api.queries.evaluate, { key: "k" })).toEqual({
      reason: "disabled",
      value: "BASE",
    });
    await expect(
      t.query(api.queries.get, { key: "k" }),
    ).resolves.toHaveProperty("status", "archived");
    await t.mutation(api.mutations.restore, { key: "k" });
    await expect(
      t.query(api.queries.evaluate, { key: "k" }),
    ).resolves.toHaveProperty("reason", "rule");
  });
});

// ---------------------------------------------------------------------------
// Documented evaluation order and lifecycle edge cases
// ---------------------------------------------------------------------------

describe("evaluation order", () => {
  test("an override beats rules and archiving, in evaluate and all", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rules: [{ conditions: [], value: "RULE" }],
      value: "BASE",
    });
    await t.mutation(api.mutations.setOverride, {
      key: "k",
      subjectRef: "u1",
      value: "OVR",
    });
    const u1 = { context: { subjectRef: "u1" } };
    expect(await t.query(api.queries.evaluate, { key: "k", ...u1 })).toEqual({
      reason: "override",
      value: "OVR",
    });
    await t.mutation(api.mutations.archive, { key: "k" });
    expect(await t.query(api.queries.evaluate, { key: "k", ...u1 })).toEqual({
      reason: "override",
      value: "OVR",
    });
    expect(await t.query(api.queries.all, u1)).toEqual({
      k: { reason: "override", value: "OVR" },
    });
  });

  test("archived flags stay in list and all; define keeps the archived status", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "a", value: true });
    await t.mutation(api.mutations.define, { key: "b", value: "x" });
    await t.mutation(api.mutations.archive, { key: "b" });
    await t.mutation(api.mutations.define, { key: "b", value: "y" });
    await expect(
      t
        .query(api.queries.list, {})
        .then((result) =>
          result.map((f: { key: string; status: string }) => [f.key, f.status]),
        ),
    ).resolves.toEqual([
      ["a", "active"],
      ["b", "archived"],
    ]);
    expect(await t.query(api.queries.all, {})).toEqual({
      a: { reason: "flag", value: true },
      b: { reason: "disabled", value: "y" },
    });
  });

  test("a rule's value wins over its rollout", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rules: [
        {
          conditions: [],
          rollout: { splits: [{ value: "ROLL", weight: 1 }] },
          value: "RULE",
        },
      ],
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "k",
      }),
    ).toEqual({ reason: "rule", value: "RULE" });
  });

  test("a matched rule that cannot bucket stops: later rules and the flag rollout are not tried", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rollout: { splits: [{ value: "FLAG_ROLL", weight: 1 }] },
      rules: [
        {
          conditions: [],
          rollout: { by: "team", splits: [{ value: "A", weight: 1 }] },
        },
        { conditions: [], value: "LATER" },
      ],
      value: "BASE",
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "k",
      }),
    ).toEqual({ reason: "flag", value: "BASE" });
    await t.mutation(api.mutations.define, {
      key: "k",
      rules: [{ conditions: [] }, { conditions: [], value: "LATER" }],
      value: "BASE",
    });
    expect(await t.query(api.queries.evaluate, { key: "k" })).toEqual({
      reason: "flag",
      value: "BASE",
    });
  });

  test("clearOverride on an unknown flag does nothing", async () => {
    const t = setup();
    await t.mutation(api.mutations.clearOverride, {
      key: "never-defined",
      subjectRef: "u1",
    });
    expect(await t.query(api.queries.list, {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Partial update (define replaces, update patches)
// ---------------------------------------------------------------------------

describe("update", () => {
  test("updating ONLY rollout leaves rules intact", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rules: [
        {
          conditions: [{ attribute: "plan", op: "eq", values: ["pro"] }],
          value: "b",
        },
      ],
      value: "a",
    });
    await t.mutation(api.mutations.update, {
      key: "k",
      rollout: { splits: [{ value: "a", weight: 1 }] },
    });
    const document = await t.query(api.queries.get, { key: "k" });
    expect(document?.rules).toHaveLength(1);
    expect(document?.rollout).toEqual({ splits: [{ value: "a", weight: 1 }] });
  });

  test("updating ONLY value leaves rollout intact", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "k",
      rollout: { splits: [{ value: "a", weight: 1 }] },
      value: "a",
    });
    await t.mutation(api.mutations.update, { key: "k", value: "c" });
    const document = await t.query(api.queries.get, { key: "k" });
    expect(document?.value).toBe("c");
    expect(document?.rollout).toEqual({ splits: [{ value: "a", weight: 1 }] });
  });

  test("updating description leaves the value untouched", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "k", value: true });
    await t.mutation(api.mutations.update, {
      description: "now documented",
      key: "k",
    });
    const document = await t.query(api.queries.get, { key: "k" });
    expect(document?.description).toBe("now documented");
    expect(document?.value).toBe(true);
  });

  test("a multi-field update patches every supplied field at once", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "k", value: "a" });
    await t.mutation(api.mutations.update, {
      description: "multi",
      key: "k",
      rollout: { splits: [{ value: "a", weight: 1 }] },
      rules: [
        {
          conditions: [{ attribute: "plan", op: "eq", values: ["pro"] }],
          value: "b",
        },
      ],
      value: "b",
      variants: [{ value: "a" }, { value: "b" }],
    });
    const document = await t.query(api.queries.get, { key: "k" });
    expect(document?.value).toBe("b");
    expect(document?.description).toBe("multi");
    expect(document?.variants).toHaveLength(2);
    expect(document?.rules).toHaveLength(1);
    expect(document?.rollout).toEqual({ splits: [{ value: "a", weight: 1 }] });
  });

  test("update on an unknown key throws FLAG_NOT_FOUND", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.update, { key: "missing", value: true }),
    ).rejects.toThrow("FLAG_NOT_FOUND");
  });
});

// ---------------------------------------------------------------------------
// Per-subject overrides
// ---------------------------------------------------------------------------

describe("overrides", () => {
  test("setOverride forces a value for one subject; clearOverride removes it", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "k", value: false });
    await t.mutation(api.mutations.setOverride, {
      key: "k",
      subjectRef: "u1",
      value: true,
    });
    // Overridden subject.
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "k",
      }),
    ).toEqual({ reason: "override", value: true });
    // A different subject is unaffected.
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u2" },
        key: "k",
      }),
    ).toEqual({ reason: "flag", value: false });
    // Update the override in place.
    await t.mutation(api.mutations.setOverride, {
      key: "k",
      subjectRef: "u1",
      value: false,
    });
    await expect(
      t
        .query(api.queries.evaluate, {
          context: { subjectRef: "u1" },
          key: "k",
        })
        .then((result) => result.value),
    ).resolves.toBe(false);
    // Clear it → back to the flag value.
    await t.mutation(api.mutations.clearOverride, {
      key: "k",
      subjectRef: "u1",
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "k",
      }),
    ).toEqual({ reason: "flag", value: false });
    // Clearing a nonexistent override is a no-op.
    await t.mutation(api.mutations.clearOverride, {
      key: "k",
      subjectRef: "ghost",
    });
  });

  test("all() applies overrides for the context subject", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "a", value: false });
    await t.mutation(api.mutations.define, { key: "b", value: false });
    await t.mutation(api.mutations.setOverride, {
      key: "a",
      subjectRef: "u1",
      value: true,
    });
    // With subject → a is overridden, b is not.
    expect(
      await t.query(api.queries.all, { context: { subjectRef: "u1" } }),
    ).toEqual({
      a: { reason: "override", value: true },
      b: { reason: "flag", value: false },
    });
    // Without subject → no overrides applied.
    expect(await t.query(api.queries.all, {})).toEqual({
      a: { reason: "flag", value: false },
      b: { reason: "flag", value: false },
    });
  });

  test("remove deletes a flag's overrides too", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "k", value: false });
    await t.mutation(api.mutations.setOverride, {
      key: "k",
      subjectRef: "u1",
      value: true,
    });
    await t.mutation(api.mutations.remove, { key: "k" });
    // Re-create the same key; the old override must be gone.
    await t.mutation(api.mutations.define, { key: "k", value: false });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u1" },
        key: "k",
      }),
    ).toEqual({ reason: "flag", value: false });
  });
});

// ---------------------------------------------------------------------------
// Argument validation
// ---------------------------------------------------------------------------

describe("argument validation", () => {
  test("management mutations reject an empty key (remove only reports it missing)", async () => {
    const t = setup();
    for (const fn of [
      api.mutations.enable,
      api.mutations.disable,
      api.mutations.archive,
      api.mutations.restore,
    ]) {
      await expect(t.mutation(fn, { key: "" })).rejects.toThrow(
        /INVALID_ARGUMENT/,
      );
    }
    await expect(t.mutation(api.mutations.remove, { key: "" })).rejects.toThrow(
      "FLAG_NOT_FOUND",
    );
    await expect(
      t.mutation(api.mutations.define, { key: "", value: true }),
    ).rejects.toThrow(/INVALID_ARGUMENT/);
    await expect(
      t.mutation(api.mutations.update, { key: "", value: true }),
    ).rejects.toThrow(/INVALID_ARGUMENT/);
    expect(await t.query(api.queries.list, {})).toEqual([]);
  });

  test("setOverride and clearOverride reject an empty key or subjectRef", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "f", value: false });
    for (const args of [
      { key: "", subjectRef: "u" },
      { key: "f", subjectRef: "" },
    ]) {
      await expect(
        t.mutation(api.mutations.setOverride, { ...args, value: true }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      await expect(
        t.mutation(api.mutations.clearOverride, args),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
    }
    await expect(
      t
        .query(api.queries.evaluate, {
          context: { subjectRef: "" },
          key: "f",
        })
        .then((result) => result.reason),
    ).resolves.toBe("flag");
  });

  test.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "define and update reject rollout weight %s (flag-level and rule-level)",
    async (weight) => {
      const t = setup();
      const bad = {
        splits: [
          { value: "a", weight },
          { value: "b", weight: 1 },
        ],
      };
      await expect(
        t.mutation(api.mutations.define, {
          key: "f",
          rollout: bad,
          value: "a",
        }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      await expect(
        t.mutation(api.mutations.define, {
          key: "f",
          rules: [{ conditions: [], rollout: bad }],
          value: "a",
        }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      await t.mutation(api.mutations.define, { key: "ok", value: "a" });
      await expect(
        t.mutation(api.mutations.update, { key: "ok", rollout: bad }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      await expect(
        t.mutation(api.mutations.update, {
          key: "ok",
          rules: [{ conditions: [], rollout: bad }],
        }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
      expect((await t.query(api.queries.get, { key: "f" })) ?? null).toBeNull();
    },
  );

  test("define through the client rejects keys all() cannot return", async () => {
    const t = setup();
    for (const key of ["café", "a\u0001b", "$beta", "a".repeat(1025)]) {
      await expect(
        t.mutation(api.mutations.define, { key, value: true }),
      ).rejects.toThrow(/INVALID_ARGUMENT/);
    }
    await t.mutation(api.mutations.define, { key: "_beta", value: true });
    expect(await t.query(api.queries.all, {})).toEqual({
      _beta: { reason: "flag", value: true },
    });
  });

  test("zero weights are still accepted", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "z",
      rollout: { splits: [{ value: "b", weight: 0 }] },
      value: "a",
    });
    await expect(
      t
        .query(api.queries.evaluate, {
          context: { subjectRef: "u" },
          key: "z",
        })
        .then((result) => result.value),
    ).resolves.toBe("a");
  });
});
