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
const REJECTED: readonly [string, string, RegExp][] = [
  ["non-ASCII", "café", /key must contain only printable ASCII characters/],
  [
    "control character",
    "a\u0001b",
    /key must contain only printable ASCII characters/,
  ],
  ["tab", "a\tb", /key must contain only printable ASCII characters/],
  ["DEL", "a\u007Fb", /key must contain only printable ASCII characters/],
  [
    "emoji",
    "flag-\u{1F680}",
    /key must contain only printable ASCII characters/,
  ],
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
    expect(await t.query(api.queries.all, {})).toEqual({
      ok: { reason: "flag", value: true },
    });
  });

  test("1024 printable characters, a leading _, spaces and symbols are accepted and all() returns them", async () => {
    const t = setup();
    const keys = [
      " ~".repeat(512),
      "x".repeat(1024),
      "_beta",
      "a b.c/d:e-f@g#h$",
    ];
    for (const key of keys) {
      await t.mutation(api.mutations.define, { key, value: true });
    }
    expect(Object.keys(await t.query(api.queries.all, {})).sort()).toEqual(
      [...keys].sort(),
    );
  });
});

describe("keys stored before define validated them", () => {
  test("get, evaluate, list, setOverride, clearOverride and remove still accept them; all() works after remove", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "ok", value: false });
    const stored = ["café", "$beta", "a".repeat(1025)];
    await t.run(async (ctx) => {
      for (const key of stored) {
        await ctx.db.insert("flags", {
          createdAt: 0,
          key,
          status: "active",
          updatedAt: 0,
          value: true,
        });
      }
    });
    await expect(t.query(api.queries.all, {})).rejects.toThrow(/Field name/);
    const listed = await t.query(api.queries.list, {});
    const invalid = listed
      .map((flag) => flag.key)
      .filter(
        (key) =>
          key.length > 1024 ||
          key.startsWith("$") ||
          !/^[\u0020-\u007E]*$/.test(key),
      );
    expect(invalid.sort()).toEqual([...stored].sort());
    for (const key of invalid) {
      await expect(t.query(api.queries.get, { key })).resolves.toHaveProperty(
        "key",
        key,
      );
      await t.mutation(api.mutations.setOverride, {
        key,
        subjectRef: "u",
        value: false,
      });
      expect(
        await t.query(api.queries.evaluate, {
          context: { subjectRef: "u" },
          key,
        }),
      ).toEqual({
        reason: "override",
        value: false,
      });
      await t.mutation(api.mutations.clearOverride, { key, subjectRef: "u" });
      expect(await t.query(api.queries.evaluate, { key })).toEqual({
        reason: "flag",
        value: true,
      });
      await t.mutation(api.mutations.remove, { key });
    }
    expect(await t.query(api.queries.all, {})).toEqual({
      ok: { reason: "flag", value: false },
    });
  });
});

describe("a flag stored with an empty key (accepted by 0.1.0)", () => {
  test('remove("") deletes it and its overrides; other flags are untouched', async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "ok", value: false });
    await t.mutation(api.mutations.setOverride, {
      key: "ok",
      subjectRef: "u",
      value: true,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("flags", {
        createdAt: 0,
        key: "",
        status: "active",
        updatedAt: 0,
        value: true,
      });
      await ctx.db.insert("overrides", {
        createdAt: 0,
        key: "",
        subjectRef: "u",
        value: false,
      });
    });
    await t.mutation(api.mutations.remove, { key: "" });
    expect(await t.query(api.queries.get, { key: "" })).toBeNull();
    const rows = await t.run(async (ctx) => {
      const flags = await ctx.db.query("flags").collect();
      const overrides = await ctx.db.query("overrides").collect();
      return {
        flags: flags.map((flag) => flag.key),
        overrides: overrides.map((o) => [o.key, o.subjectRef]),
      };
    });
    expect(rows).toEqual({ flags: ["ok"], overrides: [["ok", "u"]] });
  });

  test('remove("") with no such row throws FLAG_NOT_FOUND; other mutations still reject ""', async () => {
    const t = setup();
    await expect(t.mutation(api.mutations.remove, { key: "" })).rejects.toThrow(
      "FLAG_NOT_FOUND",
    );
    await t.run((ctx) =>
      ctx.db.insert("flags", {
        createdAt: 0,
        key: "",
        status: "active",
        updatedAt: 0,
        value: true,
      }),
    );
    for (const fn of [
      api.mutations.enable,
      api.mutations.disable,
      api.mutations.archive,
      api.mutations.restore,
    ]) {
      await expect(t.mutation(fn, { key: "" })).rejects.toThrow(
        /key must be non-empty/,
      );
    }
    await expect(
      t.mutation(api.mutations.update, { key: "", value: false }),
    ).rejects.toThrow(/key must be non-empty/);
  });
});

describe("keys named like Object.prototype members", () => {
  test("all() and overrides treat toString, constructor and valueOf as plain keys", async () => {
    const t = setup();
    const keys = ["ok", "toString", "constructor", "valueOf", "hasOwnProperty"];
    for (const key of keys) {
      await t.mutation(api.mutations.define, { key, value: true });
    }
    await t.mutation(api.mutations.setOverride, {
      key: "ok",
      subjectRef: "u",
      value: false,
    });
    const flag = { reason: "flag", value: true };
    expect(
      await t.query(api.queries.all, { context: { subjectRef: "u" } }),
    ).toEqual({
      constructor: flag,
      hasOwnProperty: flag,
      ok: { reason: "override", value: false },
      toString: flag,
      valueOf: flag,
    });
    await t.mutation(api.mutations.setOverride, {
      key: "toString",
      subjectRef: "u",
      value: false,
    });
    await expect(
      t
        .query(api.queries.all, { context: { subjectRef: "u" } })
        .then((result) => result.toString),
    ).resolves.toEqual({
      reason: "override",
      value: false,
    });
  });

  test("a __proto__ flag still evaluates; all() leaves it out because Convex cannot send that field", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "ok", value: true });
    await t.mutation(api.mutations.define, { key: "__proto__", value: true });
    expect(await t.query(api.queries.evaluate, { key: "__proto__" })).toEqual({
      reason: "flag",
      value: true,
    });
    const all = await t.query(api.queries.all, {});
    expect(Object.keys(all)).toEqual(["ok"]);
    expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
  });
});
