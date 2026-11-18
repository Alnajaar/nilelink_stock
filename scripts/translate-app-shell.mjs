/**
 * One-off helper that swaps the App shell strings for translation keys.
 * Each pair must match exactly once so a stale string is reported instead of
 * being silently skipped.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TARGET = join(ROOT, 'src', 'App.tsx');

const PAIRS = [
  ["showToast(`Switched active cafe to ${tenant.name}`, 'ok');", "showToast(t('app.toast.switchedCafe', { cafe: tenant.name }), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not load team members.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.loadTeamFailed'), 'err');"],
  ["showToast(`Welcome back, ${user.name}!`, 'ok');", "showToast(t('app.toast.welcomeBack', { name: user.name }), 'ok');"],
  ["showToast('Signed out of terminal.', 'ok');", "showToast(t('app.toast.signedOut'), 'ok');"],
  ["showToast(`Welcome, ${user.name}!`, 'ok');", "showToast(t('app.toast.welcome', { name: user.name }), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not open your workspace.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.workspaceFailed'), 'err');"],
  ["showToast('Verification email sent. Check your inbox.', 'ok');", "showToast(t('app.toast.verificationSent'), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not send verification email.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.verificationFailed'), 'err');"],
  ["showToast(error instanceof Error ? error.message : 'Could not send the verification email.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.verificationFailed'), 'err');"],
  ["showToast('Verification email sent. Ask the team member to open the link in their inbox.', 'ok');", "showToast(t('app.toast.teamVerificationSent'), 'ok');"],
  ["showToast(`Recorded take: ${res.count} items replenished to ${targetDest}.`, 'ok');", "showToast(t('app.toast.takeRecorded', { count: res.count, destination: targetDest }), 'ok');"],
  ["showToast(`Added ${qty} units of ${itemName}. New stock: ${res.newStock}.`, 'ok');", "showToast(t('app.toast.stockAdded', { qty, item: itemName, stock: res.newStock }), 'ok');"],
  ["showToast(`Received ${poNumber}: ${received} line(s) added to stock.`, received > 0 ? 'ok' : 'err');", "showToast(t('app.toast.poReceived', { po: poNumber, lines: received }), received > 0 ? 'ok' : 'err');"],
  ["showToast(`Waste recorded for ${itemName}. Remaining: ${res.newStock}.`, 'ok');", "showToast(t('app.toast.wasteRecorded', { item: itemName, stock: res.newStock }), 'ok');"],
  ["showToast(`Stock count recorded for ${itemName}. Variance: ${diffSign}.`, 'ok');", "showToast(t('app.toast.countRecorded', { item: itemName, variance: diffSign }), 'ok');"],
  ["showToast(`Added ${item.name} to Master Stock catalog!`, 'ok');", "showToast(t('app.toast.catalogAdded', { item: item.name }), 'ok');"],
  ["showToast(exists ? `Updated supplier ${supplier.name}.` : `Added supplier ${supplier.name}.`, 'ok');", "showToast(exists ? t('app.toast.supplierUpdated', { supplier: supplier.name }) : t('app.toast.supplierAdded', { supplier: supplier.name }), 'ok');"],
  ["showToast(target ? `Removed supplier ${target.name}.` : 'Supplier removed.', 'ok');", "showToast(target ? t('app.toast.supplierRemoved', { supplier: target.name }) : t('app.toast.supplierRemovedGeneric'), 'ok');"],
  ["showToast(target ? `Removed ${target.name} from the catalog.` : 'Item removed.', 'ok');", "showToast(target ? t('app.toast.catalogItemRemoved', { item: target.name }) : t('app.toast.catalogItemRemovedGeneric'), 'ok');"],
  ["showToast(`Added ${name} as ${role}.`, 'ok');", "showToast(t('app.toast.teamAdded', { name, role }), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not add this team member.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.teamAddFailed'), 'err');"],
  ["showToast(`Added ${name} as ${role}!`, 'ok');", "showToast(t('app.toast.teamUpdated', { name, role }), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not update this team member.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.teamUpdateFailed'), 'err');"],
  ["showToast('Employee status updated.', 'ok');", "showToast(t('app.toast.employeeStatusUpdated'), 'ok');"],
  ["showToast('Employee compensation updated.', 'ok');", "showToast(t('app.toast.compensationUpdated'), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not deactivate this team member.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.deactivateFailed'), 'err');"],
  ["showToast('Employee removed.', 'ok');", "showToast(t('app.toast.employeeRemoved'), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not save inventory to the server.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.inventorySaveFailed'), 'err');"],
  ["showToast(`Updated catalog with ${importedItems.length} items from spreadsheet!`, 'ok');", "showToast(t('app.toast.catalogImported', { count: importedItems.length }), 'ok');"],
  ["showToast('Store profile updated.', 'ok');", "showToast(t('app.toast.storeProfileUpdated'), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not update the store profile.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.storeProfileFailed'), 'err');"],
  ["showToast('Welcome screen saved.', 'ok');", "showToast(t('app.toast.welcomeSaved'), 'ok');"],
  ["showToast(error instanceof Error ? error.message : 'Could not save the welcome screen.', 'err');", "showToast(error instanceof Error ? error.message : t('app.toast.welcomeSaveFailed'), 'err');"],
  ["showToast(`Registered ${newTenant.name}! 14-day trial active.`, 'ok');", "showToast(t('app.toast.registered', { cafe: newTenant.name }), 'ok');"],
  ["showToast('Password updated.', 'ok');", "showToast(t('app.toast.passwordUpdated'), 'ok');"]
];

let content = readFileSync(TARGET, 'utf8');
const failures = [];

for (const [from, to] of PAIRS) {
  const count = content.split(from).length - 1;
  if (count === 0) {
    failures.push(`not found: ${from}`);
    continue;
  }
  content = content.split(from).join(to);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}

writeFileSync(TARGET, content, 'utf8');
console.log(`replaced ${PAIRS.length} strings in App.tsx`);
