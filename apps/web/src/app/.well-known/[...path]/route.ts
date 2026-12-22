import { auth } from "@/lib/auth";

// What an MCP client reads to find out how to sign in: which server gives tokens for /api/mcp
// (oauth-protected-resource) and where that server's endpoints are (oauth-authorization-server). The sign-in
// plugins (lib/auth.ts) answer both, but only see what reaches them, and these live at the root, not under /api/auth.
export const GET = (request: Request) => auth.handler(request);
