import type { Fault } from "@dappdrill/core";

/** One of the test's lines as the run on screen left it. */
interface ReportLine {
  text: string;
  state: string;
  note?: string;
}

/**
 * A bug a test found, as text to paste into an issue or a chat: what is wrong, what was expected and what the
 * app did, then the steps that get there, up to the one that failed. `link` is the test's page, for whoever
 * can sign in. Screenshots and the video stay behind that link: their URLs need a session.
 */
export function bugReport({ test, faults, lines, wallet, start, link }: { test: string; faults: Fault[]; lines: ReportLine[]; wallet: string; start: string; link: string }): string {
  const failed = lines.findIndex((l) => l.state === "failed");
  // Lines after the one that failed were never done, so they aren't steps to the bug.
  const steps = (failed < 0 ? lines : lines.slice(0, failed + 1)).map((l, i) => {
    const step = `${i + 1}. ${l.text}`;
    if (i !== failed) return step;
    return l.note ? `${step}\n   Fails here: ${l.note}` : `${step}\n   Fails here.`;
  });
  return [
    ...faults.map((f) => [f.what, f.expected && `Expected: ${f.expected}`, f.saw && `The app: ${f.saw}`].filter(Boolean).join("\n")),
    // The address is followed by a space, so a pasted report links to it and nothing more.
    [`Steps, starting at ${start} with ${wallet}:`, ...steps].join("\n"),
    `Found by the DappDrill test “${test}”: ${link}`,
  ].join("\n\n");
}
