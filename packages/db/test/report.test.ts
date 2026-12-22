import { describe, expect, it } from "vitest";
import { changeLabel, changeOf, countChanges, headline, type Change } from "../src/report.js";

const change = (status: Parameters<typeof changeOf>[0]["status"], before?: "passed" | "failed", bug = false) => changeOf({ status, before, bug });
const said = (changes: Change[], elsewhere?: boolean) => headline(countChanges(changes), elsewhere);

describe("changeOf", () => {
  it("tells a new failure from an old one", () => {
    expect(change("failed", "passed")).toBe("broke");
    expect(change("failed", "failed")).toBe("failing");
    expect(change("failed")).toBe("failed");
  });

  it("calls a failure a known bug until the bug was fixed once", () => {
    expect(change("failed", "failed", true)).toBe("bug");
    expect(change("failed", undefined, true)).toBe("bug");
    expect(change("failed", "passed", true)).toBe("broke");
  });

  it("tells a pass that is news", () => {
    expect(change("passed", "failed")).toBe("fixed");
    expect(change("passed", "passed")).toBe("passed");
    expect(change("passed")).toBe("passed");
  });

  it("compares nothing for a run with no verdict", () => {
    expect(change("unverified", "passed")).toBe("unverified");
    expect(change("stopped", "passed")).toBe("stopped");
    expect(change("queued", "failed")).toBe("going");
    expect(change("running")).toBe("going");
  });
});

describe("changeLabel", () => {
  it("says what another deploy was compared with", () => {
    expect(changeLabel("fixed")).toBe("Passing again");
    expect(changeLabel("fixed", true)).toBe("Passes here, fails on your app");
    expect(changeLabel("broke", true)).toBe("Fails here, passes on your app");
    expect(changeLabel("bug", true)).toBe("Known bugs");
  });
});

describe("headline", () => {
  it("says the newest trouble first", () => {
    expect(said(["broke", "broke", "failing", "passed"])).toBe("2 tests stopped passing");
    expect(said(["failed", "unverified", "passed"])).toBe("1 test failed");
    expect(said(["unverified", "failing"])).toBe("1 test couldn't be verified");
    expect(said(["failing", "bug", "passed"])).toBe("Nothing new, 2 tests still fail");
    expect(said(["bug"])).toBe("Nothing new, 1 test still fails");
  });

  it("says when all is well, or it isn't over", () => {
    expect(said(["passed", "fixed"])).toBe("All 2 tests passed");
    expect(said(["passed"])).toBe("The test passed");
    expect(said(["passed", "stopped"])).toBe("Stopped early");
    expect(said(["going", "going"])).toBe("Running 2 tests");
    expect(said(["going", "broke", "passed"])).toBe("Running, 2 of 3 done");
  });

  it("compares another deploy with the app's own", () => {
    expect(said(["broke"], true)).toBe("1 test fails here and passes on your app");
    expect(said(["broke", "broke"], true)).toBe("2 tests fail here and pass on your app");
  });
});
