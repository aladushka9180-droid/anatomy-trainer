import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../provider-test-contour.js', import.meta.url), 'utf8');
const context = { window: {} };
vm.runInNewContext(source, context);
const contour = context.window.MinutaProviderTestContour;

const org = '10000000-0000-4000-8000-000000000001';
const connectionA = '10000000-0000-4000-8000-000000000002';
const connectionB = '10000000-0000-4000-8000-000000000003';
const keys = (index) => `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const at = (minute, second = 0) => `2026-02-01T10:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`;
const expected = {
  organizationId: org,
  connectionId: connectionA,
  provider: 'dikidi',
  accountId: 'synthetic-studio-a',
};
const command = (direction, action, index, occurredAt) => ({
  direction,
  action,
  idempotencyKey: keys(index),
  occurredAt,
});
const connected = () => {
  const initial = contour.createTestContourState(expected);
  return contour.setTestContourConnection(initial, { connected: true, occurredAt: at(0) }).state;
};

test('state starts disconnected, validates strictly and remains immutable', () => {
  const initial = contour.createTestContourState(expected);
  assert.equal(initial.schema, contour.SCHEMA);
  assert.equal(initial.connected, false);
  assert.equal(initial.version, 0);
  assert.equal(initial.lastSuccessAt, null);
  assert.equal(initial.booking, null);
  assert.deepEqual(JSON.parse(JSON.stringify(initial.exchanges)), []);
  assert.equal(contour.validateTestContourState(initial, expected), true);
  assert.equal(contour.validateTestContourState(initial, { ...expected, organizationId: connectionB }), false);
  assert.throws(() => { initial.connected = true; }, TypeError);
  assert.throws(() => contour.createTestContourState({ ...expected, provider: 'other' }), /contour_invalid_input/);
  assert.throws(() => contour.createTestContourState({ ...expected, accountId: '+79990000001' }), /contour_invalid_input/);
  assert.throws(() => contour.createTestContourState({ ...expected, connectionId: 'not-a-uuid' }), /contour_invalid_input/);
});

test('connect and disconnect are idempotent per exact connection and reject disconnected exchange', () => {
  const first = contour.createTestContourState(expected);
  const second = contour.createTestContourState({ ...expected, connectionId: connectionB, accountId: 'synthetic-studio-b' });
  const rejected = contour.applyTestContourCommand(first, command('outbound', 'create', 1, at(0, 1)));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'contour_disconnected');
  assert.equal(rejected.state.booking, null);
  assert.equal(rejected.state.version, 0);
  assert.equal(rejected.state.errors.at(-1).code, 'contour_disconnected');
  assert.equal(contour.validateTestContourState(rejected.state, expected), true);

  const on = contour.setTestContourConnection(first, { connected: true, occurredAt: at(0, 2) });
  assert.equal(on.changed, true);
  assert.equal(on.state.connected, true);
  const same = contour.setTestContourConnection(on.state, { connected: true, occurredAt: at(0, 3) });
  assert.equal(same.changed, false);
  assert.equal(same.state, on.state);

  const created = contour.applyTestContourCommand(on.state, command('outbound', 'create', 2, at(0, 4)));
  assert.equal(created.ok, true);
  assert.equal(created.state.connected, true);
  const off = contour.setTestContourConnection(created.state, { connected: false, occurredAt: at(0, 5) }).state;
  const afterDisconnect = contour.applyTestContourCommand(off, command('outbound', 'reschedule', 3, at(0, 6)));
  assert.equal(afterDisconnect.ok, false);
  assert.equal(afterDisconnect.code, 'contour_disconnected');
  assert.equal(afterDisconnect.state.version, created.state.version);
  assert.equal(afterDisconnect.state.exchanges.length, 1);
  assert.equal(afterDisconnect.state.booking.startsAt, created.state.booking.startsAt);
  assert.equal(afterDisconnect.state.errors.at(-1).code, 'contour_disconnected');
  assert.equal(second.connected, false, 'another connection/account is isolated');
  assert.equal(second.version, 0);
});

test('create, reschedule and cancel work in both directions on one synthetic mirror', () => {
  let state = connected();
  const steps = [
    ['outbound', 'create', 10, at(1), 'active', 'booking.created'],
    ['outbound', 'reschedule', 11, at(2), 'active', 'booking.updated'],
    ['outbound', 'cancel', 12, at(3), 'cancelled', 'booking.cancelled'],
    ['inbound', 'create', 13, at(4), 'active', 'booking.created'],
    ['inbound', 'reschedule', 14, at(5), 'active', 'booking.updated'],
    ['inbound', 'cancel', 15, at(6), 'cancelled', 'booking.cancelled'],
  ];
  for (const [direction, action, keyIndex, occurredAt, bookingStatus, eventType] of steps) {
    const before = state;
    const result = contour.applyTestContourCommand(state, command(direction, action, keyIndex, occurredAt));
    assert.equal(result.ok, true, `${direction} ${action}`);
    assert.equal(result.replayed, false);
    assert.equal(result.state.booking.status, bookingStatus);
    assert.equal(result.state.exchanges.at(-1).direction, direction);
    assert.equal(result.state.exchanges.at(-1).action, action);
    assert.equal(result.state.exchanges.at(-1).eventType, eventType);
    assert.equal(result.state.exchanges.at(-1).occurredAt, occurredAt);
    assert.equal(result.state.lastSuccessAt, occurredAt);
    assert.equal(result.state.version, before.version + 1);
    assert.equal(contour.validateTestContourState(result.state, expected), true);
    assert.equal(before.version, result.state.version - 1, 'previous snapshot is unchanged');
    state = result.state;
  }
  assert.equal(state.exchanges.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(state.exchanges)).map(item => item.direction), [
    'outbound', 'outbound', 'outbound', 'inbound', 'inbound', 'inbound',
  ]);
  assert.equal(state.booking.status, 'cancelled');
  assert.equal(state.booking.revision, state.version);
});

test('same key replays without a duplicate and changed payload conflicts safely', () => {
  let state = connected();
  const first = contour.applyTestContourCommand(state, command('inbound', 'create', 20, at(10)));
  assert.equal(first.ok, true);
  state = first.state;
  const replay = contour.applyTestContourCommand(state, command('inbound', 'create', 20, at(11)));
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.code, 'contour_replayed');
  assert.equal(replay.version, 1);
  assert.equal(replay.state.exchanges.length, 1);
  assert.equal(replay.state.version, 1);
  assert.equal(replay.state.lastSuccessAt, at(10));
  const conflict = contour.applyTestContourCommand(state, command('outbound', 'cancel', 20, at(12)));
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'contour_idempotency_conflict');
  assert.equal(conflict.state.version, 1);
  assert.equal(conflict.state.exchanges.length, 1);
  assert.equal(conflict.state.errors.at(-1).code, 'contour_idempotency_conflict');
  assert.equal(conflict.state.booking.status, 'active');
  assert.equal(contour.validateTestContourState(conflict.state, expected), true);
});

test('invalid transitions and repeated actions are rejected without moving or duplicating the booking', () => {
  let state = connected();
  const noBooking = contour.applyTestContourCommand(state, command('outbound', 'reschedule', 30, at(20)));
  assert.equal(noBooking.code, 'contour_invalid_transition');
  state = contour.applyTestContourCommand(state, command('outbound', 'create', 31, at(21))).state;
  state = contour.applyTestContourCommand(state, command('outbound', 'reschedule', 32, at(22))).state;
  const duplicateReschedule = contour.applyTestContourCommand(state, command('inbound', 'reschedule', 33, at(23)));
  assert.equal(duplicateReschedule.ok, false);
  assert.equal(duplicateReschedule.code, 'contour_invalid_transition');
  assert.equal(duplicateReschedule.state.version, state.version);
  assert.equal(duplicateReschedule.state.exchanges.length, state.exchanges.length);
  assert.equal(duplicateReschedule.state.booking.startsAt, state.booking.startsAt);
  const createActive = contour.applyTestContourCommand(state, command('inbound', 'create', 34, at(24)));
  assert.equal(createActive.code, 'contour_invalid_transition');
  state = contour.applyTestContourCommand(state, command('outbound', 'cancel', 35, at(25))).state;
  const duplicateCancel = contour.applyTestContourCommand(state, command('outbound', 'cancel', 36, at(26)));
  assert.equal(duplicateCancel.code, 'contour_invalid_transition');
  assert.equal(duplicateCancel.state.version, state.version);
  assert.equal(contour.validateTestContourState(duplicateCancel.state, expected), true);
});

test('last success time remains the latest successful exchange even for older timestamps', () => {
  let state = connected();
  state = contour.applyTestContourCommand(state, command('outbound', 'create', 40, at(30, 5))).state;
  state = contour.applyTestContourCommand(state, command('outbound', 'reschedule', 41, at(31, 5))).state;
  state = contour.applyTestContourCommand(state, command('outbound', 'cancel', 42, at(32, 5))).state;
  const latest = state.lastSuccessAt;
  assert.equal(latest, at(32, 5));
  const olderReplay = contour.applyTestContourCommand(state, command('inbound', 'create', 43, at(5)));
  assert.equal(olderReplay.ok, true);
  assert.equal(olderReplay.state.lastSuccessAt, latest);
  assert.equal(olderReplay.state.exchanges.at(-1).occurredAt, at(5));
});

test('invalid untrusted commands and tampered or contact-bearing states fail validation', () => {
  const state = connected();
  assert.throws(() => contour.applyTestContourCommand(state, { ...command('outbound', 'create', 50, at(40)), customerPhone: '+79990000001' }), /contour_invalid_command/);
  assert.throws(() => contour.applyTestContourCommand(state, { direction: 'outbound', action: 'delete', idempotencyKey: keys(51), occurredAt: at(40) }), /contour_invalid_command/);
  assert.throws(() => contour.applyTestContourCommand(state, { direction: 'outbound', action: 'create', idempotencyKey: 'bad', occurredAt: at(40) }), /contour_invalid_command/);
  assert.throws(() => contour.applyTestContourCommand(state, { direction: 'outbound', action: 'create', idempotencyKey: keys(52), occurredAt: '2026-02-01T10:00:00+03:00' }), /contour_invalid_command/);
  assert.throws(() => contour.applyTestContourCommand(state, { direction: 'outbound', action: 'create', idempotencyKey: keys(53), occurredAt: 'not-a-date' }), /contour_invalid_command/);
  assert.throws(() => contour.setTestContourConnection(state, { connected: 'yes', occurredAt: at(40) }), /contour_invalid_command/);
  assert.throws(() => contour.applyTestContourCommand({ ...state, schema: 'other' }, command('outbound', 'create', 54, at(40))), /contour_invalid_state/);

  const rejected = contour.applyTestContourCommand(state, command('outbound', 'reschedule', 55, at(41))).state;
  const tampered = JSON.parse(JSON.stringify(rejected));
  tampered.errors[0].code = '+79990000001';
  assert.equal(contour.validateTestContourState(tampered, expected), false);
  tampered.errors[0].code = 'provider_timeout';
  assert.equal(contour.validateTestContourState(tampered, expected), true);
  tampered.errors[0].code = 'provider_timeout<script>';
  assert.equal(contour.validateTestContourState(tampered, expected), false);
  const wrongConnection = JSON.parse(JSON.stringify(state));
  wrongConnection.connectionId = connectionB;
  assert.equal(contour.validateTestContourState(wrongConnection, expected), false);
  const duplicateReceipt = JSON.parse(JSON.stringify(contour.applyTestContourCommand(state, command('outbound', 'create', 56, at(42))).state));
  duplicateReceipt.receipts.push({ ...duplicateReceipt.receipts[0] });
  assert.equal(contour.validateTestContourState(duplicateReceipt, expected), false);
  assert.doesNotMatch(JSON.stringify(rejected), /7999|@|\+7|customer|phone|client/i);
});

test('journals stay bounded while state remains valid under repeated errors and exchanges', () => {
  let state = connected();
  for (let index = 0; index < 60; index += 1) {
    state = contour.applyTestContourCommand(state, command('outbound', 'reschedule', 60, at(45, index % 60))).state;
  }
  assert.equal(state.errors.length, 50);
  assert.equal(state.version, 0);
  assert.equal(state.sequence, 60);
  assert.equal(contour.validateTestContourState(state, expected), true);
  for (let index = 0; index < 75; index += 1) {
    for (const [step, action] of ['create', 'reschedule', 'cancel'].entries()) {
      const keyIndex = 1000 + index * 3 + step;
      const stamp = new Date(Date.UTC(2026, 1, 1, 10, 0, keyIndex)).toISOString();
      const result = contour.applyTestContourCommand(state, command('outbound', action, keyIndex, stamp));
      assert.equal(result.ok, true, `${action} ${index}`);
      state = result.state;
    }
  }
  assert.equal(state.version, 225);
  assert.equal(state.receipts.length, 200);
  assert.equal(state.exchanges.length, 100);
  assert.equal(contour.validateTestContourState(state, expected), true);
  assert.ok(JSON.stringify(state).length < 100_000);
});
