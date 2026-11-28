/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./component/_generated/api.js";
import schema from "./component/schema.js";

const modules = import.meta.glob("./component/**/*.ts");

function setup() {
  return convexTest(schema, modules);
}

/** Keys Convex rejects as field names, so `all` could not return them. */
const REJECTED: ReadonlyArray<[string, string, RegExp]> = [
  ["non-ASCII", "café", /key must contain only printable ASCII characters/],
  ["control character", "a\u0001b", /key must contain only printable ASCII characters/],
  ["tab", "a\tb", /key must contain only printable ASCII characters/],
  ["DEL", "a\u007fb", /key must contain only printable ASCII characters/],
  ["emoji", "flag-\u{1F680}", /key must contain only printable ASCII characters/],
  ["leading $", "$beta", /key must not start with '\$'/],
  ["1025 characters", "a".repeat(1025), /key must be at most 1024 characters/],
];

describe("define rejects keys that would break all()", () => {
  test.each(REJECTED)("%s", async (_label, key, message) => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "ok", value: true });
    const failure = t.mutation(api.mutations.define, { key, value: true });
    await expect(failure).rejects.toThrow(/INVALID_ARGUMENT/);
    await expect(failure).rejects.toThrow(message);
    expect(await t.query(api.queries.get, { key })).toBeNull();
    expect(await t.query(api.queries.all, {})).toEqual({ ok: { value: true, reason: "flag" } });
  });

  test("1024 printable characters, a leading _, spaces and symbols are accepted and all() returns them", async () => {
    const t = setup();
    const keys = [" ~".repeat(512), "x".repeat(1024), "_beta", "a b.c/d:e-f@g#h$"];
    for (const key of keys) {
      await t.mutation(api.mutations.define, { key, value: true });
    }
    expect(Object.keys(await t.query(api.queries.all, {})).sort()).toEqual([...keys].sort());
  });
});

describe("keys stored before define validated them", () => {
  test("get, evaluate, list, setOverride, clearOverride and remove still accept them; all() works after remove", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "ok", value: false });
    const stored = ["café", "$beta", "a".repeat(1025)];
    await t.run(async (ctx) => {
      for (const key of stored) {
        await ctx.db.insert("flags", { key, value: true, status: "active", createdAt: 0, updatedAt: 0 });
      }
    });
    await expect(t.query(api.queries.all, {})).rejects.toThrow(/Field name/);
    const invalid = (await t.query(api.queries.list, {}))
      .map((flag) => flag.key)
      .filter((key) => key.length > 1024 || key.startsWith("$") || !/^[\x20-\x7e]*$/.test(key));
    expect(invalid.sort()).toEqual([...stored].sort());
    for (const key of invalid) {
      expect((await t.query(api.queries.get, { key }))?.key).toBe(key);
      await t.mutation(api.mutations.setOverride, { key, subjectRef: "u", value: false });
      expect(await t.query(api.queries.evaluate, { key, context: { subjectRef: "u" } })).toEqual({
        value: false,
        reason: "override",
      });
      await t.mutation(api.mutations.clearOverride, { key, subjectRef: "u" });
      expect(await t.query(api.queries.evaluate, { key })).toEqual({ value: true, reason: "flag" });
      await t.mutation(api.mutations.remove, { key });
    }
    expect(await t.query(api.queries.all, {})).toEqual({ ok: { value: false, reason: "flag" } });
  });
});
