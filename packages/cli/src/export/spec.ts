/**
 * A test as a Playwright spec: `drill({ ...steps })` with each line written with the builders of
 * @dappdrill/engine/playwright, so what the spec runs is exactly the line in the tests file.
 */
import { WALLET_NAME, type Action, type Check, type Step, type Test } from "@dappdrill/core";

/** The first line of every spec the export writes; a later export only ever removes files that start with it. */
export const SPEC_MARK = "// Exported by DappDrill.";

/** The test's title in Playwright: its name, and the wallet when it is a copy for another one. */
export const titleOf = (test: Test) => (test.wallet && test.wallet !== "builtin" ? `${test.name} (${WALLET_NAME[test.wallet]})` : test.name);

export function renderSpec(test: Test, runtime: string): string {
  const used = new Set<string>(["test"]);
  const body: string[] = [];
  const field = (name: string, value: unknown) => body.push(`    ${name}: ${literal(value, 4)},`);
  if (test.goal !== test.name) field("goal", test.goal);
  if (test.startPath !== "/") field("startPath", test.startPath);
  if (Object.keys(test.values).length) field("values", test.values);
  if (test.fund) field("fund", test.fund);
  if (test.wallet) field("wallet", test.wallet);
  body.push("    steps: [", ...test.steps.flatMap((line) => lineCode(line, used)), "    ],");
  if (test.cleanup.length) body.push("    cleanup: [", ...test.cleanup.flatMap((line) => lineCode(line, used)), "    ],");
  const names = ["test", ...[...used].filter((n) => n !== "test").sort()];
  return [
    `${SPEC_MARK} Each line of the test is a step named by its sentence, replayed by DappDrill's own runner.`,
    `import { ${names.join(", ")} } from ${JSON.stringify(runtime)};`,
    "",
    `test(${JSON.stringify(titleOf(test))}, async ({ drill }) => {`,
    "  await drill({",
    ...body,
    "  });",
    "});",
    "",
  ].join("\n");
}

function lineCode(line: Action | Check, used: Set<string>): string[] {
  const pad = "      ";
  if (line.type === "check") {
    used.add("check");
    if (line.by === "llm") return [`${pad}check(${JSON.stringify(line.claim)}), // not written as code yet: dappdrill repair writes it`];
    return [`${pad}check(${JSON.stringify(line.claim)}, ${literal(line.expect, 6)}),`];
  }
  used.add("act");
  const run = line.by === "code" ? line.run : [];
  if (!run.length) return [`${pad}act(${JSON.stringify(line.do)}), // not recorded yet: dappdrill repair records it`];
  const steps = run.flatMap((step) => [...(step.note ? [`${pad}  // ${step.note.replace(/\s+/g, " ")}`] : []), `${pad}  ${stepCode(step, used)},`]);
  return [`${pad}act(`, `${pad}  ${JSON.stringify(line.do)},`, ...steps, `${pad}),`];
}

function stepCode(step: Step, used: Set<string>): string {
  const call = (name: string, ...args: unknown[]) => {
    used.add(name);
    return `${name}(${args
      .filter((a) => a !== undefined)
      .map((a) => literal(a, 8))
      .join(", ")})`;
  };
  const code = ((): string => {
    switch (step.kind) {
      case "goto":
        return call("goto", step.url);
      case "reload":
        return call("reload");
      case "click":
        return call("click", step.target);
      case "fill":
        return call("fill", step.target, step.value);
      case "select":
        return call("select", step.target, step.value);
      case "press":
        return call("press", step.key, step.target);
      case "wait":
        return step.until === "text" ? call("waitFor", step.text ?? "") : step.until === "ms" ? call("waitMs", step.ms ?? 0) : call("waitIdle");
      case "wallet":
        return call(step.respond === "reject" ? "reject" : "approve", step.expect);
      case "refuse":
        return call("refuse", step.what);
      case "expect":
        return step.assert.type === "visible" ? call("sees", step.assert.text) : step.assert.type === "not-visible" ? call("doesNotSee", step.assert.text) : call("urlHas", step.assert.contains);
      case "email-code":
        return call("emailCode", step.target);
    }
  })();
  if (!step.optional) return code;
  used.add("optional");
  return `optional(${code})`;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** How long a value may be on one line before its parts go on lines of their own. */
const WIDE = 110;

/** A value as TypeScript: `{ role: "button", name: "Deposit" }`, broken over lines when it is long. */
export function literal(value: unknown, indent: number): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const entries = Array.isArray(value) ? value.map((v) => [undefined, v] as const) : Object.entries(value).filter(([, v]) => v !== undefined);
  const part = ([key, v]: readonly [string | undefined, unknown], at: number) => `${key === undefined ? "" : `${IDENTIFIER.test(key) ? key : JSON.stringify(key)}: `}${literal(v, at)}`;
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  if (!entries.length) return `${open}${close}`;
  const flat = Array.isArray(value) ? `[${entries.map((e) => part(e, indent)).join(", ")}]` : `{ ${entries.map((e) => part(e, indent)).join(", ")} }`;
  if (flat.length + indent <= WIDE && !flat.includes("\n")) return flat;
  const inner = " ".repeat(indent + 2);
  return `${open}\n${entries.map((e) => `${inner}${part(e, indent + 2)},`).join("\n")}\n${" ".repeat(indent)}${close}`;
}
