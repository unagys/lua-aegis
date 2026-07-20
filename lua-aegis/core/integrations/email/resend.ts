// - transactional email via Resend (https://resend.com). a single outbound HTTPS POST — no SMTP. used  - \\
// - for email verification + password reset + password-changed notice.                                  - \\
// -                                                                                                       - \\
// - SECURITY: every click link is built from env.app_url / env.api_url (config-pinned), NEVER from a     - \\
// - request Host header — host-header poisoning would otherwise redirect a victim's verify/reset link    - \\
// - to an attacker origin (same class the Discord OAuth controller warns about). the username inside     - \\
// - `intro` is auto-escaped by JSX when the React Email body renders, so no manual escaping is needed.   - \\
// -                                                                                                       - \\
// - the body is a React Email component (auth_email.template.tsx) rendered to HTML here — React Email     - \\
// - emits the table-based, inline-styled markup that survives Gmail / Outlook / Apple Mail.               - \\

import { createElement }         from 'react'
import { render }                from '@react-email/render'
import { env }                   from '@/lib/env'
import { public_asset_url }      from '@/lib/public_asset_url'
import { AuthEmail,
         type auth_email_props } from './auth_email.template'

const __resend_endpoint = 'https://api.resend.com/emails'

interface send_args {
  to     : string
  subject: string
  html   : string
  text   : string
}

/**
 * @description resolve a public asset url (painting / logo) reachable by the recipient's email-image proxy
 * @param {string} path - absolute asset path under /public (e.g. '/assets/brand/aegis_logo.png')
 * @returns {string}
 */
function __asset_url(path: string): string {

  return public_asset_url(path)

}

/**
 * @description render one AuthEmail to an HTML body + a plain-text fallback auto-derived from the same
 *   component (so the two never drift). the asset urls are injected here so callers stay declarative.
 * @param {Omit<auth_email_props, 'painting' | 'logo'>} parts
 * @returns {Promise<{ html: string; text: string }>}
 */
async function __compose(parts: Omit<auth_email_props, 'painting' | 'logo'>): Promise<{ html: string; text: string }> {

  const el = createElement(AuthEmail, {
    ...parts,
    painting: __asset_url('/assets/content/reward.bg.png'),
    logo    : __asset_url('/assets/brand/aegis_logo.png'),
  })
  const [html, text] = await Promise.all([render(el), render(el, { plainText: true })])
  return { html, text }

}

/**
 * @description low-level send. returns false (never throws) when RESEND_API_KEY is unset or Resend
 *   rejects — callers decide whether a send failure is fatal (sign-up) or swallowed (forgot-password,
 *   which must stay response-neutral to avoid email enumeration).
 * @param {send_args} args
 * @returns {Promise<boolean>}
 */
export async function send_email(args: send_args): Promise<boolean> {

  const __key = env.resend_api_key
  if (!__key) {
    console.log('[ - RESEND - ] RESEND_API_KEY unset — skipping email send (dev / misconfig)')
    return false
  }

  try {
    const res = await fetch(__resend_endpoint, {
      method : 'POST',
      headers: {
        Authorization : `Bearer ${__key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from   : env.email_from,
        to     : [args.to],
        subject: args.subject,
        html   : args.html,
        text   : args.text,
      }),
    })
    if (!res.ok) {
      const __body = await res.text().catch(() => '')
      console.log(`[ - RESEND - ] send failed (${res.status}): ${__body.slice(0, 200)}`)
      return false
    }
    return true
  } catch (e) {
    console.log('[ - RESEND - ] send threw:', (e as Error).message)
    return false
  }

}

/**
 * @description send the email-verification link. target is the api-host verify endpoint, which marks
 *   the email verified then 302s to /login.
 * @param {string} to       - recipient email
 * @param {string} username - display name (auto-escaped by JSX on render)
 * @param {string} token    - raw (un-hashed) verification token
 * @returns {Promise<boolean>}
 */
export async function send_verification_email(to: string, username: string, token: string): Promise<boolean> {

  // - link to the /verify-email PAGE (app host), NOT the consuming API — the page is a GET that doesn't - \\
  // - burn the token, so email-scanner prefetches can't pre-consume it. the page POSTs to consume.      - \\
  const __url = `${env.app_url.replace(/\/+$/, '')}/verify-email?token=${encodeURIComponent(token)}`

  const { html, text } = await __compose({
    preheader: 'Confirm your email to finish setting up LuaAegis.',
    title    : 'Confirm your email address',
    intro    : `Hi ${username}, you're one step away. Verify this address to activate your LuaAegis account.`,
    cta_label: 'Verify email',
    cta_url  : __url,
    fineprint: 'This link expires in 24 hours.',
  })

  return send_email({ to, subject: 'Verify your LuaAegis email', html, text })

}

/**
 * @description send the password-reset link. target is the /reset-password page on the app host.
 * @param {string} to       - recipient email
 * @param {string} username - display name (auto-escaped by JSX on render)
 * @param {string} token    - raw (un-hashed) reset token
 * @returns {Promise<boolean>}
 */
export async function send_password_reset_email(to: string, username: string, token: string): Promise<boolean> {

  const __url = `${env.app_url.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`

  const { html, text } = await __compose({
    preheader: 'Choose a new password for your LuaAegis account.',
    title    : 'Reset your password',
    intro    : `Hi ${username}, click below to choose a new password. Didn't ask for this? Ignore this email — your password stays the same.`,
    cta_label: 'Reset password',
    cta_url  : __url,
    fineprint: 'This link expires in 1 hour and can be used once.',
  })

  return send_email({ to, subject: 'Reset your LuaAegis password', html, text })

}

/**
 * @description notify a user that their password was just changed, so an unauthorized reset is noticed.
 * @param {string} to       - recipient email
 * @param {string} username - display name (auto-escaped by JSX on render)
 * @returns {Promise<boolean>}
 */
export async function send_password_changed_email(to: string, username: string): Promise<boolean> {

  const { html, text } = await __compose({
    preheader: 'Your LuaAegis password was just updated.',
    title    : 'Your password was changed',
    intro    : `Hi ${username}, your LuaAegis password was just updated. If this was you, no action is needed.`,
    fineprint: "If this wasn't you, reset your password immediately and contact support — every other session has already been signed out.",
  })

  return send_email({ to, subject: 'Your LuaAegis password was changed', html, text })

}

/**
 * @description send a seven-day workspace collaboration invitation.
 * @param {string} to
 * @param {string} workspace_name
 * @param {string} token
 * @returns {Promise<boolean>}
 */
export async function send_workspace_invitation_email(

  to            : string,
  workspace_name: string,
  token         : string,

): Promise<boolean> {

  const __url = `${env.app_url.replace(/\/+$/, '')}/collaboration/invitations?token=${encodeURIComponent(token)}`

  const { html, text } = await __compose({
    preheader: `You were invited to collaborate in ${workspace_name}.`,
    title    : 'Join a LuaAegis workspace',
    intro    : `You were invited to collaborate in ${workspace_name}. Sign in with this email address to review and accept the invitation.`,
    cta_label: 'Review invitation',
    cta_url  : __url,
    fineprint: 'This single-use link expires in 7 days. The signed-in account email must match this invitation.',
  })

  return send_email({ to, subject: `Invitation to ${workspace_name}`, html, text })

}
