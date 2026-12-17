/** fetch for an address somebody gave us. */
import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import { checkLiteral, DIAL, InternalAddressError } from "./address.js";

const dial = buildConnector(DIAL);

/** Every connection is checked as it is made, so a redirect is checked like the address it came from. */
const agent = new Agent({
  connect: (options, callback) => {
    try {
      checkLiteral(options.hostname); // a lookup is never asked about an address written as an IP
    } catch (e) {
      return callback(e as Error, null);
    }
    dial(options, callback);
  },
});

/** The same as fetch, for http and https, throwing InternalAddressError for an address inside a network, on the first request or after a redirect. */
export async function openFetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
  try {
    // undici's own types for what are the same objects at run time.
    return (await undiciFetch(url, { ...(init as object), dispatcher: agent })) as unknown as Response;
  } catch (e) {
    // fetch wraps every failure in "fetch failed".
    const cause = e instanceof Error ? e.cause : undefined;
    throw cause instanceof InternalAddressError ? cause : e;
  }
}
