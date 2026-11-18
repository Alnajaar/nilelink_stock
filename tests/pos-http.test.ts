/**
 * POS integration tests over real HTTP.
 *
 * By default they drive the production Cloudflare handler through a loopback
 * HTTP server backed by a migrated SQLite database — no mocked routes, no
 * hand-built Request objects. Set POS_HTTP_BASE_URL (see
 * `npm run test:http:workerd`) and the very same scenario runs against
 * `wrangler pages dev` and a real D1 database instead.
 */
import test from 'node:test';
import { createTarget, hasExternalTarget } from './pos-http-target';
import { runPosScenario } from './pos-http-scenario';

test('POS over real HTTP: discounts, replay, refunds, settings, cash drawer, immutability, lockout', async t => {
  if (hasExternalTarget()) {
    t.skip('POS_HTTP_BASE_URL is set; tests/pos-http-workerd.test.ts owns this run');
    return;
  }
  const target = await createTarget();
  t.after(async () => { await target.close(); });
  await runPosScenario(target);
});
