/**
 * Opening addresses other people give us (an app's URL, an RPC, whatever a page asks for) from our own machines
 * without reaching anything inside our network: the database next to the worker, the cloud's metadata address.
 *
 * Only public addresses are opened, unless this process may open internal ones too: a developer's machine
 * (DAPPDRILL_DEV=1), or the CLI, which tests what runs beside it (`allowInternal`). The name is looked up, its
 * addresses are checked, and the connection goes to one that passed, so a redirect, or a name that changes its
 * answer between the check and the connection, gets no further than the address did.
 */
export { InternalAddressError, isPublicAddress, refusalFor } from "./address.js";
export { openFetch } from "./fetch.js";
export { allowInternal, internalAllowed } from "./policy.js";
export { filterProxy } from "./proxy.js";
