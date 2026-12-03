/**
 * AST scanner that finds every hard-coded, user-facing literal in the app.
 *
 * It understands JSX text nodes, JSX attributes, `alert`/`confirm` calls,
 * thrown errors, toast helpers and enum-style label maps, so the report only
 * contains strings a real user could actually read on screen.
 *
 * Usage: node --import tsx scripts/scan-hardcoded.ts [--json]
 */
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

/** JSX attributes whose value is rendered to the user. */
const USER_ATTRIBUTES = new Set([
  'title', 'placeholder', 'aria-label', 'alt', 'label', 'heading', 'message',
  'description', 'hint', 'tooltip', 'emptyText', 'emptyMessage', 'confirmText',
  'cancelText', 'subtitle', 'legend', 'caption', 'summary', 'text', 'helperText',
  'errorText', 'supportText', 'secondaryText', 'secondaryLabel', 'primaryLabel'
]);

/** Call expressions whose string argument is shown to the user. */
const USER_CALLS = new Set([
  'alert', 'confirm', 'prompt', 'showToast', 'toast', 'notify', 'showNotification',
  'setToast', 'pushToast', 'notifyUser', 'sendToast', 'showError', 'showSuccess',
  'showMessage', 'setError', 'setSuccess', 'setInfo', 'setWarning', 'showInfo',
  'showWarning', 'onError', 'onSuccess', 'reportError'
]);

/** Object property names that hold user-facing copy. */
const USER_OBJECT_KEYS = new Set([
  'message', 'text', 'title', 'label', 'description', 'hint', 'placeholder',
  'heading', 'body', 'bodyText', 'detail', 'details', 'emptyText', 'emptyMessage',
  'helperText', 'errorText', 'note', 'notes', 'comment', 'summary', 'subtitle',
  'caption', 'legend', 'tooltip', 'reason', 'statusText', 'displayName',
  'ariaLabel', 'name', 'subject', 'footer', 'greeting', 'cta', 'buttonLabel',
  'sheetName', 'columnHeader', 'header', 'labelText', 'warning', 'error', 'info'
]);

/** Variable names that hold user-facing copy. */
const USER_VAR_NAMES = /^(message|text|title|label|description|hint|placeholder|heading|body|errorMessage|successMessage|confirmText|cancelText|emptyText|toastMessage|subtitle|caption|tooltip|helperText|reason|statusLabel|displayName|sheetName|statusText|warningText|infoText|ariaLabel)$/i;

const CODE_LIKE = /^(https?:|data:|\/|#|[a-z0-9_-]+\.(?:png|jpg|jpeg|svg|webp|gif|css|js|ts|tsx|json|pdf|xlsx|csv|txt|ico|webmanifest|woff2?)$)/i;

const WHITELIST_VALUES = new Set([
  'EN', 'AR', 'en', 'ar', 'en-US', 'ar-EG', 'ltr', 'rtl', 'utf-8', 'UTF-8',
  'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS',
  'application/json', 'application/pdf', 'text/csv', 'text/plain',
  'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff', 'platform_admin',
  'ACTIVE', 'EXPIRED', 'TRIAL', 'SUSPENDED', 'CANCELLED',
  'UTC', 'GMT', 'ISO', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'CAD', 'AUD', 'EGP',
  'kg', 'g', 'L', 'ml', 'pcs', 'box', 'pack', 'bag', 'bottle', 'can', 'carton',
  'PWA', 'PDF', 'CSV', 'XLSX', 'SKU', 'AI', 'API', 'PIN', 'QR'
]);

interface Finding {
  file: string;
  line: number;
  column: number;
  kind: string;
  text: string;
}

const findings: Finding[] = [];

function isLikelyUserText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (WHITELIST_VALUES.has(trimmed)) return false;
  if (CODE_LIKE.test(trimmed)) return false;
  if (/^[/#*_=~^-]+$/.test(trimmed)) return false;
  if (/^\d+$/.test(trimmed)) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return false;
  if (/^[a-z0-9_-]+$/.test(trimmed) && trimmed.length < 24) return false;
  if (/^[A-Z_]+$/.test(trimmed)) return false;
  if (!/[A-Za-z\u0600-\u06FF]/.test(trimmed)) return false;
  return true;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (['.tsx', '.ts'].includes(extname(full))) out.push(full);
  }
  return out;
}

function walkAll(dirs: string[]): string[] {
  const out: string[] = [];
  for (const dir of dirs) {
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    out.push(...walk(dir));
  }
  return out;
}

function push(file: string, node: any, kind: string, text: string) {
  findings.push({
    file: relative(ROOT, file),
    line: node.loc?.start.line ?? 0,
    column: node.loc?.start.column ?? 0,
    kind,
    text: text.length > 200 ? `${text.slice(0, 197)}...` : text
  });
}

const targetDirs = process.argv.includes('--all')
  ? [SRC, join(ROOT, 'functions'), join(ROOT, 'shared'), join(ROOT, 'scripts'), join(ROOT, 'tests')]
  : [SRC];

for (const file of walkAll(targetDirs)) {
  const rel = relative(ROOT, file);
  if (rel.includes(join('i18n', 'dictionaries'))) continue;
  if (rel.includes(join('i18n', 'locales'))) continue;
  const sourceText = readFileSync(file, 'utf8');
  let ast: any;
  try {
    ast = parse(sourceText, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: true
    });
  } catch {
    continue;
  }

  const visit = (node: any, parent: any) => {
    if (!node || typeof node.type !== 'string') return;

    // 1. JSX text nodes
    if (node.type === 'JSXText') {
      const text = sourceText.slice(node.start, node.end);
      if (isLikelyUserText(text)) push(file, node, 'jsx-text', text);
    }

    // 2. JSX attribute string literals
    if (node.type === 'JSXAttribute' && node.value?.type === 'StringLiteral') {
      const name = node.name?.name;
      if (USER_ATTRIBUTES.has(name) && isLikelyUserText(node.value.value)) {
        push(file, node, `attr:${name}`, node.value.value);
      }
    }

    // 3. alert / confirm / toast helper calls
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && USER_CALLS.has(node.callee.name)) {
      for (const arg of node.arguments ?? []) {
        if (arg.type === 'StringLiteral' && isLikelyUserText(arg.value)) {
          push(file, arg, `call:${node.callee.name}`, arg.value);
        }
        if (arg.type === 'TemplateLiteral') {
          push(file, arg, `call:${node.callee.name}`, sourceText.slice(arg.start, arg.end));
        }
      }
    }

    // 4. thrown errors
    if (node.type === 'ThrowStatement') {
      const arg = node.argument;
      if (arg?.type === 'NewExpression' && arg.arguments?.length) {
        const first = arg.arguments[0];
        if (first.type === 'StringLiteral' && isLikelyUserText(first.value)) {
          push(file, first, 'throw', first.value);
        }
      }
    }

    // 5. object properties that hold copy
    if ((node.type === 'ObjectProperty' || node.type === 'Property') && node.key) {
      const key = node.key.name ?? node.key.value;
      if (typeof key === 'string' && USER_OBJECT_KEYS.has(key)) {
        const value = node.value;
        if (value?.type === 'StringLiteral' && isLikelyUserText(value.value)) {
          push(file, value, `obj:${key}`, value.value);
        }
        if (value?.type === 'TemplateLiteral') {
          push(file, value, `obj:${key}`, sourceText.slice(value.start, value.end));
        }
      }
    }

    // 6. variable declarations with obvious copy names
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      if (USER_VAR_NAMES.test(node.id.name)) {
        if (node.init.type === 'StringLiteral' && isLikelyUserText(node.init.value)) {
          push(file, node.init, `var:${node.id.name}`, node.init.value);
        }
        if (node.init.type === 'TemplateLiteral') {
          push(file, node.init, `var:${node.id.name}`, sourceText.slice(node.init.start, node.init.end));
        }
      }
    }

    // 7. JSX expression containers holding a raw string literal
    if (node.type === 'JSXExpressionContainer' && node.expression?.type === 'StringLiteral') {
      if (isLikelyUserText(node.expression.value)) {
        push(file, node.expression, 'jsx-expr', node.expression.value);
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item.type === 'string') visit(item, node);
        }
      } else if (child && typeof child.type === 'string') {
        visit(child, node);
      }
    }
  };

  visit(ast.program, null);
}

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

const byFile = new Map<string, Finding[]>();
for (const f of findings) {
  const list = byFile.get(f.file) ?? [];
  list.push(f);
  byFile.set(f.file, list);
}

if (process.argv.includes('--json')) {
  mkdirSync(join(ROOT, 'docs'), { recursive: true });
  writeFileSync(join(ROOT, 'docs', 'hardcoded-strings.json'), JSON.stringify(findings, null, 2));
}

for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n### ${file}  (${list.length})`);
  for (const f of list) {
    console.log(`  ${f.line}:${f.column} [${f.kind}] ${JSON.stringify(f.text)}`);
  }
}
console.log(`\nTOTAL: ${findings.length} findings in ${byFile.size} files`);
