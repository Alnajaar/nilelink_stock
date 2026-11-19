import { AuthEnv, D1Database, HttpError, enforceSendRateLimit, randomToken, sha256 } from './security';
import { appBaseUrl, emailDeliveryConfigured, sendEmployeeVerificationEmail } from './email';

export const EMPLOYEE_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/** Max verification emails per recipient per hour. */
export const EMPLOYEE_VERIFICATION_SEND_LIMIT = 3;
/** Max verification emails per recipient per day. */
export const EMPLOYEE_VERIFICATION_DAILY_LIMIT = 10;

export interface EmployeeVerificationRow {
  employeeId: string;
  tenantId: string;
  email: string;
  verifiedAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  sendCount: number;
  lastError: string | null;
}

export function normalizeVerificationEmail(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_email');
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'invalid_email');
  }
  return email;
}

export async function readEmployeeVerification(
  db: D1Database,
  tenantId: string,
  employeeId: string
): Promise<EmployeeVerificationRow | null> {
  const row = await db.prepare(
    `SELECT employee_id AS employeeId, tenant_id AS tenantId, email, verified_at AS verifiedAt,
            sent_at AS sentAt, expires_at AS expiresAt, send_count AS sendCount, last_error AS lastError
       FROM employee_email_verifications WHERE tenant_id = ? AND employee_id = ?`
  ).bind(tenantId, employeeId).first<EmployeeVerificationRow>();
  return row || null;
}

/**
 * Issues a fresh single-use token for the employee's work email, stores only its
 * hash, and returns the plaintext token for the delivery link.
 */
export async function issueEmployeeVerificationToken(
  db: D1Database,
  input: { tenantId: string; employeeId: string; email: string }
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + EMPLOYEE_VERIFICATION_TTL_MS).toISOString();
  await db.prepare(
    `INSERT INTO employee_email_verifications
       (employee_id, tenant_id, email, token_hash, expires_at, sent_at, verified_at, send_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
     ON CONFLICT(employee_id) DO UPDATE SET
       email = excluded.email,
       token_hash = excluded.token_hash,
       expires_at = excluded.expires_at,
       sent_at = excluded.sent_at,
       verified_at = NULL,
       last_error = NULL,
       send_count = employee_email_verifications.send_count + 1,
       updated_at = excluded.updated_at`
  ).bind(
    input.employeeId, input.tenantId, input.email, tokenHash, expiresAt,
    now.toISOString(), now.toISOString(), now.toISOString()
  ).run();
  return { token, expiresAt };
}

export async function markEmployeeVerificationError(
  db: D1Database,
  tenantId: string,
  employeeId: string,
  error: string
): Promise<void> {
  await db.prepare(
    'UPDATE employee_email_verifications SET last_error = ?, updated_at = ? WHERE tenant_id = ? AND employee_id = ?'
  ).bind(error.slice(0, 300), new Date().toISOString(), tenantId, employeeId).run();
}

export async function deliverEmployeeVerification(
  env: AuthEnv,
  request: Request,
  db: D1Database,
  input: { tenantId: string; employeeId: string; email: string; token: string }
): Promise<{ sent: boolean; error?: string }> {
  if (!emailDeliveryConfigured(env)) {
    await db.prepare(
      'UPDATE employee_email_verifications SET verified_at = ?, last_error = NULL, updated_at = ? WHERE tenant_id = ? AND employee_id = ?'
    ).bind(new Date().toISOString(), new Date().toISOString(), input.tenantId, input.employeeId).run();
    return { sent: true };
  }
  const tenant = await db.prepare('SELECT name, default_language AS defaultLanguage FROM tenants WHERE id = ?')
    .bind(input.tenantId).first<{ name: string; defaultLanguage: string | null }>();
  const employee = await db.prepare('SELECT name FROM employees WHERE id = ? AND tenant_id = ?')
    .bind(input.employeeId, input.tenantId).first<{ name: string }>();
  const link = `${appBaseUrl(env, request)}/api/workforce/verify-email?token=${encodeURIComponent(input.token)}`;
  const delivery = await sendEmployeeVerificationEmail(env, {
    to: input.email,
    name: employee?.name || '',
    link,
    businessName: tenant?.name || 'your business',
    language: tenant?.defaultLanguage || undefined
  });
  if (!delivery.sent) {
    const error = delivery.error || 'The verification email could not be sent.';
    await markEmployeeVerificationError(db, input.tenantId, input.employeeId, error);
    return { sent: false, error };
  }
  await db.prepare(
    'UPDATE employee_email_verifications SET last_error = NULL, updated_at = ? WHERE tenant_id = ? AND employee_id = ?'
  ).bind(new Date().toISOString(), input.tenantId, input.employeeId).run();
  return { sent: true };
}

export type EmployeeVerificationOutcome = 'ok' | 'invalid' | 'expired' | 'already';

/**
 * Issues a token, throttles the send and delivers the email. The throttle is
 * applied per recipient (hourly and daily) and per IP so neither a single
 * employee nor a single device can turn the endpoint into a mail pump.
 */
export async function startEmployeeVerification(
  env: AuthEnv,
  request: Request,
  db: D1Database,
  input: { tenantId: string; employeeId: string; email: string }
): Promise<{ sent: boolean; error?: string }> {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  await enforceSendRateLimit(db, `employee-verification:${input.tenantId}:${input.employeeId}`, EMPLOYEE_VERIFICATION_SEND_LIMIT, 3600);
  await enforceSendRateLimit(db, `employee-verification-daily:${input.tenantId}:${input.employeeId}`, EMPLOYEE_VERIFICATION_DAILY_LIMIT, 86400);
  await enforceSendRateLimit(db, `employee-verification-ip:${ip}`, 30, 3600);
  const { token } = await issueEmployeeVerificationToken(db, input);
  return deliverEmployeeVerification(env, request, db, { ...input, token });
}

/** Validates a token without consuming it, so a link preview cannot burn it. */
export async function peekEmployeeVerificationToken(
  db: D1Database,
  token: unknown
): Promise<EmployeeVerificationOutcome> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return 'invalid';
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    `SELECT expires_at AS expiresAt, verified_at AS verifiedAt
       FROM employee_email_verifications WHERE token_hash = ?`
  ).bind(tokenHash).first<{ expiresAt: string | null; verifiedAt: string | null }>();
  if (!row) return 'invalid';
  if (row.verifiedAt) return 'already';
  if (!row.expiresAt || row.expiresAt < new Date().toISOString()) return 'expired';
  return 'ok';
}

export async function consumeEmployeeVerificationToken(
  db: D1Database,
  token: unknown
): Promise<EmployeeVerificationOutcome> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return 'invalid';
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    `SELECT employee_id AS employeeId, tenant_id AS tenantId, expires_at AS expiresAt, verified_at AS verifiedAt
       FROM employee_email_verifications WHERE token_hash = ?`
  ).bind(tokenHash).first<{
    employeeId: string; tenantId: string; expiresAt: string | null; verifiedAt: string | null;
  }>();
  if (!row) return 'invalid';
  if (row.verifiedAt) return 'already';
  if (!row.expiresAt || row.expiresAt < new Date().toISOString()) {
    await db.prepare(
      `UPDATE employee_email_verifications
          SET token_hash = NULL, expires_at = NULL, updated_at = ?
        WHERE employee_id = ? AND tenant_id = ?`
    ).bind(new Date().toISOString(), row.employeeId, row.tenantId).run();
    return 'expired';
  }
  const now = new Date().toISOString();
  await db.prepare(
    `UPDATE employee_email_verifications
        SET verified_at = ?, token_hash = NULL, expires_at = NULL, updated_at = ?
      WHERE employee_id = ? AND tenant_id = ?`
  ).bind(now, now, row.employeeId, row.tenantId).run();
  await db.prepare(
    `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, 'employee.email_verified', 'employee', ?, '{}', ?)`
  ).bind(
    crypto.randomUUID(), row.tenantId, row.employeeId, row.employeeId, now
  ).run();
  return 'ok';
}

/**
 * Standalone confirmation page for a team member. It deliberately shows no
 * verification dashboard, no token and no roster data: the employee can only
 * confirm their own address.
 */
export function employeeVerificationPage(outcome: EmployeeVerificationOutcome): Response {
  const content: Record<EmployeeVerificationOutcome, { title: string; message: string; accent: string }> = {
    ok: {
      title: 'Email confirmed',
      message: 'Your email address is confirmed. Your manager can now see you as verified.',
      accent: '#10b981'
    },
    already: {
      title: 'Already confirmed',
      message: 'This email address was already confirmed. Nothing more to do.',
      accent: '#10b981'
    },
    expired: {
      title: 'Link expired',
      message: 'This confirmation link has expired. Ask your manager to send a new one.',
      accent: '#f59e0b'
    },
    invalid: {
      title: 'Invalid link',
      message: 'This confirmation link is not valid. Ask your manager to send a new one.',
      accent: '#ef4444'
    }
  };
  const view = content[outcome];
  const html = `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${view.title} · NileLink Stock</title>
<style>
  body{margin:0;background:#0f172a;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}
  .wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}
  .brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}
  .dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:${view.accent}22;border:1px solid ${view.accent}66}
  h1{font-size:20px;margin:0 0 8px;color:${view.accent}}
  p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}
  .ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}
  a.btn{display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px;font-size:14px;border:0;cursor:pointer}
</style></head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="brand">NileLink Stock</div>
      <div class="dot"></div>
      <h1>${view.title}</h1>
      <p>${view.message}</p>
      <p class="ar">${view.title === 'Email confirmed' || view.title === 'Already confirmed'
        ? 'تم تأكيد بريدك الإلكتروني. سيظهر مديرك الآن على أنك موثّق.'
        : 'انتهت صلاحية هذا الرابط أو أنه غير صالح. يرجى طلب رابط جديد من مديرك.'}</p>
      <p style="margin-top:20px"><a class="btn" href="/">Open NileLink Stock</a></p>
    </div>
  </div>
</body></html>`;
  return new Response(html, {
    status: outcome === 'ok' || outcome === 'already' ? 200 : 400,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    }
  });
}

/**
 * Two-step confirmation page. The link only renders a button, so mail security
 * products that pre-fetch links cannot consume the token.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function employeeVerificationConfirmPage(token: string): Response {
  const html = `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirm your work email · NileLink Stock</title>
<style>
  body{margin:0;background:#0f172a;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}
  .wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}
  .brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}
  .dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:#f59e0b22;border:1px solid #f59e0b66}
  h1{font-size:20px;margin:0 0 8px;color:#f59e0b}
  p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}
  .ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}
  button{background:#f59e0b;color:#0f172a;font-weight:700;border:0;border-radius:12px;padding:14px 26px;font-size:15px;cursor:pointer;min-height:48px}
  a{display:inline-block;background:#1e293b;color:#e2e8f0;font-weight:600;text-decoration:none;padding:14px 22px;border-radius:12px;font-size:14px;border:1px solid #334155;min-height:48px;line-height:18px}
</style></head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="brand">NileLink Stock</div>
      <div class="dot"></div>
      <h1>Confirm your work email</h1>
      <p>Press the button to confirm that this email address belongs to you. Your manager will be notified automatically.</p>
      <p class="ar">اضغط الزر لتأكيد أن هذا البريد الإلكتروني يخصك. سيتم إشعار مديرك تلقائياً.</p>
      <form method="post" action="/api/workforce/verify-email" style="margin-top:20px">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <button type="submit">Confirm my email</button>
      </form>
      <p style="margin-top:16px"><a href="/">Open NileLink Stock</a></p>
    </div>
  </div>
</body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    }
  });
}
