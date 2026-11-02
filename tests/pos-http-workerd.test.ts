/**
 * The POS HTTP scenario against `wrangler pages dev` and a real D1 database.
 *
 * Started by `npm run test:http:workerd`, which applies the migrations, seeds
 * the miniflare SQLite file, boots the worker and sets POS_HTTP_BASE_URL. Run
 * on its own without that environment it skips, so `npm test` stays offline.
 */
import test from 'node:test';
import { createTarget, hasExternalTarget } from './pos-http-target';
import { runPosScenario } from './pos-http-scenario';

test('POS over real HTTP on workerd + D1: the full scenario', async t => {
  if (!hasExternalTarget()) {
    t.skip('POS_HTTP_BASE_URL is not set; run `npm run test:http:workerd`');
    return;
  }
  const target = await createTarget();
  t.after(async () => { await target.close(); });
  await runPosScenario(target);
});
