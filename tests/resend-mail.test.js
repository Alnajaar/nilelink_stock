import assert from 'node:assert/strict';
import test from 'node:test';
import { sendMail, sendMailBatch } from '../functions/_lib/mail.js';

const env = {
  RESEND_API_KEY: 're_test_key',
  MAIL_FROM: 'NileLink <noreply@example.test>'
};

async function withFetch(fetchMock, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('sendMail uses the Resend endpoint and defaults the sender from the environment', async () => {
  await withFetch(async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer re_test_key');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), {
      to: ['buyer@example.test'],
      subject: 'Receipt',
      text: 'Thank you',
      from: env.MAIL_FROM
    });
    return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
  }, async () => {
    assert.deepEqual(await sendMail(env, {
      to: ['buyer@example.test'],
      subject: 'Receipt',
      text: 'Thank you'
    }), { id: 'email_123' });
  });
});

test('sendMail validates required fields', async () => {
  await assert.rejects(
    sendMail(env, { to: '', subject: 'Hello', text: 'Body' }),
    { message: 'mail_to_required' }
  );
  await assert.rejects(
    sendMail(env, { to: 'buyer@example.test', subject: '', text: 'Body' }),
    { message: 'mail_subject_required' }
  );
  await assert.rejects(
    sendMail(env, { to: 'buyer@example.test', subject: 'Hello' }),
    { message: 'mail_body_required' }
  );
});

test('sendMail exposes Resend HTTP status and error message', async () => {
  await withFetch(async () => new Response(JSON.stringify({
    statusCode: 422,
    name: 'validation_error',
    message: 'Invalid sender'
  }), { status: 422 }), async () => {
    await assert.rejects(
      sendMail(env, { to: 'buyer@example.test', subject: 'Hello', text: 'Body' }),
      error => error.status === 422 && error.message === 'Invalid sender'
    );
  });
});

test('sendMailBatch splits messages into requests of at most 100', async () => {
  const requestSizes = [];
  await withFetch(async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails/batch');
    const body = JSON.parse(options.body);
    requestSizes.push(body.length);
    assert.ok(body.every(message => message.from === env.MAIL_FROM));
    return new Response(JSON.stringify({ data: body.map((_, index) => ({ id: `email_${index}` })) }), {
      status: 200
    });
  }, async () => {
    const messages = Array.from({ length: 101 }, (_, index) => ({
      to: `buyer${index}@example.test`,
      subject: 'Hello',
      text: 'Body'
    }));
    const responses = await sendMailBatch(env, messages);
    assert.deepEqual(requestSizes, [100, 1]);
    assert.equal(responses.length, 2);
  });
});
