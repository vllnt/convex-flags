/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./component/_generated/api.js";
import type * as serverModule from "./component/_generated/server.js";
import schema from "./component/schema.js";

const modules = import.meta.glob("./component/**/*.ts");

const writes = vi.hoisted((): string[] => []);

vi.mock("./component/_generated/server.js", async (importOriginal) => {
  const original = await importOriginal<typeof serverModule>();
  const WRITE_METHODS = new Set(["insert", "patch", "replace", "delete"]);
  function countingDb<T extends object>(db: T): T {
    return new Proxy(db, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== "function") {
          return value;
        }
        return (...callArguments: unknown[]) => {
          if (typeof property === "string" && WRITE_METHODS.has(property)) {
            writes.push(`${property}:${String(callArguments[0])}`);
          }
          const result: unknown = Reflect.apply(value, target, callArguments);
          return result;
        };
      },
    });
  }
  const mutation: typeof original.mutation = (definition) => {
    if (typeof definition === "function") {
      return original.mutation((ctx, ...arguments_) =>
        definition({ ...ctx, db: countingDb(ctx.db) }, ...arguments_),
      );
    }
    return original.mutation({
      ...definition,
      handler: (ctx, ...arguments_) =>
        definition.handler({ ...ctx, db: countingDb(ctx.db) }, ...arguments_),
    });
  };
  return { ...original, mutation };
});

function writesDuring<T>(run: () => Promise<T>): Promise<string[]> {
  writes.length = 0;
  return run().then(() => [...writes]);
}

function setup() {
  return convexTest(schema, modules);
}

const RULE = {
  conditions: [
    { attribute: "plan", op: "in" as const, values: ["pro", "team"] },
  ],
  rollout: { by: "org", splits: [{ value: true, weight: 1 }] },
};
const RULES = [RULE];

async function updatedAt(
  t: ReturnType<typeof setup>,
  key: string,
): Promise<number | undefined> {
  const flag = await t.query(api.queries.get, { key });
  return flag?.updatedAt;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("flags component — no-op writes are skipped", () => {
  test("re-defining an unchanged flag does not touch it", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      description: "d",
      key: "f",
      rules: RULES,
      value: false,
    });
    vi.setSystemTime(1000);
    await t.mutation(api.mutations.define, {
      description: "d",
      key: "f",
      rules: [
        {
          conditions: [
            { attribute: "plan", op: "in", values: ["pro", "team"] },
          ],
          rollout: { by: "org", splits: [{ value: true, weight: 1 }] },
        },
      ],
      value: false,
    });
    expect(await updatedAt(t, "f")).toBe(0);
  });

  test("re-defining with a change patches it and clears omitted optional fields", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      description: "d",
      key: "f",
      rules: RULES,
      value: false,
    });
    vi.setSystemTime(1000);
    await t.mutation(api.mutations.define, {
      key: "f",
      rules: [],
      value: false,
    });
    const flag = await t.query(api.queries.get, { key: "f" });
    expect(flag).toMatchObject({ rules: [] });
    expect(flag?.updatedAt).toBeGreaterThanOrEqual(1000);
    expect(flag?.description).toBeUndefined();
  });

  test("update, enable, disable, archive and restore skip unchanged values", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "f",
      rules: RULES,
      value: true,
    });
    vi.setSystemTime(1000);
    await t.mutation(api.mutations.update, { key: "f" });
    await t.mutation(api.mutations.update, {
      key: "f",
      rules: RULES,
      value: true,
    });
    await t.mutation(api.mutations.enable, { key: "f" });
    await t.mutation(api.mutations.restore, { key: "f" });
    expect(await updatedAt(t, "f")).toBe(0);
    await t.mutation(api.mutations.disable, { key: "f" });
    expect(await t.query(api.queries.get, { key: "f" })).toMatchObject({
      value: false,
    });
    expect(await updatedAt(t, "f")).toBeGreaterThanOrEqual(1000);
    vi.setSystemTime(2000);
    await t.mutation(api.mutations.archive, { key: "f" });
    const archivedAt = await updatedAt(t, "f");
    vi.setSystemTime(3000);
    await t.mutation(api.mutations.archive, { key: "f" });
    expect(await t.query(api.queries.get, { key: "f" })).toMatchObject({
      status: "archived",
      updatedAt: archivedAt,
    });
    expect(archivedAt).toBeLessThan(3000);
    await t.mutation(api.mutations.update, { key: "f", rules: [RULE, RULE] });
    expect(await updatedAt(t, "f")).toBeGreaterThanOrEqual(3000);
  });

  test("setOverride with the same value keeps the override", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, { key: "f", value: false });
    await t.mutation(api.mutations.setOverride, {
      key: "f",
      subjectRef: "u",
      value: true,
    });
    await t.mutation(api.mutations.setOverride, {
      key: "f",
      subjectRef: "u",
      value: true,
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u" },
        key: "f",
      }),
    ).toEqual({
      reason: "override",
      value: true,
    });
    await t.mutation(api.mutations.setOverride, {
      key: "f",
      subjectRef: "u",
      value: false,
    });
    expect(
      await t.query(api.queries.evaluate, {
        context: { subjectRef: "u" },
        key: "f",
      }),
    ).toEqual({
      reason: "override",
      value: false,
    });
  });
});

describe("flags component — exact write counts", () => {
  test("no-op management calls write nothing; real changes patch once", async () => {
    const t = setup();
    await t.mutation(api.mutations.define, {
      key: "f",
      rules: RULES,
      value: true,
    });
    await t.mutation(api.mutations.setOverride, {
      key: "f",
      subjectRef: "u",
      value: true,
    });
    const noops = await writesDuring(async () => {
      await t.mutation(api.mutations.define, {
        key: "f",
        rules: RULES,
        value: true,
      });
      await t.mutation(api.mutations.update, { key: "f", value: true });
      await t.mutation(api.mutations.enable, { key: "f" });
      await t.mutation(api.mutations.restore, { key: "f" });
      await t.mutation(api.mutations.setOverride, {
        key: "f",
        subjectRef: "u",
        value: true,
      });
    });
    expect(noops).toEqual([]);
    const changes = await writesDuring(async () => {
      await t.mutation(api.mutations.disable, { key: "f" });
      await t.mutation(api.mutations.archive, { key: "f" });
      await t.mutation(api.mutations.setOverride, {
        key: "f",
        subjectRef: "u",
        value: false,
      });
    });
    expect(changes).toEqual(["patch:flags", "patch:flags", "patch:overrides"]);
  });
});

describe("flags component — numeric equality", () => {
  test("-0 versus 0 and NaN compare by identity, including inside rules", async () => {
    const t = setup();
    const nanRules = [
      {
        conditions: [
          { attribute: "score", op: "gt" as const, values: [Number.NaN] },
        ],
        value: 1,
      },
    ];
    await t.mutation(api.mutations.define, {
      key: "n",
      rules: nanRules,
      value: 0,
    });
    await t.mutation(api.mutations.setOverride, {
      key: "n",
      subjectRef: "u",
      value: Number.NaN,
    });
    const repeats = await writesDuring(async () => {
      await t.mutation(api.mutations.define, {
        key: "n",
        rules: nanRules,
        value: 0,
      });
      await t.mutation(api.mutations.setOverride, {
        key: "n",
        subjectRef: "u",
        value: Number.NaN,
      });
    });
    expect(repeats).toEqual([]);
    const signed = await writesDuring(async () => {
      await t.mutation(api.mutations.update, { key: "n", value: -0 });
      await t.mutation(api.mutations.setOverride, {
        key: "n",
        subjectRef: "u",
        value: -0,
      });
    });
    expect(signed).toEqual(["patch:flags", "patch:overrides"]);
    const flag = await t.query(api.queries.get, { key: "n" });
    expect(Object.is(flag?.value, -0)).toBe(true);
  });
});
