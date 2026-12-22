import { KNOWN_CHAINS } from "@dappdrill/core";

/** The chains a form offers by name: every one we know but a local node, which is given by its RPC URL. */
export const CHAINS = KNOWN_CHAINS.filter((c) => c.id !== 31337);
