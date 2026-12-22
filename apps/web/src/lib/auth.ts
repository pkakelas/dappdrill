import "server-only";
import { account, db, invitation, jwks, member, oauthAccessToken, oauthClient, oauthClientAssertion, oauthClientResource, oauthConsent, oauthRefreshToken, oauthResource, organization, session, user, verification } from "@dappdrill/db";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { jwt } from "better-auth/plugins";
import { organization as organizations } from "better-auth/plugins/organization";
import { sendEmail } from "./email";
import { env } from "./env";
import { inviteEmail } from "./invite-email";
import { INVITE_DAYS, personalOrgName, provisionOrganization, stopOrganizationJobs } from "./organizations";

/** The MCP server's address (app/api/mcp), which is also what its access tokens are made out to. */
export const MCP_URL = `${env.appUrl}/api/mcp`;

// Tables of the plugins that sign an MCP client in (packages/db/src/schema/oauth.ts).
const oauthTables = { jwks, oauthClient, oauthResource, oauthClientResource, oauthRefreshToken, oauthAccessToken, oauthConsent, oauthClientAssertion };

export const auth = betterAuth({
  baseURL: env.appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db(), { provider: "pg", schema: { user, session, account, verification, organization, member, invitation, ...oauthTables } }),
  // The jwt plugin's own /token hands a session a token of its own kind; only the OAuth server's tokens are wanted.
  disabledPaths: ["/token"],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 8,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your DappDrill password",
        text: `Someone asked to reset the password for ${user.email}.\n\nSet a new one here: ${url}\n\nIf it wasn't you, ignore this email.`,
      });
    },
  },
  socialProviders: env.googleEnabled
    ? { google: { clientId: process.env.GOOGLE_CLIENT_ID!, clientSecret: process.env.GOOGLE_CLIENT_SECRET! } }
    : {},
  hooks: {
    // Where an OAuth client wants to hear of a sign-out: our server would call that address, only its spelling having been checked.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.body?.backchannel_logout_uri !== undefined || ctx.body?.update?.backchannel_logout_uri !== undefined)
        throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata", error_description: "Back-channel logout isn't supported." });
    }),
  },
  databaseHooks: {
    // Everyone starts with an organization of their own, invited or not.
    user: { create: { after: async (u) => void (await provisionOrganization(u.id, personalOrgName(u))) } },
  },
  plugins: [
    // Members, invites and roles (owner, admin, member). Its routes under /api/auth/organization are
    // open to anyone signed in, so anything that must always happen lives in the hooks here, not in
    // our server actions.
    organizations({
      // Organizations are only made by provisionOrganization, which also creates the test wallets.
      allowUserToCreateOrganization: false,
      invitationExpiresIn: INVITE_DAYS * 24 * 60 * 60,
      // Inviting the same email again replaces the old invite (new link, new role).
      cancelPendingInvitationsOnReInvite: true,
      sendInvitationEmail: async ({ id, email, role, organization, inviter, invitation }) => {
        const { name, email: from } = inviter.user;
        const url = `${env.appUrl}/invite/${id}`;
        await sendEmail({ to: email, ...inviteEmail({ url, email, role, org: organization.name, inviter: { name, email: from }, expiresAt: new Date(invitation.expiresAt) }) });
      },
      organizationHooks: {
        beforeDeleteOrganization: async ({ organization }) => stopOrganizationJobs(organization.id),
      },
    }),
    // Signing an MCP client in (Claude Code, Cursor): an OAuth server whose tokens are good for MCP_URL only, signed
    // with the jwt plugin's keys. A client says who it is by registering itself or by a document its id points at;
    // either way the user is asked on /consent before it gets a token. Every token stands for a user who signed in:
    // a client gets none on its own word (no client_credentials). A coding agent is a program on somebody's computer
    // and answers at http://localhost or a scheme of its own without saying it is "native", so that is read off its address.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: "/login",
      consentPage: "/consent",
      resource: MCP_URL,
      grantTypes: ["authorization_code", "refresh_token"],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    nextCookies(),
  ],
});
