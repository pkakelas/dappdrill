let allowed: boolean | undefined;

/** Lets this process open internal addresses too. For the CLI and the dev commands, which run on the machine of whoever gave the address. */
export function allowInternal(yes = true): void {
  allowed = yes;
}

/** No, unless this process said so or it is a developer's machine: a place that forgets to choose refuses. */
export const internalAllowed = (): boolean => allowed ?? process.env.DAPPDRILL_DEV === "1";
