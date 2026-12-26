// No network. Exercise the production controller, including submit and change handlers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../payroll-management.js', import.meta.url), 'utf8');
const fields = new Map(), handlers = new Map(), writes = [];
function $(selector) {
  if (!fields.has(selector)) fields.set(selector, {
    id: selector.slice(1), dataset: {}, value: '', textContent: '', hidden: false,
    querySelectorAll: () => [], closest: id => id === '#payrollPanel' ? $('#payrollPanel') : null,
    reset() {}, setAttribute() {}
  });
  return fields.get(selector);
}
const history = { state: {}, replaceState(next) { this.state = next; } };
const window = { crypto: webcrypto, history };
const document = { addEventListener: (type, handler) => handlers.set(type, handler) };
vm.runInNewContext(source, { window, document });
const workspace = {
  current_role: 'owner', can_manage: true, ledger_enabled: true,
  members: [{ id: 'a', display_name: 'A' }, { id: 'b', display_name: 'B' }],
  payment_accounts: [{ id: 'bank', name: 'Bank A', account_type: 'bank' }],
  periods: [{ id: 'month', status: 'approved', starts_on: '2026-01-01', ends_on: '2026-01-31' }],
  accruals: [{ id: 'group', period_id: 'month', transaction_id: 'tx', amount_minor: 200000 }],
  debts: ['a', 'b'].map(performer_id => ({
    performer_id, accrual_source_id: 'group', period_id: 'month', original_minor: 100000, debt_minor: 100000
  })),
  advances: [
    { id: 'open', transaction_id: 'x', performer_id: 'a', remaining_minor: 10000, amount_minor: 10000 },
    { id: 'closed', transaction_id: 'y', performer_id: 'b', remaining_minor: 500000, amount_minor: 500000,
      cash_or_bank_account_id: 'bank', reversed: true }
  ],
  audit: [{ action: 'payroll_financial_transaction_reversed', details: { reversal_of: 'y', reason: 'Correction' } }],
  items: Array.from({ length: 241 }, (_, i) => ({
    booking_date: '2026-01-01', performer_id: 'a', service_name: 'Row ' + i, payroll_rub: 40
  }))
};
const controller = window.MinutaPayroll.createController({
  $, escapeHtml: String, notify() {}, requireWrites: () => true, applyWriteAvailability() {},
  getCurrentUser: () => ({ id: 'owner' }), getSessionGeneration: () => 1, sessionIsCurrent: () => true,
  db: { async rpc(name, args) {
    if (name === 'get_minuta_payroll_ledger_workspace_v136') {
      return { data: { ...workspace, organization_id: args.p_organization }, error: null };
    }
    writes.push({ name, args });
    return { data: null, error: { code: '22023', message: 'invalid_payroll_advance_offset' } };
  } }
});
controller.bind();
const submit = name => handlers.get('submit')({
  target: $('#payroll' + name + 'Form'), submitter: $('#submit'), preventDefault() {}
});
$('#payrollStartDate').value = '2026-01-01';
$('#payrollEndDate').value = '2026-01-31';
await controller.setOrganization({ id: 'one' });
assert.equal($('#payrollAdvanceTotal').textContent.replace(/\D/g, ''), '100');
assert.match($('#payrollAuditList').innerHTML, /Bank A/);
assert.match($('#payrollAuditList').innerHTML, /Correction/);
assert.equal($('#payrollAuditCount').textContent, '3');
assert.deepEqual([...$('#payrollItemsList').innerHTML.matchAll(/Row (\d+)/g)].map(m => +m[1]),
  Array.from({ length: 241 }, (_, i) => i));

$('#payrollOffsetAdvance').value = 'open';
$('#payrollOffsetDebt').value = 'group|b';
$('#payrollOffsetAmount').value = '100';
await submit('Offset');
assert.equal(writes.length, 0, 'another employee in the same group must be rejected');
$('#payrollOffsetDebt').value = 'group|a';
await submit('Offset');
assert.equal(writes.length, 1);
assert.equal(writes.pop().args.p_amount_minor, 10000);

for (const value of ['100000', '100000 —', '-5 — 40', '100 — 45 — 50', '1.1 — 50', '5 — 0.123',
  '1 — 20\n1 — 21', '1000000001 — 10', '5 — 100.01']) {
  $('#payrollPlanTiers').value = value;
  await submit('Plan');
  assert.equal(writes.length, 0, value);
}
$('#payrollPlanTiers').value = '100 000 — 44,25\n0 = 0';
await submit('Plan');
assert.equal(writes.length, 1);
assert.deepEqual(structuredClone(writes.pop().args.p_tiers),
  [{ threshold_rub: 0, rate_bps: 0 }, { threshold_rub: 100000, rate_bps: 4425 }]);

$('#payrollEndDate').value = '2025-12-31';
assert.ok((await controller.load()).validation);
assert.equal($('#payrollWorkspace').hidden, false);
assert.equal(controller.payload, null);
$('#payrollEndDate').value = '2026-01-31';
assert.ok((await controller.load()).ok);
$('#payrollAdvanceAmount').value = '777';
$('#payrollAdjustmentReason').value = 'Private note';
const performer = $('#payrollAdvancePerformer');
performer.value = 'b';
performer.options = ['a', 'b'];
// Native selects start on their first option when innerHTML is replaced.
Object.defineProperty(performer, 'innerHTML', {
  set(html) { this.value = html.match(/<option value="([^"]*)"/)?.[1] || ''; }
});
$('#payrollWorkspace').getElementsByTagName = tag => tag === 'select' ? [performer] : [];
await controller.load();
assert.equal(performer.value, 'b', 'same organization retains the selected employee');
await controller.setOrganization({ id: 'two' });
assert.equal(performer.value, 'a', 'another organization starts from its own list');
assert.equal($('#payrollAdvanceAmount').value, '');
assert.equal($('#payrollAdjustmentReason').value, '');
console.log('Payroll regression checks passed: offset, tiers, reversals, dates, context, history, detail order');
