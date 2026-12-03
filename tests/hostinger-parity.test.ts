import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { can, type Permission } from '../shared/permissions.ts';
import {
  getBusinessType,
  isBusinessTypeEnabled,
  isViewAllowedForBusinessType,
  type BusinessModule
} from '../src/businessTypes.ts';
import { DEFAULT_PUBLIC_SITE_CONTENT } from '../src/types/content.ts';

const root = process.cwd();

const cases = {
  can: [
    ['platform_admin', 'pos.refund'],
    ['owner', 'tenant.manage'],
    ['manager', 'pos.refund'],
    ['cashier', 'pos.sale'],
    ['cashier', 'pos.refund'],
    ['staff', 'stock.reports'],
    [null, 'stock.view']
  ] as Array<[string | null, Permission]>,
  views: [
    ['cashier', 'take'],
    ['cashier', 'pos'],
    ['staff', 'overview'],
    ['platform_admin', 'superadmin'],
    ['staff', 'audit']
  ] as Array<[string | null, string]>,
  businessViews: [
    ['supermarket', 'pos'],
    ['coffee_shop', 'pos'],
    ['restaurant', 'recipes'],
    ['supermarket', 'take']
  ] as Array<[string, string]>,
  normalize: [['cafe'], ['retail'], ['Coffee_Shop'], ['unknown-type']] as Array<[string]>,
  modules: [
    ['supermarket', 'pos'],
    ['coffee_shop', 'pos'],
    ['restaurant', 'recipes'],
    ['supermarket', 'suppliers']
  ] as Array<[string, string]>
};

const expected = {
  can: cases.can.map(([role, permission]) => can(role, permission)),
  views: cases.views.map(([role, view]) => {
    const permission = ({
      take: 'stock.take',
      pos: 'pos.sale',
      overview: 'stock.reports',
      superadmin: 'platform.manage',
      audit: 'stock.audit'
    } as Record<string, Parameters<typeof can>[1]>)[view];
    return permission ? can(role, permission) : false;
  }),
  businessViews: cases.businessViews.map(([businessType, view]) =>
    isViewAllowedForBusinessType(businessType, view)
  ),
  normalize: cases.normalize.map(([value]) => getBusinessType(value)),
  modules: cases.modules.map(([value, module]) => isBusinessTypeEnabled(value, module as BusinessModule))
};

test('generated PHP registries match TypeScript sources', (context) => {
  const php = process.env.PHP_BINARY || 'php';
  const code = String.raw`
$root = getenv('HOSTINGER_PARITY_ROOT');
require $root . '/hostinger/src/Security/Permissions.php';
require $root . '/hostinger/src/Security/ViewAllowList.php';
require $root . '/hostinger/src/BusinessType/Registry.php';

$cases = json_decode((string) getenv('HOSTINGER_PARITY_CASES'), true, 512, JSON_THROW_ON_ERROR);
$out = ['can' => [], 'views' => [], 'businessViews' => [], 'normalize' => [], 'modules' => []];

foreach ($cases['can'] as $case) {
    $out['can'][] = \NileLink\Security\Permissions::can($case[0], $case[1]);
}
foreach ($cases['views'] as $case) {
    $out['views'][] = \NileLink\Security\ViewAllowList::canAccessView($case[0], $case[1]);
}
foreach ($cases['businessViews'] as $case) {
    $out['businessViews'][] = \NileLink\Security\ViewAllowList::isViewAllowed($case[0], $case[1]);
}
foreach ($cases['normalize'] as $case) {
    $out['normalize'][] = \NileLink\BusinessType\Registry::normalize($case[0]);
}
foreach ($cases['modules'] as $case) {
    $out['modules'][] = \NileLink\BusinessType\Registry::isModuleEnabled($case[0], $case[1]);
}

echo json_encode($out, JSON_THROW_ON_ERROR);
`;

  const result = spawnSync(php, ['-r', code], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOSTINGER_PARITY_ROOT: root.replace(/\\/g, '/'),
      HOSTINGER_PARITY_CASES: JSON.stringify(cases)
    }
  });

  if (result.error) {
    context.skip('PHP CLI is not available; generated registry behavior was not executed.');
    return;
  }
  assert.equal(result.status, 0, result.stderr || 'PHP registry check failed.');

  const actual = JSON.parse(result.stdout || '{}') as typeof expected;
  assert.deepEqual(actual, expected);
});

test('Hostinger headers match public/_headers', () => {
  const cloudflareHeaders = readFileSync(resolve(root, 'public/_headers'), 'utf8');
  const htaccess = readFileSync(resolve(root, 'hostinger/.htaccess'), 'utf8');
  const phpHeaders = readFileSync(resolve(root, 'hostinger/src/Http/Headers.php'), 'utf8');

  const csp = cloudflareHeaders.match(/^ {2}Content-Security-Policy: (.+)$/m)?.[1];
  const permissionsPolicy = cloudflareHeaders.match(/^ {2}Permissions-Policy: (.+)$/m)?.[1];
  assert.ok(csp, 'public/_headers must define a Content-Security-Policy');
  assert.ok(permissionsPolicy, 'public/_headers must define a Permissions-Policy');

  assert.ok(htaccess.includes(`Header set Content-Security-Policy "${csp}"`));
  assert.ok(htaccess.includes(`Header set Permissions-Policy "${permissionsPolicy}"`));
  assert.ok(phpHeaders.includes(`public const CSP = "${csp}"`));
  assert.ok(phpHeaders.includes(`public const PERMISSIONS_POLICY = '${permissionsPolicy}'`));
});

test('Hostinger baseline site content matches the TypeScript default', () => {
  const sql = readFileSync(resolve(root, 'hostinger/sql/001_init_mysql.sql'), 'utf8');
  const match = sql.match(
    /INSERT INTO site_content[\s\S]*?VALUES \('landing',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'/
  );
  assert.ok(match, '001_init_mysql.sql must seed site_content');

  const published = JSON.parse(match[2].replace(/''/g, "'")) as typeof DEFAULT_PUBLIC_SITE_CONTENT;
  assert.deepEqual(published, DEFAULT_PUBLIC_SITE_CONTENT);
});
