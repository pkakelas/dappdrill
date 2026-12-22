/**
 * A phone made ready for a wallet: its pinned build installed and its first screens done with PHONE_PASSCODE.
 * Every test of that wallet carries on from there; the phone is never put back to a snapshot (see PhoneWallet).
 * And the build itself, pulled once from a phone that has it from Play, the only place these wallets are published.
 *
 *   pnpm phone pull xaman       the build from the phone, checked against the pin, into the cache
 *   pnpm phone prepare xaman    the phone ready, from the cache (or DAPPDRILL_WALLET_BUILDS)
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { WALLET_NAME } from "@dappdrill/core";
import { buildCache, fromBuilds, sha256 } from "../wallet/extension/build.js";
import type { PhoneDriver } from "../wallet/phone/driver.js";
import { quoted, type Phone } from "./adb.js";

/** The name a build's file has in the cache and in DAPPDRILL_WALLET_BUILDS: `xaman-5.4.0-base.apk`. */
const fileName = (driver: PhoneDriver, name: string) => `${driver.id}-${driver.build.version}-${name}`;
const cacheOf = (driver: PhoneDriver) => buildCache(driver.id, driver.build);

/** Copies the wallet's APKs off a phone that has the pinned version, and checks them. */
export async function pull(driver: PhoneDriver, phone: Phone, log: (m: string) => void): Promise<string> {
  const { build } = driver;
  const on = (await phone.shell(`pm path ${build.package}`))
    .split("\n")
    .map((l) => l.trim().replace(/^package:/, ""))
    .filter(Boolean);
  if (!on.length) throw new Error(`The phone at ${phone.address} has no ${WALLET_NAME[driver.id]}: install ${build.version} from Play on it first.`);
  const version = (await phone.shell(`dumpsys package ${build.package}`)).match(/versionName=(\S+)/)?.[1];
  if (version !== build.version) throw new Error(`The phone has ${WALLET_NAME[driver.id]} ${version ?? "of no version"}; the driver is pinned to ${build.version}.`);
  const dir = cacheOf(driver);
  await mkdir(dir, { recursive: true });
  for (const file of build.files) {
    const from = on.find((p) => path.basename(p) === file.name);
    if (!from) throw new Error(`The phone's ${WALLET_NAME[driver.id]} has no ${file.name}; it has ${on.map((p) => path.basename(p)).join(", ")}.`);
    const to = path.join(dir, fileName(driver, file.name));
    await phone.adb(["pull", from, to], 300_000);
    const sum = sha256(await readFile(to));
    if (sum !== file.sha256) throw new Error(`${file.name} on the phone is not the one pinned: its sha256 is ${sum}.`);
    log(`${file.name}: ${to}`);
  }
  return dir;
}

/** The build's files on this machine, checked: from the cache, or DAPPDRILL_WALLET_BUILDS into the cache. */
async function files(driver: PhoneDriver): Promise<string[]> {
  const dir = cacheOf(driver);
  await mkdir(dir, { recursive: true });
  const out: string[] = [];
  for (const file of driver.build.files) {
    const at = path.join(dir, fileName(driver, file.name));
    if (!existsSync(at)) {
      const bytes = await fromBuilds(fileName(driver, file.name));
      if (!bytes)
        throw new Error(`${WALLET_NAME[driver.id]} ${driver.build.version} isn't on this machine: run \`pnpm phone pull ${driver.id}\` with a phone that has it from Play, or set DAPPDRILL_WALLET_BUILDS to where ${fileName(driver, file.name)} is.`);
      await writeFile(at, bytes);
    }
    const sum = sha256(await readFile(at));
    if (sum !== file.sha256) throw new Error(`${at} is not the build pinned: its sha256 is ${sum}.`);
    out.push(at);
  }
  return out;
}

/**
 * An app with arm64 code alone on an x86_64 phone: Android installs it but unpacks none of its native libraries,
 * so it closes at once. They are unpacked by hand where the package manager would have put them, which takes root.
 */
async function unpackArm64(driver: PhoneDriver, phone: Phone, log: (m: string) => void): Promise<void> {
  const abi = (await phone.shell("getprop ro.product.cpu.abi")).trim();
  if (abi === "arm64-v8a") return;
  log(`the phone is ${abi}: unpacking the arm64 libraries for translation`);
  await phone.root();
  const pkg = driver.build.package;
  const libs = (await phone.shell(`dumpsys package ${pkg}`)).match(/legacyNativeLibraryDir=(\S+)/)?.[1];
  const apk = (await phone.shell(`pm path ${pkg}`))
    .split("\n")
    .find((l) => l.includes("base.apk"))
    ?.replace(/^package:/, "")
    .trim();
  if (!libs || !apk) throw new Error(`Couldn't find where ${pkg} is installed on the phone.`);
  const dir = `${libs}/arm64`;
  await phone.shell(
    [
      `mkdir -p ${quoted(dir)}`,
      `cd ${quoted(dir)}`,
      `unzip -q -o -j ${quoted(apk)} 'lib/arm64-v8a/*'`,
      `chown -R system:system ${quoted(libs)}`,
      `chmod 755 ${quoted(libs)} ${quoted(dir)}`,
      `chmod 644 ${quoted(dir)}/*.so`,
      `restorecon -R ${quoted(libs)}`,
    ].join(" && "),
  );
  await phone.shell(`am force-stop ${pkg}`);
}

/** Where a phone keeps which wallets were made ready on it, and at which version: a line each, `xaman 5.4.0`. */
const PREPARED = "/data/local/tmp/dappdrill-prepared";
const preparedLine = (driver: PhoneDriver) => `${driver.id} ${driver.build.version}`;

/** True when the phone was made ready for this wallet at its pinned version, and the wallet is still on it. */
export async function isPrepared(driver: PhoneDriver, phone: Phone): Promise<boolean> {
  await phone.ready();
  const done = (await phone.shell(`cat ${PREPARED} 2>/dev/null || true`)).split("\n").map((l) => l.trim());
  return done.includes(preparedLine(driver)) && Boolean((await phone.shell(`pm path ${driver.build.package}`)).trim());
}

/** The phone ready for the wallet's tests. What the wallet held on it before is wiped, and so are the snapshots of it. */
export async function prepare(driver: PhoneDriver, phone: Phone, log: (m: string) => void): Promise<void> {
  const t0 = Date.now();
  const apks = await files(driver);
  await phone.ready();
  log(`installing ${WALLET_NAME[driver.id]} ${driver.build.version}`);
  await phone.adb([apks.length > 1 ? "install-multiple" : "install", "-r", "-g", ...apks], 600_000);
  await phone.shell(`pm clear ${driver.build.package}`);
  if (driver.build.arm64Only) await unpackArm64(driver, phone, log);
  log("setting it up");
  await driver.open(phone, log).setUp();
  await phone.shell(`am force-stop ${driver.build.package}`);
  // `adb emu` reaches the emulator's console on the adb client's own machine: a phone in another container has no
  // console here, and no snapshots either (it boots with -no-snapshot).
  const snapshots = await phone.snapshots().catch(() => []);
  for (const old of snapshots) if (old === driver.id || old.startsWith(`${driver.id}-`)) await phone.drop(old);
  await phone.shell(`(grep -v ${quoted(`^${driver.id} `)} ${PREPARED} 2>/dev/null; echo ${quoted(preparedLine(driver))}) > ${PREPARED}.new && mv ${PREPARED}.new ${PREPARED}`);
  log(`ready in ${Math.round((Date.now() - t0) / 1000)}s`);
}
