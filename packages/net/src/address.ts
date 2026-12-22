/** Which addresses are public, and connecting to nothing else. */
import { lookup, type LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import { BlockList, connect, isIP, isIPv4, type LookupFunction, type Socket } from "node:net";
import { internalAllowed } from "./policy.js";

/** IPv4 that isn't the public internet: this machine, private networks, the cloud's own, reserved (RFC 6890 and the IANA registry). */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  NOT_PUBLIC.addSubnet(net, bits, "ipv4");
// Azure's own address for its platform, a public one that only answers from inside.
NOT_PUBLIC.addAddress("168.63.129.16", "ipv4");

/** The one block IPv6 gives out to the public internet. All else is refused, the ways of writing an IPv4 address in it (::ffff:, 64:ff9b::) included. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
/** Inside that block: protocol assignments and Teredo, 6to4 (an IPv4 address in disguise), and documentation. */
const NOT_PUBLIC_V6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  NOT_PUBLIC_V6.addSubnet(net, bits, "ipv6");

/** True for an IP address on the public internet. Anything that isn't a plain IP address is not. */
export function isPublicAddress(ip: string): boolean {
  if (ip.includes("%")) return false; // a zone (fe80::1%eth0) only means something inside a network
  if (isIPv4(ip)) return !NOT_PUBLIC.check(ip, "ipv4");
  return isIP(ip) === 6 && GLOBAL_V6.check(ip, "ipv6") && !NOT_PUBLIC_V6.check(ip, "ipv6");
}

/** The address leads inside a network, so it wasn't opened. The message is for whoever gave the address. */
export class InternalAddressError extends Error {
  constructor(public readonly host: string) {
    super(`${host} is an address inside a private network. DappDrill only opens addresses that anyone on the internet can reach.`);
    this.name = "InternalAddressError";
  }
}

/** A host as a URL writes it, without the brackets IPv6 gets there. */
export const bareHost = (host: string): string => host.replace(/^\[(.*)\]$/, "$1");

/** Throws when `host` is written as an IP address that isn't public, or is this machine's own name. Any other name is checked when it is looked up. */
export function checkLiteral(host: string): void {
  if (internalAllowed()) return;
  const bare = bareHost(host);
  if (isIP(bare) ? !isPublicAddress(bare) : /(^|\.)localhost\.?$/i.test(bare)) throw new InternalAddressError(bare);
}

/**
 * Asks the name servers itself: dns.lookup does two names at a time for the whole process, so a few that never answer
 * would hold up everybody's. `timeout` is only a start, which quick answers bring down to 250 ms, hence the five tries.
 */
const names = new Resolver({ timeout: 2000, maxTimeout: 2000, tries: 5 });
const ask = (host: string, family: 4 | 6): Promise<string[]> => (family === 4 ? names.resolve4(host) : names.resolve6(host));
/** What a name server says when it couldn't ask further itself, often for a moment only. */
const PASSING = /^E(SERVFAIL|REFUSED)$/;

/** The public addresses of a name, its IPv4 ones when it has any: a server often has no IPv6. Throws when it has none, or only internal ones. */
async function publicAddresses(host: string): Promise<LookupAddress[]> {
  let internal = false;
  let failed: Error | undefined;
  for (const family of [4, 6] as const) {
    try {
      const found = await ask(host, family).catch((e: NodeJS.ErrnoException) => {
        if (!PASSING.test(e.code ?? "")) throw e;
        return ask(host, family);
      });
      const open = found.filter(isPublicAddress);
      if (open.length) return open.map((address) => ({ address, family }));
      internal ||= found.length > 0;
    } catch (e) {
      failed ??= e as Error;
      // Only a name that is there, without an address of this kind, is worth asking about again.
      if ((e as NodeJS.ErrnoException).code !== "ENODATA") break;
    }
  }
  if (internal) throw new InternalAddressError(host);
  // A name that only points at another one, which has no address, comes back as an empty list and no error.
  throw failed ?? Object.assign(new Error(`${host} has no address`), { code: "ENOTFOUND" });
}

/** dns.lookup for a socket, leaving out the addresses that aren't public. A name with none left is refused. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  if (internalAllowed()) return void lookup(hostname, options, callback as never);
  publicAddresses(hostname).then(
    (open) => (options.all ? callback(null, open) : callback(null, open[0]!.address, open[0]!.family)),
    (e) => callback(e as Error, "", 0),
  );
};

/** How every connection here is made. Node gives each of a name's addresses 250 ms, less than a far or lossy one takes. */
export const DIAL = { lookup: publicLookup, autoSelectFamilyAttemptTimeout: 3000 };

/** A connection to a host, made only when the address it ends at is public. A refusal comes as the socket's error, like any other. Either end may finish first. */
export function connectPublic(host: string, port: number): Socket {
  checkLiteral(host);
  return connect({ host: bareHost(host), port, allowHalfOpen: true, ...DIAL });
}

/** Throws when a host is an internal address, or a name that only has internal ones. A name that can't be looked up passes: there is nothing there to open. */
export async function checkHost(host: string): Promise<void> {
  checkLiteral(host);
  if (isIP(bareHost(host))) return;
  await new Promise<void>((resolve, reject) => publicLookup(host, { all: true }, (err) => (err instanceof InternalAddressError ? reject(err) : resolve())));
}

/**
 * Why we won't open a URL somebody gave, as a sentence for them, or undefined when we would. For saying so early, in
 * a form or before a run: the connection itself is checked again when it is made.
 */
export async function refusalFor(url: string): Promise<string | undefined> {
  if (internalAllowed()) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "That doesn't look like a URL.";
  }
  if (!/^https?:$/.test(parsed.protocol)) return "Give an address that starts with http:// or https://.";
  return checkHost(parsed.hostname).then(
    () => undefined,
    (e: Error) => e.message,
  );
}
