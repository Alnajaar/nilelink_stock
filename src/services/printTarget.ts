/**
 * One attribute on <html> decides which print root owns the page.
 *
 * The receipt and the Z-report each bring their own `@media print` block. If
 * both were mounted and both hid "everything except me", a print would show
 * whichever stylesheet won the cascade. Instead, a caller declares its target
 * here, each stylesheet only applies for its own target, and the attribute is
 * removed after the print dialog closes.
 */
export type PrintTarget = 'receipt' | 'zreport';

const ATTRIBUTE = 'printTarget';

export function printDocument(target: PrintTarget): void {
  const root = document.documentElement;
  const previous = root.dataset[ATTRIBUTE];
  root.dataset[ATTRIBUTE] = target;

  const cleanup = () => {
    if (previous) root.dataset[ATTRIBUTE] = previous;
    else delete root.dataset[ATTRIBUTE];
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  window.print();
  // `afterprint` is not fired reliably by every engine (Safari), so the
  // attribute is cleared on a timer as well.
  window.setTimeout(cleanup, 3_000);
}
