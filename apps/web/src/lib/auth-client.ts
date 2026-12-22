"use client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

// oauthProviderClient: when the page was opened by an MCP client signing in, a sign-in made here carries that request
// along, and the answer says where to go next (the consent page, or back to the client).
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
