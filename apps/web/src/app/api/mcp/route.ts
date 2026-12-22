import { requireMcpAuth } from "@better-auth/mcp";
import { auth, MCP_URL } from "@/lib/auth";
import { mcp } from "@/lib/mcp/server";

// The MCP server coding agents connect to (lib/mcp/server.ts). A request carries an access token our own sign-in
// gave out for this address (lib/auth.ts); one without it is answered 401 with where to sign in, which is how a
// client learns to start. get_run and get_job may wait for a run to end, so a request can take most of a minute.
export const maxDuration = 60;

const handle = requireMcpAuth(
  auth,
  (request, claims) => {
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
    return mcp.fetch(request, { authInfo: { token, clientId: String(claims.azp ?? ""), scopes, expiresAt: claims.exp, extra: { userId: claims.sub } } });
  },
  { resource: MCP_URL },
);

export const POST = handle;
// There is no stream to open and no session to end: the server answers both with 405.
export const GET = handle;
export const DELETE = handle;
