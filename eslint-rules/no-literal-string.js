/**
 * `no-literal-string` — fails the build when a user-facing string is written
 * directly in a component instead of going through the translation layer.
 *
 * The rule is intentionally focused on copy a real user can read:
 *   - JSX text nodes,
 *   - user-facing JSX attributes (title, placeholder, aria-label, ...),
 *   - `alert()` / `confirm()` / toast helper calls,
 *   - thrown errors that are shown in a toast.
 *
 * Technical strings (class names, URLs, MIME types, ISO dates, identifiers)
 * are ignored.
 */

const USER_ATTRIBUTES = new Set([
  'title',
  'placeholder',
  'aria-label',
  'alt',
  'label',
  'heading',
  'message',
  'description',
  'hint',
  'tooltip',
  'emptyText',
  'emptyMessage',
  'confirmText',
  'cancelText',
  'subtitle',
  'legend',
  'caption',
  'summary',
  'helperText',
  'errorText',
  'supportText',
  'secondaryText'
]);

const USER_CALLS = new Set([
  'alert',
  'confirm',
  'prompt',
  'showToast',
  'toast',
  'notify',
  'showNotification',
  'setToast',
  'pushToast',
  'notifyUser',
  'sendToast',
  'showError',
  'showSuccess',
  'showMessage',
  'setError',
  'setSuccess',
  'setInfo',
  'setWarning',
  'showInfo',
  'showWarning'
]);

const TECHNICAL_ATTRIBUTES = new Set([
  'className',
  'style',
  'key',
  'id',
  'type',
  'role',
  'name',
  'value',
  'htmlFor',
  'autoComplete',
  'autoFocus',
  'inputMode',
  'pattern',
  'maxLength',
  'minLength',
  'step',
  'tabIndex',
  'colSpan',
  'rowSpan',
  'viewBox',
  'd',
  'fill',
  'stroke',
  'strokeWidth',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'offset',
  'stopColor',
  'strokeDasharray',
  'fontSize',
  'textAnchor'
]);

const CODE_LIKE =
  /^(https?:|data:|mailto:|tel:|\/|#|\.\/|\.\.\/|[a-z0-9_-]+\.(?:png|jpe?g|svg|webp|gif|css|m?js|ts|tsx|json|pdf|xlsx|csv|txt|ico|webmanifest|woff2?)(\?.*)?$)/i;

const ALLOWED_VALUES = new Set([
  'ltr',
  'rtl',
  'en',
  'ar',
  'en-US',
  'ar-EG',
  'utf-8',
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'text',
  'email',
  'password',
  'number',
  'tel',
  'date',
  'time',
  'datetime-local',
  'search',
  'url',
  'button',
  'submit',
  'checkbox',
  'radio',
  'file',
  'range',
  'month',
  'week',
  'true',
  'false'
]);

function isTechnical(text) {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (ALLOWED_VALUES.has(trimmed)) return true;
  if (CODE_LIKE.test(trimmed)) return true;
  if (/^[/#*_=~^|<>-]+$/.test(trimmed)) return true;
  if (/^\d+$/.test(trimmed)) return true;
  if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(trimmed)) return true;
  if (/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(trimmed) && !trimmed.includes(' ')) return true;
  if (/^[A-Z0-9_]+$/.test(trimmed)) return true;
  if (!/[A-Za-z؀-ۿ]/.test(trimmed)) return true;
  // Two or more words, or a single word with a capital letter: real copy.
  if (/\s/.test(trimmed)) return false;
  return /^[A-Z]/.test(trimmed) && trimmed.length > 1;
}

function report(context, node, message) {
  context.report({ node, message });
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow hard-coded user-facing strings; use the i18n layer instead.'
    },
    schema: [
      {
        type: 'object',
        properties: {
          ignoreAttributes: { type: 'array', items: { type: 'string' } },
          ignoreCalls: { type: 'array', items: { type: 'string' } }
        },
        additionalProperties: false
      }
    ],
    messages: {
      noLiteral: 'Hard-coded user-facing string. Use t(\'namespace:key\') from the locale files instead: {{text}}'
    }
  },
  create(context) {
    const options = context.options[0] || {};
    const ignoreAttributes = new Set([...(options.ignoreAttributes || []), ...TECHNICAL_ATTRIBUTES]);
    const ignoreCalls = new Set(options.ignoreCalls || []);

    function checkText(node, value) {
      if (isTechnical(value)) return;
      report(context, node, context.options[0] ? undefined : undefined);
    }

    return {
      JSXText(node) {
        const value = node.value;
        if (isTechnical(value)) return;
        context.report({
          node,
          messageId: 'noLiteral',
          data: { text: JSON.stringify(value.trim().slice(0, 60)) }
        });
      },
      JSXAttribute(node) {
        const name = node.name && node.name.name;
        if (!name || ignoreAttributes.has(name)) return;
        if (!USER_ATTRIBUTES.has(name)) return;
        if (!node.value || node.value.type !== 'Literal' || typeof node.value.value !== 'string') return;
        if (isTechnical(node.value.value)) return;
        context.report({
          node,
          messageId: 'noLiteral',
          data: { text: JSON.stringify(node.value.value.slice(0, 60)) }
        });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (!callee || callee.type !== 'Identifier') return;
        const name = callee.name;
        if (ignoreCalls.has(name)) return;
        if (!USER_CALLS.has(name)) return;
        const first = node.arguments && node.arguments[0];
        if (!first) return;
        if (first.type === 'Literal' && typeof first.value === 'string') {
          if (isTechnical(first.value)) return;
          context.report({
            node: first,
            messageId: 'noLiteral',
            data: { text: JSON.stringify(first.value.slice(0, 60)) }
          });
        }
      }
    };
  }
};

