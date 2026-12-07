const RESEND_API_URL = 'https://api.resend.com';
const MAX_BATCH_SIZE = 100;

/**
 * @typedef {Object} MailMessage
 * @property {string} [from]
 * @property {string|string[]} to
 * @property {string} subject
 * @property {string} [html]
 * @property {string} [text]
 * @property {string|string[]} [reply_to]
 * @property {string|string[]} [cc]
 * @property {string|string[]} [bcc]
 * @property {unknown[]} [attachments]
 * @property {Record<string, string>} [headers]
 * @property {{name: string, value: string}[]} [tags]
 */

function prepareMessage(env, message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new TypeError('mail_message_invalid');
  }

  const recipients = Array.isArray(message.to) ? message.to : [message.to];
  if (!recipients.length || recipients.some(recipient =>
    typeof recipient !== 'string' || !recipient.trim()
  )) {
    throw new TypeError('mail_to_required');
  }
  if (typeof message.subject !== 'string' || !message.subject.trim()) {
    throw new TypeError('mail_subject_required');
  }
  if (![message.html, message.text].some(value =>
    typeof value === 'string' && value.length > 0
  )) {
    throw new TypeError('mail_body_required');
  }

  const from = typeof message.from === 'string' && message.from.trim()
    ? message.from.trim()
    : env.MAIL_FROM?.trim();
  if (!from) throw new TypeError('mail_from_required');

  return { ...message, from };
}

async function requestResend(env, path, body) {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) throw new Error('resend_api_key_not_configured');

  const response = await globalThis.fetch(`${RESEND_API_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const responseText = await response.text();
  let responseBody = null;
  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      if (response.ok) throw new Error('resend_invalid_json_response');
    }
  }

  if (!response.ok) {
    const message = typeof responseBody?.message === 'string'
      ? responseBody.message
      : `Resend request failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.statusCode = response.status;
    throw error;
  }

  if (!responseBody || typeof responseBody !== 'object') {
    throw new Error('resend_invalid_response');
  }
  return responseBody;
}

/**
 * @param {{RESEND_API_KEY?: string, MAIL_FROM?: string}} env
 * @param {MailMessage} message
 */
export async function sendMail(env, message) {
  return await requestResend(env, '/emails', prepareMessage(env, message));
}

/**
 * Sends messages sequentially in batches of at most 100. Returns one Resend
 * response per batch request.
 *
 * @param {{RESEND_API_KEY?: string, MAIL_FROM?: string}} env
 * @param {MailMessage[]} messages
 */
export async function sendMailBatch(env, messages) {
  if (!Array.isArray(messages)) throw new TypeError('mail_messages_required');

  const responses = [];
  for (let offset = 0; offset < messages.length; offset += MAX_BATCH_SIZE) {
    const batch = messages
      .slice(offset, offset + MAX_BATCH_SIZE)
      .map(message => prepareMessage(env, message));
    responses.push(await requestResend(env, '/emails/batch', batch));
  }
  return responses;
}
