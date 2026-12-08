/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./component/_generated/api.js";
import schema from "./component/schema.js";

const modules = import.meta.glob("./component/**/*.ts");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Query args for the `beta` flag and one subject. */
function betaFor(subjectRef: string) {
  return { context: { subjectRef }, key: "beta" };
}

test("remove() deletes a flag with more overrides than one transaction can write", async () => {
  // transactionLimits: convex-test enforces Convex's read/write limits (16k writes), so
  // deleting all 18000 overrides in the remove transaction would fail.
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  for (const batch of Array.from({ length: 9 }).keys()) {
    await t.run(async (ctx) => {
      for (const index of Array.from({ length: 2000 }).keys()) {
        await ctx.db.insert("overrides", {
          createdAt: 0,
          key: "beta",
          subjectRef: `user-${batch}-${index}`,
          value: true,
        });
      }
    });
  }
  await t.mutation(api.mutations.remove, { key: "beta" });
  expect(await t.query(api.queries.get, { key: "beta" })).toBeNull();

  // Re-defined before the follow-up batches run: overrides set on the new flag are
  // kept, including one for a subject whose old override is not deleted yet.
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  await t.mutation(api.mutations.setOverride, {
    key: "beta",
    subjectRef: "user-new",
    value: true,
  });
  await t.mutation(api.mutations.setOverride, {
    key: "beta",
    subjectRef: "user-8-1999",
    value: true,
  });

  // Before cleanup finishes, the old flag's overrides (still stored) never apply.
  const stale = { context: { subjectRef: "user-5-5" }, key: "beta" };
  expect(await t.query(api.queries.evaluate, stale)).toEqual({
    reason: "flag",
    value: false,
  });
  await expect(
    t
      .query(api.queries.all, { context: stale.context })
      .then((result) => result.beta),
  ).resolves.toEqual({
    reason: "flag",
    value: false,
  });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("overrides")
        .collect()
        .then((rows) => rows.length),
    ),
  ).toBeGreaterThan(4000);

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const left = await t.run((ctx) =>
    ctx.db
      .query("overrides")
      .collect()
      .then((rows) => rows.map((o) => o.subjectRef).sort()),
  );
  expect(left).toEqual(["user-8-1999", "user-new"]);
  expect(await t.query(api.queries.evaluate, betaFor("user-0-0"))).toEqual({
    reason: "flag",
    value: false,
  });
  expect(await t.query(api.queries.evaluate, betaFor("user-8-1999"))).toEqual({
    reason: "override",
    value: true,
  });
}, 120_000);

test("an override stored before its flag exists is ignored until setOverride sets it again", async () => {
  // As after a data import that loads overrides before flags, or a hand-inserted row.
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("overrides", {
      createdAt: 0,
      key: "beta",
      subjectRef: "u",
      value: true,
    });
  });
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  const arguments_ = { context: { subjectRef: "u" }, key: "beta" };
  expect(await t.query(api.queries.evaluate, arguments_)).toEqual({
    reason: "flag",
    value: false,
  });
  await expect(
    t
      .query(api.queries.all, { context: arguments_.context })
      .then((result) => result.beta),
  ).resolves.toEqual({
    reason: "flag",
    value: false,
  });

  await t.mutation(api.mutations.setOverride, {
    key: "beta",
    subjectRef: "u",
    value: true,
  });
  expect(await t.query(api.queries.evaluate, arguments_)).toEqual({
    reason: "override",
    value: true,
  });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("overrides")
        .collect()
        .then((rows) => rows.length),
    ),
  ).toBe(1);
});

test("remove() deletes large overrides without hitting the read limit", async () => {
  // 4,000 overrides of about 5 KB hold about 20 MB, more than Convex's 16 MiB read limit
  // for one transaction, but no more rows than one remove transaction takes.
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.mutation(api.mutations.define, { key: "beta", value: "" });
  const value = "x".repeat(5000);
  for (const batch of Array.from({ length: 4 }).keys()) {
    await t.run(async (ctx) => {
      for (const index of Array.from({ length: 1000 }).keys()) {
        await ctx.db.insert("overrides", {
          createdAt: 0,
          key: "beta",
          subjectRef: `user-${batch}-${index}`,
          value,
        });
      }
    });
  }
  await t.mutation(api.mutations.remove, { key: "beta" });
  expect(await t.query(api.queries.get, { key: "beta" })).toBeNull();
  // The first transaction stopped at its byte budget; follow-ups delete the rest.
  expect(
    await t.run(async (ctx) => await ctx.db.query("overrides").first()),
  ).not.toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(
    await t.run(async (ctx) => await ctx.db.query("overrides").first()),
  ).toBeNull();
}, 120_000);
