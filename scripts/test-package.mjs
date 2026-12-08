import { execFile, execFileSync } from "node:child_process";
import console from "node:console";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, posix } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import {
  checkDocumentation,
  convexHost,
  writeHost,
} from "./check-documentation.mjs";

/**
 * Fails when the npm tarball is missing a file consumers or coding agents rely
 * on, ships a contributor-only doc, or has an llms.txt link that does not
 * resolve inside it. `check-package-contents.sh` covers extra files, tests and
 * the privacy denylist; this covers what it cannot: missing files.
 *
 * Then installs the packed tarball in one temporary app (removed afterwards),
 * checks the docs contract (`scripts/check-documentation.mjs`), type-checks the
 * README examples and runs the README test example, and type-checks the entry
 * points under Bundler and NodeNext. The type checks are independent, so they
 * run in parallel. Run after `pnpm build`: `pnpm test:package`.
 */
const REPO_BLOB = "https://github.com/vllnt/convex-flags/blob/";

/** Docs shipped for coding agents, plus the standard package files. */
const DOCS = [
  "package.json",
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  "llms.txt",
  "docs/API.md",
];

/** Contributor or internal docs that a widened `files` entry could ship. */
const FORBIDDEN = [
  /^(AGENTS|CLAUDE|ROADMAP|CONTRIBUTING|SECURITY|CODE_OF_CONDUCT)\.md$/,
  /^(example|scripts|\.github|\.claude)\//,
  /^docs\/(?!API\.md$)/,
];

/** @param {unknown} node @returns {string[]} every path string under an `exports` node */
function exportTargets(node) {
  if (typeof node === "string") return [node];
  return typeof node === "object" && node !== null
    ? Object.values(node).flatMap((child) => exportTargets(child))
    : [];
}

/** Every file `npm pack` would ship. */
function packedFiles() {
  /** @type {[{ files: Array<{ path: string }> }]} */
  const [pack] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );
  return new Set(pack.files.map((file) => file.path));
}

/**
 * A problem for each llms.txt link that names a shipped file by URL or points
 * outside the tarball.
 * @param {string[]} links @param {Set<string>} packed @returns {string[]}
 */
function linkProblems(links, packed) {
  return links.flatMap((link) => {
    if (link.startsWith(REPO_BLOB)) {
      const path = link.slice(REPO_BLOB.length).split("/").slice(1).join("/");
      return packed.has(path)
        ? [`llms.txt links shipped ${path} by URL, use ./${path}`]
        : [];
    }
    const local = !/^[a-z][a-z\d+.-]*:/i.test(link) && !link.startsWith("#");
    return local && !packed.has(posix.normalize(link.split("#")[0] ?? ""))
      ? [`llms.txt link not in tarball: ${link}`]
      : [];
  });
}

function checkContents() {
  /** @type {{ exports?: unknown }} */
  const metadata = JSON.parse(readFileSync("package.json", "utf8"));
  const required = new Set([
    ...DOCS,
    ...exportTargets(metadata.exports).map((target) => posix.normalize(target)),
  ]);
  const packed = packedFiles();
  const links = [
    ...readFileSync("llms.txt", "utf8").matchAll(/\]\(([^)\s]+)\)/g),
  ].map((match) => match[1] ?? "");
  const problems = [
    ...[...required]
      .filter((path) => !packed.has(path))
      .map((path) => `missing from tarball: ${path}`),
    ...[...packed]
      .filter((path) => FORBIDDEN.some((pattern) => pattern.test(path)))
      .map((path) => `must not ship: ${path}`),
    ...linkProblems(links, packed),
  ];
  if (problems.length > 0) {
    problems.forEach((problem) => {
      console.error(`FAIL ${problem}`);
    });
    throw new Error(`package contents: ${problems.length} problem(s)`);
  }
  console.info(
    `OK    package: ${packed.size} files, ${required.size} required present, ${links.length} llms.txt links checked`,
  );
}

/** Lowest supported versions: the convex peer floor and React 18. */
const CONSUMER_DEPENDENCIES = [
  "convex@1.45.0",
  "react@18.3.1",
  "@types/react@18.3.31",
  "typescript@5.9.3",
  "convex-test@0.0.56",
  "vite@8.2.2",
  "@types/node@22.20.2",
  "vitest@5.1.1",
  "@edge-runtime/vm@5.0.0",
];

/** @param {string[]} files @param {string[]} [extra] */
const tscArguments = (files, extra = []) => [
  "exec",
  "tsc",
  "--noEmit",
  "--strict",
  "--target",
  "ES2022",
  ...extra,
  ...files,
];
const BUNDLER = ["--module", "ESNext", "--moduleResolution", "Bundler"];
const NODENEXT = ["--module", "NodeNext", "--moduleResolution", "NodeNext"];

/** Imports every entry point; type-checked under Bundler and NodeNext. */
const ENTRY_POINTS = `
import { Flags } from "@vllnt/convex-flags";
import type { ComponentApi } from "@vllnt/convex-flags/_generated/component.js";
import config from "@vllnt/convex-flags/convex.config.js";
import { useFlag, useFlags } from "@vllnt/convex-flags/react";
import { defineApp } from "convex/server";
declare const component: ComponentApi;
const client = new Flags(component);
const app = defineApp(); app.use(config);
void client; void app; void useFlag; void useFlags;
`;

/** The `./test` helper is TypeScript source: it must compile for consumers too. */
const REGISTRATION = `
import { register } from "@vllnt/convex-flags/test";
import { convexTest } from "convex-test";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
const host = defineSchema({ unrelated: defineTable({ label: v.string() }) });
register(convexTest(host, {}), "custom");
`;

const execFileAsync = promisify(execFile);

/**
 * Runs one check as `pnpm <arguments>` in `cwd`. Prints its compiler output and
 * returns `false` when it fails.
 * @param {{ name: string, arguments: string[] }} check @param {string} cwd
 */
async function runCheck(check, cwd) {
  try {
    await execFileAsync("pnpm", check.arguments, {
      cwd,
      maxBuffer: 64 * 1024 * 1024,
    });
    console.info(`OK    ${check.name}`);
    return true;
  } catch (error) {
    const {
      message,
      stderr = "",
      stdout = "",
    } = /** @type {{ stdout?: string, stderr?: string, message: string }} */ (
      error
    );
    console.error(`FAIL  ${check.name}\n${`${stdout}${stderr}` || message}`);
    return false;
  }
}

/**
 * Runs each check as `pnpm <arguments>` in `cwd`, at most
 * `availableParallelism()` at a time. Throws after all finish if any failed,
 * printing each failing check's compiler output.
 * @param {Array<{ name: string, arguments: string[] }>} checks @param {string} cwd
 */
async function runConcurrently(checks, cwd) {
  const queue = [...checks];
  /** @type {string[]} */
  const failures = [];
  /** @returns {Promise<void>} */
  const worker = async () => {
    const check = queue.shift();
    if (check === undefined) return;
    if (!(await runCheck(check, cwd))) failures.push(check.name);
    await worker();
  };
  const workers = Math.min(availableParallelism(), checks.length);
  await Promise.all(Array.from({ length: workers }, worker));
  if (failures.length > 0)
    throw new Error(`type check failed: ${failures.join(", ")}`);
}

/** @typedef {(command: string, arguments_: string[], cwd?: string) => unknown} Run */

/**
 * Writes the temporary consumer project (same pnpm and release-age gate as the
 * repository) and installs the packed tarball with the lowest supported versions.
 * @param {string} temporary @param {Run} run
 * @param {{ name: string, version: string, packageManager: string }} metadata
 */
function installConsumer(temporary, run, metadata) {
  const tarball = `${metadata.name.replace("@", "").replace("/", "-")}-${metadata.version}.tgz`;
  run("pnpm", ["pack", "--pack-destination", temporary], process.cwd());
  writeFileSync(
    join(temporary, "package.json"),
    JSON.stringify({
      // Same hash-pinned pnpm as the repo: without it Corepack picks its own default.
      packageManager: metadata.packageManager,
      pnpm: { ignoredBuiltDependencies: ["esbuild"] },
      private: true,
      type: "module",
    }),
  );
  // pnpm 11 reads the build-script policy from the workspace file, pnpm 10 from package.json.
  // The same 7-day release-age gate as the repo: this also runs in the publish jobs.
  writeFileSync(
    join(temporary, "pnpm-workspace.yaml"),
    "allowBuilds:\n  esbuild: false\nminimumReleaseAge: 10080\n",
  );
  run("pnpm", ["add", join(temporary, tarball), ...CONSUMER_DEPENDENCIES]);
}

/**
 * The type checks to run in the consumer: README examples and docs/API.md
 * signatures, entry points and the `./test` helper.
 * @param {string[]} hostFiles
 */
function typeChecks(hostFiles) {
  /** @type {Array<[name: string, files: string[], extra: string[]]>} */
  const specs = [
    [
      "README examples and docs/API.md signatures type-check",
      hostFiles,
      [...BUNDLER, "--jsx", "react-jsx", "--types", "vite/client,node"],
    ],
    ["entry points type-check (Bundler)", ["consumer.ts"], BUNDLER],
    ["entry points type-check (NodeNext)", ["consumer.ts"], NODENEXT],
    [
      "./test registration type-checks (Bundler)",
      ["registration.ts"],
      [...BUNDLER, "--types", "vite/client,node"],
    ],
    [
      "./test registration type-checks (NodeNext)",
      ["registration.ts"],
      [...NODENEXT, "--types", "node"],
    ],
  ];
  return specs.map(([name, files, extra]) => ({
    arguments: tscArguments(files, extra),
    name,
  }));
}

/**
 * Agents read the bundled docs from node_modules, so they must ship and resolve.
 * Then the docs contract, and the README examples, entry points and test helper
 * compile and run against the packed package.
 * @param {string} temporary @param {Run} run @param {string} installed
 */
async function checkInstalled(temporary, run, installed) {
  const missing = DOCS.filter((file) => !existsSync(join(installed, file)));
  if (missing.length > 0)
    throw new Error(`tarball is missing ${missing.join(", ")}`);
  const examples = checkDocumentation(installed, temporary);
  console.info("OK    documentation contract");
  const hostFiles = writeHost(
    temporary,
    convexHost(installed, examples),
    examples,
  );
  writeFileSync(join(temporary, "consumer.ts"), ENTRY_POINTS);
  writeFileSync(join(temporary, "registration.ts"), REGISTRATION);
  await runConcurrently(typeChecks(hostFiles), temporary);
  // The README's own vitest.config.mts runs its test example.
  run("pnpm", ["exec", "vitest", "run"]);
  run("node", [
    "--input-type=module",
    "-e",
    'import { Flags } from "@vllnt/convex-flags"; import config from "@vllnt/convex-flags/convex.config.js"; import { useFlag, useFlags } from "@vllnt/convex-flags/react"; if (!Flags || !config || !useFlag || !useFlags) throw Error("missing export");',
  ]);
}

async function checkConsumer() {
  /** @type {{ name: string, version: string, packageManager: string }} */
  const metadata = JSON.parse(readFileSync("package.json", "utf8"));
  const temporary = mkdtempSync(join(tmpdir(), "flags-consumer-"));
  /** @type {Run} */
  const run = (command, arguments_, cwd = temporary) =>
    execFileSync(command, arguments_, { cwd, stdio: "inherit" });
  try {
    installConsumer(temporary, run, metadata);
    await checkInstalled(
      temporary,
      run,
      join(temporary, "node_modules", metadata.name),
    );
    console.info("OK    packed package consumer checks");
  } finally {
    rmSync(temporary, { force: true, recursive: true });
  }
}

checkContents();
await checkConsumer();
