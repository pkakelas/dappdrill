import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Suite, Test } from "@dappdrill/core";
import { literal, renderSpec } from "../src/export/spec.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const lines = join(root, "packages/engine/src/playwright/lines.ts");

/** What a spec hands to `drill`, read by running it against the builders with a `test` that only records. */
async function drillOf(spec: string): Promise<Record<string, unknown>> {
  const dir = await mkdtemp(join(tmpdir(), "dappdrill-export-"));
  const runtime = join(dir, "runtime.ts");
  await writeFile(runtime, `export * from ${JSON.stringify(lines)};\nexport const test = (_title: string, fn: (f: unknown) => unknown) => fn({ drill: async (t: unknown) => ((globalThis as any).__drill = t) });\n`);
  await writeFile(join(dir, "it.spec.ts"), spec);
  await import(join(dir, "it.spec.ts"));
  return (globalThis as { __drill?: Record<string, unknown> }).__drill!;
}

/** A step's note is a comment in the spec, so it doesn't come back. */
const withoutNotes = (test: Test) => JSON.parse(JSON.stringify(test, (key, v) => (key === "note" ? undefined : v))) as Test;

describe("renderSpec", () => {
  for (const app of ["harbor-vault", "pod", "axelar"]) {
    it(`writes every test of ${app} so that it runs the very same lines`, async () => {
      const file = Suite.parse(JSON.parse(await readFile(join(root, "fixtures", app, "tests.json"), "utf8")));
      expect(file.tests.length).toBeGreaterThan(0);
      for (const test of file.tests) {
        const spec = renderSpec(test, "./runtime.ts");
        const written = await drillOf(spec);
        const back = Test.parse({ ...written, id: test.id, name: test.name, goal: written.goal ?? test.name });
        expect(withoutNotes(back), test.name).toEqual(withoutNotes(test));
      }
    });
  }

  it("says which lines aren't code yet", async () => {
    const test = Test.parse({
      id: "t",
      name: "Deposit",
      goal: "Deposit",
      steps: [
        { type: "action", by: "llm", do: "Deposit 100" },
        { type: "check", by: "llm", claim: "The vault shows 100" },
      ],
    });
    const spec = renderSpec(test, "./runtime.ts");
    expect(spec).toContain(`act("Deposit 100"), // not recorded yet`);
    expect(spec).toContain(`check("The vault shows 100"), // not written as code yet`);
  });
});

describe("literal", () => {
  it("writes short values on one line, with plain keys bare", () => {
    expect(literal({ role: "button", name: "Deposit", "data-x": 1 }, 0)).toBe(`{ role: "button", name: "Deposit", "data-x": 1 }`);
    expect(literal([], 0)).toBe("[]");
  });

  it("breaks long values over lines", () => {
    const text = literal({ kind: "figures", of: Array.from({ length: 6 }, (_, i) => ({ label: `Figure number ${i}` })) }, 2);
    expect(text.split("\n").length).toBeGreaterThan(3);
    expect(JSON.parse(JSON.stringify(eval(`(${text})`)))).toEqual({ kind: "figures", of: Array.from({ length: 6 }, (_, i) => ({ label: `Figure number ${i}` })) });
  });
});
