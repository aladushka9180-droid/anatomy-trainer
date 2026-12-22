import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { jsonReply, yandexBookingEdgeFixture } from './yandex-booking-edge-fixture.mjs';

const partner = 'fixture-partner';
const secret = 'fixture-yandex-jwt-secret-with-at-least-32-bytes';
const companyId = 'company-fixture-1';
const phone = '+79990000001';
const otherPhone = '+79990000002';
const slotA = '2099-09-20T10:00:00+04:00';
const slotB = '2099-09-20T11:00:00+04:00';
const environment = {
  YANDEX_BOOKING_ENABLED: 'true',
  YANDEX_BOOKING_ENVIRONMENT: 'testing',
  YANDEX_BOOKING_PARTNER_NAME: partner,
  YANDEX_BOOKING_JWT_KEYS: JSON.stringify({ default: secret }),
  SUPABASE_URL: 'https://db.fixture.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role-key'
};

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(payload = {}) {
  const header = encode({ typ: 'JWT', alg: 'HS256' });
  const claims = encode({ sub: partner, ...payload });
  const signature = createHmac('sha256', secret).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${signature}`;
}
const bearer = token => ({ authorization: `Bearer ${token}` });
const rpcName = request => new URL(request.url).pathname.split('/').at(-1);
const clone = value => JSON.parse(JSON.stringify(value));

function lifecycleFixture() {
  const slots = [slotA, slotB];
  const bookings = new Map();
  const receipts = new Map();
  const writes = { create: 0, update: 0, cancel: 0 };
  const busy = (datetime, exceptId = null) => [...bookings.values()].some(booking =>
    booking.id !== exceptId && booking.status !== 'cancelled' && booking.datetime === datetime);
  const freeSlots = () => slots.filter(slot => !busy(slot));
  const replay = (requestKey, payloadSha256) => {
    const receipt = receipts.get(requestKey);
    if (!receipt) return null;
    return receipt.payloadSha256 === payloadSha256
      ? clone(receipt.response)
      : { ok: false, error: 'request_conflict' };
  };
  const remember = (requestKey, payloadSha256, response) => {
    receipts.set(requestKey, { payloadSha256, response: clone(response) });
  };

  const rpc = {
    consume_yandex_booking_rate_limit_v140: () => ({ ok: true, allowed: true }),
    get_yandex_booking_feed_v140: () => ({
      ok: true,
      companies: [{
        id: companyId,
        name: 'Fixture company',
        address: 'Fixture address',
        rubrics: ['beauty'],
        services: [{ id: 'service-1', title: 'Fixture massage', durationSeconds: 3600, resources: [{ id: 'resource-1' }] }]
      }],
      next_cursor: null
    }),
    get_yandex_booking_services_v140: () => ({
      ok: true,
      services: [{ id: 'service-1', title: 'Fixture massage', durationSeconds: 3600, resources: [{ id: 'resource-1' }] }]
    }),
    get_yandex_booking_resources_v140: () => ({
      ok: true,
      resources: [{ id: 'resource-1', title: 'Fixture specialist' }]
    }),
    get_yandex_booking_available_dates_v140: () => ({
      ok: true,
      dates: [...new Set(freeSlots().map(slot => slot.slice(0, 10)))]
    }),
    get_yandex_booking_available_time_slots_v140: () => ({ ok: true, slots: freeSlots() }),
    get_yandex_booking_special_conditions_v140: () => ({ ok: true, conditions: [] }),
    create_yandex_booking_v140: body => {
      const existing = replay(body.p_request_key, body.p_payload_sha256);
      if (existing) return existing;
      if (busy(body.p_datetime)) return { ok: false, error: 'slot_unavailable' };
      writes.create += 1;
      const booking = {
        id: `booking-fixture-${writes.create}`,
        status: 'new',
        serviceIds: body.p_service_ids,
        resourceId: body.p_resource_id,
        datetime: body.p_datetime
      };
      bookings.set(booking.id, booking);
      const response = { ok: true, booking };
      remember(body.p_request_key, body.p_payload_sha256, response);
      return clone(response);
    },
    get_yandex_booking_v140: body => bookings.has(body.p_booking_id)
      ? { ok: true, booking: clone(bookings.get(body.p_booking_id)) }
      : { ok: false, error: 'booking_not_found' },
    update_yandex_booking_v140: body => {
      const existing = replay(body.p_request_key, body.p_payload_sha256);
      if (existing) return existing;
      const current = bookings.get(body.p_booking_id);
      if (!current) return { ok: false, error: 'booking_not_found' };
      if (current.status === 'cancelled') return { ok: false, error: 'booking_unavailable' };
      if (body.p_datetime && busy(body.p_datetime, current.id)) return { ok: false, error: 'slot_unavailable' };
      writes.update += 1;
      const updated = {
        ...current,
        status: 'confirmed',
        datetime: body.p_datetime ?? current.datetime,
        comment: body.p_comment ?? current.comment ?? ''
      };
      bookings.set(updated.id, updated);
      const response = { ok: true, booking: updated };
      remember(body.p_request_key, body.p_payload_sha256, response);
      return clone(response);
    },
    cancel_yandex_booking_v140: body => {
      const existing = replay(body.p_request_key, body.p_payload_sha256);
      if (existing) return existing;
      const current = bookings.get(body.p_booking_id);
      if (!current) return { ok: false, error: 'booking_not_found' };
      writes.cancel += 1;
      const cancelled = { ...current, status: 'cancelled' };
      bookings.set(cancelled.id, cancelled);
      const response = { ok: true, booking: cancelled };
      remember(body.p_request_key, body.p_payload_sha256, response);
      return clone(response);
    }
  };

  const fixture = yandexBookingEdgeFixture({
    env: environment,
    fetch: async request => {
      assert.equal(new URL(request.url).hostname, 'db.fixture.invalid');
      const name = rpcName(request);
      assert.ok(Object.hasOwn(rpc, name), `Unexpected RPC ${name}`);
      return jsonReply(rpc[name](request.body));
    }
  });
  return { ...fixture, state: { bookings, receipts, writes } };
}

async function json(response, expectedStatus = 200) {
  assert.equal(response.status, expectedStatus);
  assert.match(response.headers.get('content-type') || '', /^application\/json\b/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

test('services, specialists and free time are visible before booking', async () => {
  const f = lifecycleFixture();
  const token = claims => bearer(jwt(claims));

  const feed = await json(await f.call({ path: '/v1/companies/feed', headers: token() }));
  assert.equal(feed.companies[0].id, companyId);
  assert.equal(feed.companies[0].services[0].title, 'Fixture massage');

  const services = await json(await f.call({
    path: `/v1/companies/${companyId}/services`, headers: token({ companyId })
  }));
  assert.deepEqual(services.services.map(item => item.id), ['service-1']);
  assert.equal(services.services[0].title, 'Fixture massage');

  const resources = await json(await f.call({
    path: `/v1/companies/${companyId}/resources`, headers: token({ companyId })
  }));
  assert.deepEqual(resources.resources.map(item => item.id), ['resource-1']);
  assert.equal(resources.resources[0].title, 'Fixture specialist');

  const dates = await json(await f.call({
    path: `/v1/companies/${companyId}/available_dates?serviceIds[]=service-1&from=2099-09-20&to=2099-09-20`,
    headers: token({ companyId })
  }));
  assert.deepEqual(dates.availableDates, [{ date: '2099-09-20' }]);

  const timeSlots = await json(await f.call({
    path: `/v1/companies/${companyId}/available_time_slots?serviceIds[]=service-1&date=2099-09-20`,
    headers: token({ companyId })
  }));
  assert.deepEqual(timeSlots.availableTimeSlots.map(item => item.datetime), [slotA, slotB]);

  const conditions = await json(await f.call({
    path: `/v1/companies/${companyId}/special_conditions?serviceIds[]=service-1&datetime=2099-09-20T10%3A00%3A00%2B04%3A00`,
    headers: token({ companyId })
  }));
  assert.deepEqual(conditions.specialConditions, []);
});

test('create, reschedule and cancel synchronize the schedule once and replay safely', async () => {
  const f = lifecycleFixture();
  const token = claims => bearer(jwt(claims));
  const createBody = {
    booking: {
      companyId,
      user: { name: 'Fixture', phone },
      appointment: { serviceIds: ['service-1'], resourceId: 'resource-1', datetime: slotA }
    }
  };
  const slotsPath = `/v1/companies/${companyId}/available_time_slots?serviceIds[]=service-1&date=2099-09-20`;

  const createdResponse = await f.call({
    path: '/v1/bookings',
    method: 'POST',
    body: createBody,
    headers: { ...token({ companyId, userPhone: phone }), 'idempotency-key': 'fixture-create-1' }
  });
  const created = await json(createdResponse);
  const bookingId = created.booking.id;
  assert.equal(created.booking.status, 'created');
  assert.equal(created.booking.datetime, slotA);
  assert.equal(f.state.writes.create, 1);
  assert.equal(f.state.bookings.size, 1);

  assert.deepEqual((await json(await f.call({ path: slotsPath, headers: token({ companyId }) }))).availableTimeSlots,
    [{ datetime: slotB }], 'booked slot is no longer offered');

  const createReplay = await json(await f.call({
    path: '/v1/bookings',
    method: 'POST',
    body: createBody,
    headers: { ...token({ companyId, userPhone: phone }), 'idempotency-key': 'fixture-create-1' }
  }));
  assert.deepEqual(createReplay, created, 'exact replay returns the original booking');
  assert.equal(f.state.writes.create, 1, 'replay does not create a second booking');
  assert.equal(f.state.bookings.size, 1);

  const createConflict = await json(await f.call({
    path: '/v1/bookings',
    method: 'POST',
    body: {
      booking: {
        companyId,
        user: { name: 'Fixture', phone },
        appointment: { serviceIds: ['service-1'], resourceId: 'resource-1', datetime: slotB }
      }
    },
    headers: { ...token({ companyId, userPhone: phone }), 'idempotency-key': 'fixture-create-1' }
  }), 409);
  assert.deepEqual(createConflict, { code: 'REQUEST_CONFLICT' });
  assert.equal(f.state.writes.create, 1);
  assert.equal(f.state.bookings.size, 1);

  const busyCreate = await json(await f.call({
    path: '/v1/bookings',
    method: 'POST',
    body: {
      booking: {
        companyId,
        user: { name: 'Second', phone: otherPhone },
        appointment: { serviceIds: ['service-1'], resourceId: 'resource-1', datetime: slotA }
      }
    },
    headers: { ...token({ companyId, userPhone: otherPhone }), 'idempotency-key': 'fixture-create-2' }
  }), 422);
  assert.deepEqual(busyCreate, { code: 'SLOT_UNAVAILABLE' });
  assert.equal(f.state.writes.create, 1);

  const updateBody = { companyId, datetime: slotB };
  const updated = await json(await f.call({
    path: `/v1/bookings/${bookingId}`,
    method: 'PUT',
    body: updateBody,
    headers: { ...token({ bookingId, companyId }), 'idempotency-key': 'fixture-update-1' }
  }));
  assert.equal(updated.booking.id, bookingId);
  assert.equal(updated.booking.datetime, slotB);
  assert.equal(updated.booking.status, 'confirmed');
  assert.equal(f.state.writes.update, 1);
  assert.deepEqual((await json(await f.call({ path: slotsPath, headers: token({ companyId }) }))).availableTimeSlots,
    [{ datetime: slotA }], 'reschedule frees the old slot and occupies the new one');

  const updateReplay = await json(await f.call({
    path: `/v1/bookings/${bookingId}`,
    method: 'PUT',
    body: updateBody,
    headers: { ...token({ bookingId, companyId }), 'idempotency-key': 'fixture-update-1' }
  }));
  assert.deepEqual(updateReplay, updated, 'exact reschedule replay returns the original result');
  assert.equal(f.state.writes.update, 1, 'replay does not update twice');

  const fetched = await json(await f.call({
    path: `/v1/bookings/${bookingId}`, headers: token({ bookingId })
  }));
  assert.equal(fetched.booking.datetime, slotB);

  assert.deepEqual(await json(await f.call({
    path: `/v1/bookings/${bookingId}`,
    method: 'DELETE',
    headers: { ...token({ bookingId }), 'idempotency-key': 'fixture-cancel-1' }
  })), {});
  assert.equal(f.state.writes.cancel, 1);

  assert.deepEqual(await json(await f.call({
    path: `/v1/bookings/${bookingId}`,
    method: 'DELETE',
    headers: { ...token({ bookingId }), 'idempotency-key': 'fixture-cancel-1' }
  })), {}, 'cancel replay stays idempotent');
  assert.equal(f.state.writes.cancel, 1, 'replay does not cancel twice');

  const cancelled = await json(await f.call({ path: `/v1/bookings/${bookingId}`, headers: token({ bookingId }) }));
  assert.equal(cancelled.booking.status, 'cancelled');
  assert.deepEqual((await json(await f.call({ path: slotsPath, headers: token({ companyId }) }))).availableTimeSlots,
    [{ datetime: slotA }, { datetime: slotB }], 'cancelled booking frees its slot');

  const secondResponse = await f.call({
    path: '/v1/bookings',
    method: 'POST',
    body: {
      booking: {
        companyId,
        user: { name: 'Second', phone: otherPhone },
        appointment: { serviceIds: ['service-1'], resourceId: 'resource-1', datetime: slotA }
      }
    },
    headers: { ...token({ companyId, userPhone: otherPhone }), 'idempotency-key': 'fixture-create-3' }
  });
  const second = await json(secondResponse);
  assert.notEqual(second.booking.id, bookingId);
  assert.equal(f.state.writes.create, 2);

  const secondCancelled = await json(await f.call({
    path: `/v1/bookings/${second.booking.id}`,
    method: 'PUT',
    body: { companyId, status: 'cancelled' },
    headers: { ...token({ bookingId: second.booking.id, companyId }), 'idempotency-key': 'fixture-cancel-2' }
  }));
  assert.equal(secondCancelled.booking.status, 'cancelled');
  assert.equal(f.state.writes.cancel, 2);
  assert.deepEqual((await json(await f.call({ path: slotsPath, headers: token({ companyId }) }))).availableTimeSlots,
    [{ datetime: slotA }, { datetime: slotB }]);

  assert.equal(/fixture-service-role-key|fixture-yandex-jwt-secret/.test(JSON.stringify(f.logs)), false);
});

console.log('Yandex booking v140 lifecycle synthetic checks: PASS');
