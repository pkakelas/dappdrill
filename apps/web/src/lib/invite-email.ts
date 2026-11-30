import { LOGO_PNG } from "./email-logo";
import { ROLE_LABEL, toRole } from "./permissions";

/** What the invite email needs to say. No IO, so it can be rendered on its own to look at. */
export type Invite = { url: string; email: string; role: string; org: string; inviter: { name: string; email: string }; expiresAt: Date };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Where the HTML finds the logo: a picture sent inside the email. */
export const LOGO_CID = "logo@dappdrill";

/** The invite as a plain-text email and an HTML one, laid out with tables and inline styles so mail apps keep it. */
export function inviteEmail(i: Invite): { subject: string; text: string; html: string; attachments: { filename: string; content: Buffer; cid: string }[] } {
  const who = i.inviter.name || i.inviter.email;
  const role = ROLE_LABEL[toRole(i.role)].toLowerCase();
  const asRole = role === "member" ? "a member" : `an ${role}`;
  const until = i.expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  const about = "DappDrill tests web3 apps the way their users use them: with a wallet, on the app's own chains.";
  const byline = i.inviter.name ? `${i.inviter.name} (${i.inviter.email})` : i.inviter.email;

  const text = [
    `${byline} invited you to join ${i.org} on DappDrill, as ${asRole}.`,
    about,
    `Accept the invite: ${i.url}`,
    `The invite is for ${i.email} and works until ${until}. No account yet? The link lets you make one with this address.`,
    `If you weren't expecting this, you can ignore it.`,
  ].join("\n\n");

  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
  const small = `margin:0 0 8px;font-size:13px;line-height:20px;color:#64748b;`;
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Join ${esc(i.org)} on DappDrill</title></head>
<body style="margin:0;padding:0;background:#f8fafc;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(who)} invited you to ${esc(i.org)}. Accept by ${esc(until)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;font-family:${font};">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
  <tr><td style="padding:0 4px 20px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="padding-right:8px;line-height:0;"><img src="cid:${LOGO_CID}" width="20" height="20" alt="" style="display:block;border:0;"></td>
    <td style="font-size:15px;font-weight:600;letter-spacing:-0.01em;color:#0f172a;">DappDrill</td>
  </tr></table></td></tr>
  <tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
    <h1 style="margin:0 0 12px;font-size:20px;line-height:28px;font-weight:600;color:#0f172a;">Join ${esc(i.org)}</h1>
    <p style="margin:0 0 24px;font-size:15px;line-height:24px;color:#334155;">${esc(byline)} invited you to join <strong style="color:#0f172a;">${esc(i.org)}</strong> on DappDrill, as ${asRole}.</p>
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:8px;background:#0f172a;">
      <a href="${esc(i.url)}" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Accept the invite</a>
    </td></tr></table>
    <p style="margin:24px 0 0;font-size:14px;line-height:22px;color:#475569;">${esc(about)}</p>
    <hr style="margin:24px 0;border:0;border-top:1px solid #e2e8f0;">
    <p style="${small}">The invite is for ${esc(i.email)} and works until ${esc(until)}. No account yet? The link lets you make one with this address.</p>
    <p style="${small}">Button not working? Paste this into your browser:<br><a href="${esc(i.url)}" style="color:#4f46e5;word-break:break-all;">${esc(i.url)}</a></p>
  </td></tr>
  <tr><td style="padding:20px 4px 0;font-size:12px;line-height:18px;color:#94a3b8;">If you weren't expecting this, you can ignore it. Nothing happens until you accept.</td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

  return { subject: `${who} invited you to ${i.org} on DappDrill`, text: text + "\n", html, attachments: [{ filename: "dappdrill.png", content: LOGO_PNG, cid: LOGO_CID }] };
}
