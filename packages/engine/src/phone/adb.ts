/**
 * One phone: an Android emulator reached through its adb server, `adb://host:port`, or `adb://host:port/serial`
 * when that server has more than one. The engine never starts an emulator; where the phones come from is the
 * deployment's business (docs/plans/phone-wallets.md).
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The adb binary: $ADB, the one in $ANDROID_HOME, or adb on the PATH. */
function adbBin(): string {
  if (process.env.ADB) return process.env.ADB;
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  return sdk ? path.join(sdk, "platform-tools", "adb") : "adb";
}

/** A word for the phone's shell, quoted so that nothing in it is read as a command. */
export const quoted = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`;

export class Phone {
  private constructor(
    /** As written in DAPPDRILL_PHONES. */
    readonly address: string,
    private readonly host: string,
    private readonly port: number,
    private readonly serial?: string,
  ) {}

  static parse(address: string): Phone {
    const m = /^adb:\/\/([^:/]+):(\d+)(?:\/([\w.:-]+))?$/.exec(address.trim());
    if (!m) throw new Error(`“${address}” is not a phone: it is written adb://host:port, or adb://host:port/serial.`);
    return new Phone(address.trim(), m[1]!, Number(m[2]), m[3]);
  }

  /** An adb command to this phone. Its output, or an error that says what adb said. */
  async adb(args: string[], timeoutMs = 30_000): Promise<string> {
    const all = ["-H", this.host, "-P", String(this.port), ...(this.serial ? ["-s", this.serial] : []), ...args];
    try {
      const { stdout } = await run(adbBin(), all, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
      return stdout;
    } catch (e) {
      const err = e as { stderr?: string; killed?: boolean; message: string };
      const said = err.stderr?.trim() || err.message.split("\n")[0];
      throw new Error(err.killed ? `The phone at ${this.address} didn't answer “${args.slice(0, 3).join(" ")}” in ${Math.round(timeoutMs / 1000)}s.` : `The phone at ${this.address}: ${said}`);
    }
  }

  /** A command line in the phone's shell. What goes into it from outside is quoted by the caller (`quoted`). */
  shell(command: string, timeoutMs?: number): Promise<string> {
    return this.adb(["shell", command], timeoutMs);
  }

  async tap(x: number, y: number): Promise<void> {
    await this.shell(`input tap ${Math.round(x)} ${Math.round(y)}`);
  }

  async swipe(from: { x: number; y: number }, to: { x: number; y: number }, ms: number): Promise<void> {
    await this.shell(`input swipe ${[from.x, from.y, to.x, to.y].map(Math.round).join(" ")} ${ms}`);
  }

  /** Types into the field in focus. Letters and digits only: `input text` reads spaces and symbols its own way. */
  async type(text: string): Promise<void> {
    if (!/^[A-Za-z0-9]+$/.test(text)) throw new Error("Only letters and digits are typed on the phone.");
    await this.shell(`input text ${text}`);
  }

  async key(name: "BACK" | "HOME" | "ENTER"): Promise<void> {
    await this.shell(`input keyevent KEYCODE_${name}`);
  }

  /** Opens a link in the app `pkg`, as tapping it in another app would. */
  async openLink(uri: string, pkg: string): Promise<void> {
    await this.shell(`am start -a android.intent.action.VIEW -d ${quoted(uri)} -p ${quoted(pkg)}`);
  }

  /** The phone has booted and its package manager answers. */
  async ready(timeoutMs = 120_000): Promise<void> {
    await this.adb(["wait-for-device"], timeoutMs);
    const until = Date.now() + timeoutMs;
    while ((await this.shell("getprop sys.boot_completed").catch(() => "")).trim() !== "1") {
      if (Date.now() > until) throw new Error(`The phone at ${this.address} didn't finish booting in ${Math.round(timeoutMs / 1000)}s.`);
      await new Promise((r) => setTimeout(r, 2_000));
    }
    // No on-screen keyboard: it covers the buttons at the bottom while uiautomator still lists them, and BACK, which
    // would close it, leaves a wallet's form instead. `input text` types without it; the phone needs hw.keyboard=yes.
    await this.shell("settings put secure show_ime_with_hard_keyboard 0");
  }

  /** adb as root, which `google_apis` images allow and Play Store images don't. */
  async root(): Promise<void> {
    const said = await this.adb(["root"]);
    if (/cannot run as root/i.test(said)) throw new Error(`The phone at ${this.address} can't run adb as root: it needs a google_apis image, not a Play Store one.`);
    await new Promise((r) => setTimeout(r, 2_000));
    await this.adb(["wait-for-device"], 60_000);
  }

  // ------------------------------------------------------------ snapshots: listed and deleted, never loaded for a test (see PhoneWallet)

  private async emu(args: string[], timeoutMs = 120_000): Promise<string> {
    const said = await this.adb(["emu", ...args], timeoutMs);
    if (/^KO/m.test(said)) throw new Error(`The phone at ${this.address}: ${said.replace(/^KO:?\s*/m, "").trim()}`);
    return said;
  }

  async drop(snapshot: string): Promise<void> {
    await this.emu(["avd", "snapshot", "delete", snapshot]);
  }

  /** The names of the snapshots the phone has. */
  async snapshots(): Promise<string[]> {
    const said = await this.emu(["avd", "snapshot", "list"], 30_000);
    // A table: "ID  TAG  VM SIZE  DATE  VM CLOCK", one row per snapshot, its tag second.
    return said.split("\n").flatMap((line) => {
      const cols = line.trim().split(/\s+/);
      return cols.length >= 2 && /^--|^\d+$/.test(cols[0]!) && cols[0] !== "ID" ? [cols[1]!] : [];
    });
  }
}
