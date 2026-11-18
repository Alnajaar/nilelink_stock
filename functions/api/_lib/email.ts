import { AuthEnv } from './security';

export type EmailProvider = 'resend' | 'cloudflare';

export interface TransactionalEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailResult {
  sent: boolean;
  provider?: EmailProvider;
  error?: string;
}

interface ResendConfig {
  provider: 'resend';
  apiKey: string;
  from: string;
}

interface CloudflareConfig {
  provider: 'cloudflare';
  apiToken: string;
  accountId: string;
  from: string;
}

type EmailConfig = ResendConfig | CloudflareConfig;

function resolveConfig(env: AuthEnv): EmailConfig | null {
  const from = env.MAIL_FROM?.trim();
  if (!from) return null;
  if (env.RESEND_API_KEY && env.RESEND_API_KEY.trim()) {
    return { provider: 'resend', apiKey: env.RESEND_API_KEY.trim(), from };
  }
  if (env.EMAIL_API_TOKEN && env.EMAIL_API_TOKEN.trim() && env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_ACCOUNT_ID.trim()) {
    return { provider: 'cloudflare', apiToken: env.EMAIL_API_TOKEN.trim(), accountId: env.CLOUDFLARE_ACCOUNT_ID.trim(), from };
  }
  return null;
}

export function emailDeliveryConfigured(env: AuthEnv): boolean {
  return resolveConfig(env) !== null;
}

export function appBaseUrl(env: AuthEnv, request?: Request): string {
  const configured = env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (request) return new URL(request.url).origin;
  return '';
}

export async function sendTransactionalEmail(env: AuthEnv, email: TransactionalEmail): Promise<EmailResult> {
  const config = resolveConfig(env);
  if (!config) return { sent: false, error: 'Email delivery is not configured.' };

  try {
    if (config.provider === 'resend') {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: config.from,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text
        })
      });
      if (!response.ok) {
        return { sent: false, provider: 'resend', error: `Resend responded with ${response.status}.` };
      }
      return { sent: true, provider: 'resend' };
    }

    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/email/sending/send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: config.from,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text
        })
      }
    );
    if (!response.ok) {
      return { sent: false, provider: 'cloudflare', error: `Cloudflare Email Service responded with ${response.status}.` };
    }
    return { sent: true, provider: 'cloudflare' };
  } catch (error) {
    return {
      sent: false,
      provider: config.provider,
      error: error instanceof Error ? error.message : 'Unknown email delivery error.'
    };
  }
}

export async function sendVerificationEmail(
  env: AuthEnv,
  input: { to: string; name: string; link: string; businessName: string }
): Promise<EmailResult> {
  const greeting = input.name ? `Hi ${input.name},` : 'Hi,';
  const text = [
    greeting,
    '',
    `Confirm your email address to activate the 14-day free trial for ${input.businessName} on NileLink Stock.`,
    '',
    `Verify your email: ${input.link}`,
    '',
    'This link expires in 24 hours. If you did not create this account, you can ignore this email.'
  ].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">Confirm your email address</h1>
    <p style="font-size:14px;line-height:1.6;color:#94a3b8">${escapeHtml(greeting)}</p>
    <p style="font-size:14px;line-height:1.6;color:#cbd5e1">
      Confirm your email address to activate the 14-day free trial for
      <strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong>.
    </p>
    <p style="margin:28px 0">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">Verify my email</a>
    </p>
    <p style="font-size:12px;line-height:1.6;color:#64748b">Or paste this link into your browser:<br>${escapeHtml(input.link)}</p>
    <p style="font-size:12px;line-height:1.6;color:#64748b">This link expires in 24 hours. If you did not create this account, you can safely ignore this email.</p>
  </div>
</body></html>`;

  return sendTransactionalEmail(env, {
    to: input.to,
    subject: `Confirm your email to activate your NileLink Stock trial`,
    html,
    text
  });
}

export async function sendPasswordResetEmail(
  env: AuthEnv,
  input: { to: string; name: string; link: string; businessName?: string }
): Promise<EmailResult> {
  const greeting = input.name ? `Hi ${input.name},` : 'Hi,';
  const text = [
    greeting,
    '',
    'We received a request to reset your password on NileLink Stock.',
    '',
    `Reset your password: ${input.link}`,
    '',
    'This link expires in 1 hour. If you did not request this, you can ignore this email — your password will remain unchanged.'
  ].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">Reset your password</h1>
    <p style="font-size:14px;line-height:1.6;color:#94a3b8">${escapeHtml(greeting)}</p>
    <p style="font-size:14px;line-height:1.6;color:#cbd5e1">
      We received a request to reset your password${input.businessName ? ` for <strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong>` : ''}.
      Click the button below to choose a new password.
    </p>
    <p style="margin:28px 0">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">Reset my password</a>
    </p>
    <p style="font-size:12px;line-height:1.6;color:#64748b">Or paste this link into your browser:<br>${escapeHtml(input.link)}</p>
    <p style="font-size:12px;line-height:1.6;color:#64748b">This link expires in 1 hour. If you did not request a password reset, you can safely ignore this email.</p>
  </div>
</body></html>`;

  return sendTransactionalEmail(env, {
    to: input.to,
    subject: 'Reset your NileLink Stock password',
    html,
    text
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Bilingual (English + Arabic) confirmation email sent to a team member when
 * the Owner or Manager asks them to verify the work email on their profile.
 */
export async function sendEmployeeVerificationEmail(
  env: AuthEnv,
  input: { to: string; name: string; link: string; businessName: string }
): Promise<EmailResult> {
  const greeting = input.name ? `Hi ${input.name},` : 'Hi,';
  const text = [
    greeting,
    '',
    `${input.businessName} added this email address to your staff profile on NileLink Stock.`,
    'Confirm that this is your email address so your manager can mark you as verified.',
    '',
    `Confirm your email: ${input.link}`,
    '',
    'This link expires in 24 hours. If you did not expect this email you can ignore it.',
    '',
    '—',
    `أضاف ${input.businessName} هذا البريد الإلكتروني إلى ملفك الوظيفي في NileLink Stock.`,
    'يرجى التأكد أن هذا هو بريدك الإلكتروني ليتم اعتمادك من قبل مديرك.',
    '',
    `تأكيد البريد الإلكتروني: ${input.link}`,
    'تنتهي صلاحية هذا الرابط خلال ٢٤ ساعة.'
  ].join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">Confirm your work email</h1>
    <p style="font-size:14px;line-height:1.6;color:#94a3b8">${escapeHtml(greeting)}</p>
    <p style="font-size:14px;line-height:1.6;color:#cbd5e1">
      <strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong> added this email address to your
      staff profile. Confirm it so your manager can mark you as verified.
    </p>
    <p style="margin:28px 0">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">Confirm my email</a>
    </p>
    <p style="font-size:12px;line-height:1.6;color:#64748b">This link expires in 24 hours.</p>
    <hr style="border:none;border-top:1px solid #1e293b;margin:28px 0">
    <h2 dir="rtl" style="font-size:18px;margin:0 0 8px;color:#f59e0b">تأكيد بريد العمل</h2>
    <p dir="rtl" style="font-size:14px;line-height:1.8;color:#cbd5e1;margin:0 0 20px">
      أضاف <strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong> هذا البريد الإلكتروني إلى ملفك
      الوظيفي. يرجى التأكيد ليتم اعتمادك من قبل مديرك.
    </p>
    <p style="margin:0 0 20px">
      <a href="${escapeHtml(input.link)}" dir="rtl" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">تأكيد بريدي</a>
    </p>
    <p dir="rtl" style="font-size:12px;line-height:1.8;color:#64748b;margin:0">تنتهي صلاحية هذا الرابط خلال ٢٤ ساعة.</p>
  </div>
</body></html>`;

  return sendTransactionalEmail(env, {
    to: input.to,
    subject: 'Confirm your work email · تأكيد بريد العمل',
    html,
    text
  });
}
