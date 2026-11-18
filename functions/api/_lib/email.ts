import { AuthEnv } from './security';
import { ServerLanguage, normalizeLanguage, translateDocument } from './i18n';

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
  if (!config) return { sent: false, error: 'email_not_configured' };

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
        return { sent: false, provider: 'resend', error: `resend_status_${response.status}` };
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
      return { sent: false, provider: 'cloudflare', error: `cloudflare_email_status_${response.status}` };
    }
    return { sent: true, provider: 'cloudflare' };
  } catch (error) {
    return {
      sent: false,
      provider: config.provider,
      error: error instanceof Error ? error.message : 'unknown_email_delivery_error'
    };
  }
}

/**
 * The sign-up confirmation email. It is written in the language the person
 * registered with, never in a mixed bilingual blob.
 */
export async function sendVerificationEmail(
  env: AuthEnv,
  input: { to: string; name: string; link: string; businessName: string; language?: string }
): Promise<EmailResult> {
  const language = normalizeLanguage(input.language);
  const t = (key: string, values?: Record<string, unknown>) => translateDocument(language, key, values);
  const greeting = input.name
    ? language === 'ar'
      ? `مرحبًا ${input.name}،`
      : `Hi ${input.name},`
    : language === 'ar'
      ? 'مرحبًا،'
      : 'Hi,';

  const subject = t('email.tenant.subject');
  const body = t('email.tenant.body', { businessName: input.businessName });
  const button = t('email.tenant.button');
  const paste = t('email.tenant.pasteLink');
  const expiry = t('email.tenant.expiry');

  const text = [greeting, '', body, '', `${paste} ${input.link}`, '', expiry].join('\n');

  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const html = `<!doctype html>
<html lang="${language}" dir="${dir}"><body style="margin:0;background:#0f172a;font-family:${language === 'ar' ? "'Cairo','Tajawal','Segoe UI',sans-serif" : "'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif"};color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:0">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">${escapeHtml(t('email.tenant.header'))}</h1>
    <p style="font-size:14px;line-height:1.8;color:#94a3b8">${escapeHtml(greeting)}</p>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">
      ${escapeHtml(body).replace(
        escapeHtml(input.businessName),
        `<strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong>`
      )}
    </p>
    <p style="margin:28px 0">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">${escapeHtml(button)}</a>
    </p>
    <p style="font-size:12px;line-height:1.8;color:#64748b">${escapeHtml(paste)}<br><bdi>${escapeHtml(input.link)}</bdi></p>
    <p style="font-size:12px;line-height:1.8;color:#64748b">${escapeHtml(expiry)}</p>
  </div>
</body></html>`;

  return sendTransactionalEmail(env, { to: input.to, subject, html, text });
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
 * The work-email confirmation sent to a team member when the Owner or Manager
 * asks them to verify the address on their profile. It is written in the
 * recipient's own language.
 */
export async function sendEmployeeVerificationEmail(
  env: AuthEnv,
  input: { to: string; name: string; link: string; businessName: string; language?: string }
): Promise<EmailResult> {
  const language = normalizeLanguage(input.language);
  const t = (key: string, values?: Record<string, unknown>) => translateDocument(language, key, values);

  const greeting = input.name
    ? language === 'ar'
      ? `مرحبًا ${input.name}،`
      : `Hi ${input.name},`
    : language === 'ar'
      ? 'مرحبًا،'
      : 'Hi,';

  const subject = t('email.employee.subject');
  const body = t('email.employee.body', { businessName: input.businessName });
  const textBody = t('email.employee.text');
  const button = t('email.employee.button');
  const expiry = t('email.employee.expiry');
  const ignore = t('email.employee.ignore');

  const text = [greeting, '', body, textBody, '', `${t('email.employee.linkLabel', { link: '' })} ${input.link}`, '', expiry, ignore].join('\n');

  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const html = `<!doctype html>
<html lang="${language}" dir="${dir}"><body style="margin:0;background:#0f172a;font-family:${language === 'ar' ? "'Cairo','Tajawal','Segoe UI',sans-serif" : "'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif"};color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:0">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">${escapeHtml(t('email.employee.header'))}</h1>
    <p style="font-size:14px;line-height:1.8;color:#94a3b8">${escapeHtml(greeting)}</p>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">
      ${escapeHtml(body).replace(
        escapeHtml(input.businessName),
        `<strong style="color:#e2e8f0">${escapeHtml(input.businessName)}</strong>`
      )}
    </p>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">${escapeHtml(textBody)}</p>
    <p style="margin:28px 0">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">${escapeHtml(button)}</a>
    </p>
    <p style="font-size:12px;line-height:1.8;color:#64748b">${escapeHtml(expiry)}</p>
    <p style="font-size:12px;line-height:1.8;color:#64748b">${escapeHtml(ignore)}</p>
  </div>
</body></html>`;

  return sendTransactionalEmail(env, { to: input.to, subject, html, text });
}

/**
 * Sends an activation code to the business owner. The code is printed in a
 * monospace block so it survives copy/paste from email clients.
 */
export async function sendLicenseCodeEmail(
  env: AuthEnv,
  input: {
    to: string;
    businessName: string;
    planName: string;
    months: number;
    code: string;
    expiresAt: string;
    language?: string;
  }
): Promise<EmailResult> {
  const language = normalizeLanguage(input.language);
  const arabic = language === 'ar';
  const subject = arabic
    ? `كود تفعيل NileLink Stock — ${input.businessName}`
    : `NileLink Stock activation code — ${input.businessName}`;
  const title = arabic ? 'كود التفعيل الخاص بك' : 'Your activation code';
  const intro = arabic
    ? `تم إصدار كود تفعيل لـ ${input.businessName} على خطة ${input.planName} لمدة ${input.months} شهرًا.`
    : `An activation code was issued for ${input.businessName} on the ${input.planName} plan for ${input.months} month(s).`;
  const how = arabic
    ? 'أدخل الكود من شاشة «الخطة والفواتير» داخل التطبيق. الكود مرتبط بحسابك ولا يمكن استخدامه لحساب آخر.'
    : 'Enter the code on the Plan & Billing screen inside the app. The code is bound to your workspace and cannot be used by another account.';
  const expiry = arabic
    ? `ينتهي صلاحية الكود في ${input.expiresAt}.`
    : `The code expires on ${input.expiresAt}.`;
  const dir = arabic ? 'rtl' : 'ltr';
  const text = [intro, '', input.code, '', how, expiry].join('\n');
  const html = `<!doctype html>
<html lang="${language}" dir="${dir}"><body style="margin:0;background:#0f172a;font-family:${arabic ? "'Cairo','Tajawal','Segoe UI',sans-serif" : "'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif"};color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">${escapeHtml(title)}</h1>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">${escapeHtml(intro)}</p>
    <pre style="white-space:pre-wrap;word-break:break-all;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:16px;font-size:13px;color:#fbbf24">${escapeHtml(input.code)}</pre>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">${escapeHtml(how)}</p>
    <p style="font-size:12px;line-height:1.8;color:#64748b">${escapeHtml(expiry)}</p>
  </div>
</body></html>`;
  return sendTransactionalEmail(env, { to: input.to, subject, html, text });
}

/** Acknowledgement for a support request submitted from the app. */
export async function sendSupportAckEmail(
  env: AuthEnv,
  input: { to: string; name: string; ticketNumber: string; subject: string; language?: string }
): Promise<EmailResult> {
  const language = normalizeLanguage(input.language);
  const arabic = language === 'ar';
  const subject = arabic
    ? `تم استلام طلب الدعم ${input.ticketNumber}`
    : `Support request ${input.ticketNumber} received`;
  const intro = arabic
    ? `مرحبًا ${input.name}، استلمنا طلبك بخصوص «${input.subject}».`
    : `Hi ${input.name}, we received your request about “${input.subject}”.`;
  const body = arabic
    ? `رقم التذكرة: ${input.ticketNumber}. سيرد فريق الدعم على البريد المسجل خلال يوم عمل واحد.`
    : `Ticket number: ${input.ticketNumber}. Our support team will reply to this email within one business day.`;
  const dir = arabic ? 'rtl' : 'ltr';
  const html = `<!doctype html>
<html lang="${language}" dir="${dir}"><body style="margin:0;background:#0f172a;font-family:${arabic ? "'Cairo','Tajawal','Segoe UI',sans-serif" : "'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif"};color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:20px;font-weight:800;color:#f59e0b">NileLink Stock</div>
    <h1 style="font-size:20px;margin:24px 0 8px">${escapeHtml(subject)}</h1>
    <p style="font-size:14px;line-height:1.8;color:#cbd5e1">${escapeHtml(intro)}</p>
    <p style="font-size:14px;line-height:1.8;color:#94a3b8">${escapeHtml(body)}</p>
  </div>
</body></html>`;
  return sendTransactionalEmail(env, { to: input.to, subject, html, text: `${intro}\n\n${body}` });
}
