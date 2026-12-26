(function initMinutaProviderTestContour(global) {
  'use strict';

  const SCHEMA = 'minuta.provider-test-contour.v1';
  const PROVIDERS = Object.freeze(['dikidi', 'yclients']);
  const DIRECTIONS = Object.freeze(['outbound', 'inbound']);
  const ACTIONS = Object.freeze(['create', 'reschedule', 'cancel']);
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/;
  const SAFE_CODE = /^[a-z0-9_]{1,80}$/;
  const BOOKING_ID = 'synthetic-booking-1';
  const SLOTS = Object.freeze({
    base: Object.freeze({ startsAt: '2026-01-15T09:00:00.000Z', endsAt: '2026-01-15T10:00:00.000Z' }),
    moved: Object.freeze({ startsAt: '2026-01-16T11:00:00.000Z', endsAt: '2026-01-16T12:00:00.000Z' }),
  });
  const EVENT_TYPES = Object.freeze({
    create: 'booking.created',
    reschedule: 'booking.updated',
    cancel: 'booking.cancelled',
  });
  const MAX_RECEIPTS = 200;
  const MAX_EXCHANGES = 100;
  const MAX_ERRORS = 50;

  function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function isInstant(value) {
    if (typeof value !== 'string') return false;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
  }

  function isIdentifier(value) {
    return typeof value === 'string' && UUID.test(value);
  }

  function freezeState(state) {
    for (const item of state.receipts) Object.freeze(item);
    for (const item of state.exchanges) Object.freeze(item);
    for (const item of state.errors) Object.freeze(item);
    if (state.booking) Object.freeze(state.booking);
    Object.freeze(state.receipts);
    Object.freeze(state.exchanges);
    Object.freeze(state.errors);
    return Object.freeze(state);
  }

  function createTestContourState(input) {
    if (!isRecord(input)) throw new Error('contour_invalid_input');
    const { organizationId, connectionId, provider, accountId } = input;
    if (!isIdentifier(organizationId) || !isIdentifier(connectionId)
      || !PROVIDERS.includes(provider) || typeof accountId !== 'string'
      || !ACCOUNT_ID.test(accountId)) throw new Error('contour_invalid_input');
    return freezeState({
      schema: SCHEMA,
      organizationId,
      connectionId,
      provider,
      accountId,
      connected: false,
      version: 0,
      sequence: 0,
      booking: null,
      receipts: [],
      exchanges: [],
      errors: [],
      lastSuccessAt: null,
    });
  }

  function validBooking(value) {
    if (value === null) return true;
    if (!isRecord(value) || value.id !== BOOKING_ID
      || !['active', 'cancelled'].includes(value.status)
      || !isInstant(value.startsAt) || !isInstant(value.endsAt)
      || Date.parse(value.endsAt) <= Date.parse(value.startsAt)
      || !Number.isInteger(value.revision) || value.revision < 1) return false;
    if (value.status === 'active') {
      return (value.startsAt === SLOTS.base.startsAt && value.endsAt === SLOTS.base.endsAt)
        || (value.startsAt === SLOTS.moved.startsAt && value.endsAt === SLOTS.moved.endsAt);
    }
    return true;
  }

  function validReceipt(value) {
    return isRecord(value)
      && isIdentifier(value.key)
      && typeof value.fingerprint === 'string'
      && /^(outbound|inbound)\|(create|reschedule|cancel)$/.test(value.fingerprint)
      && ['outbound', 'inbound'].includes(value.direction)
      && ACTIONS.includes(value.action)
      && value.fingerprint === `${value.direction}|${value.action}`
      && Number.isInteger(value.resultVersion) && value.resultVersion >= 1
      && Number.isInteger(value.sequence) && value.sequence >= 1;
  }

  function validExchange(value) {
    return isRecord(value)
      && Number.isInteger(value.sequence) && value.sequence >= 1
      && DIRECTIONS.includes(value.direction)
      && ACTIONS.includes(value.action)
      && value.eventType === EVENT_TYPES[value.action]
      && ['active', 'cancelled'].includes(value.bookingStatus)
      && isInstant(value.startsAt) && isInstant(value.endsAt)
      && Date.parse(value.endsAt) > Date.parse(value.startsAt)
      && isInstant(value.occurredAt)
      && Number.isInteger(value.resultingVersion) && value.resultingVersion >= 1;
  }

  function validError(value) {
    return isRecord(value)
      && Number.isInteger(value.sequence) && value.sequence >= 1
      && typeof value.code === 'string' && SAFE_CODE.test(value.code)
      && DIRECTIONS.includes(value.direction)
      && ACTIONS.includes(value.action)
      && isInstant(value.occurredAt);
  }

  function validateTestContourState(value, expected) {
    if (!isRecord(value)) return false;
    if (value.schema !== SCHEMA
      || !isIdentifier(value.organizationId)
      || !isIdentifier(value.connectionId)
      || !PROVIDERS.includes(value.provider)
      || typeof value.accountId !== 'string' || !ACCOUNT_ID.test(value.accountId)
      || typeof value.connected !== 'boolean'
      || !Number.isInteger(value.version) || value.version < 0 || value.version > MAX_EXCHANGES + 10000
      || !Number.isInteger(value.sequence) || value.sequence < value.version || value.sequence > 1_000_000
      || !validBooking(value.booking)
      || !Array.isArray(value.receipts) || value.receipts.length > MAX_RECEIPTS
      || !Array.isArray(value.exchanges) || value.exchanges.length > MAX_EXCHANGES
      || !Array.isArray(value.errors) || value.errors.length > MAX_ERRORS
      || !(value.lastSuccessAt === null || isInstant(value.lastSuccessAt))) return false;
    if (expected && (value.organizationId !== expected.organizationId
      || value.connectionId !== expected.connectionId
      || value.provider !== expected.provider
      || value.accountId !== expected.accountId)) return false;
    const keys = new Set();
    for (const receipt of value.receipts) {
      if (!validReceipt(receipt) || keys.has(receipt.key)
        || receipt.resultVersion > value.version || receipt.sequence > value.sequence) return false;
      keys.add(receipt.key);
    }
    let previousExchange = 0;
    for (const exchange of value.exchanges) {
      if (!validExchange(exchange) || exchange.sequence <= previousExchange
        || exchange.sequence > value.sequence
        || exchange.resultingVersion > value.version) return false;
      previousExchange = exchange.sequence;
    }
    let previousError = 0;
    for (const error of value.errors) {
      if (!validError(error) || error.sequence <= previousError
        || error.sequence > value.sequence) return false;
      previousError = error.sequence;
    }
    return true;
  }

  function requireState(state) {
    if (!validateTestContourState(state)) throw new Error('contour_invalid_state');
    return state;
  }

  function validateCommand(command, keys) {
    if (!isRecord(command) || Object.keys(command).sort().join(',') !== keys.slice().sort().join(',')) {
      throw new Error('contour_invalid_command');
    }
    if (!DIRECTIONS.includes(command.direction) || !ACTIONS.includes(command.action)
      || !isIdentifier(command.idempotencyKey) || !isInstant(command.occurredAt)) {
      throw new Error('contour_invalid_command');
    }
    return command;
  }

  function appendError(state, code, direction, action, occurredAt) {
    const sequence = state.sequence + 1;
    const errors = [...state.errors, { sequence, code, direction, action, occurredAt }].slice(-MAX_ERRORS);
    return freezeState({ ...state, sequence, errors });
  }

  function setTestContourConnection(state, command) {
    requireState(state);
    if (!isRecord(command) || Object.keys(command).sort().join(',') !== 'connected,occurredAt'
      || typeof command.connected !== 'boolean' || !isInstant(command.occurredAt)) {
      throw new Error('contour_invalid_command');
    }
    if (state.connected === command.connected) return { ok: true, changed: false, state };
    return { ok: true, changed: true, state: freezeState({ ...state, connected: command.connected }) };
  }

  function applyTestContourCommand(state, command) {
    requireState(state);
    validateCommand(command, ['direction', 'action', 'idempotencyKey', 'occurredAt']);
    const { direction, action, idempotencyKey, occurredAt } = command;
    const fingerprint = `${direction}|${action}`;
    const receipt = state.receipts.find(item => item.key === idempotencyKey);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) {
        const next = appendError(state, 'contour_idempotency_conflict', direction, action, occurredAt);
        return { ok: false, replayed: false, code: 'contour_idempotency_conflict', state: next };
      }
      return {
        ok: true,
        replayed: true,
        code: 'contour_replayed',
        version: receipt.resultVersion,
        state,
      };
    }
    if (!state.connected) {
      return {
        ok: false,
        replayed: false,
        code: 'contour_disconnected',
        state: appendError(state, 'contour_disconnected', direction, action, occurredAt),
      };
    }
    const active = state.booking?.status === 'active';
    let nextBooking = null;
    if (action === 'create') {
      if (active) {
        return {
          ok: false,
          replayed: false,
          code: 'contour_invalid_transition',
          state: appendError(state, 'contour_invalid_transition', direction, action, occurredAt),
        };
      }
      nextBooking = {
        id: BOOKING_ID,
        status: 'active',
        startsAt: SLOTS.base.startsAt,
        endsAt: SLOTS.base.endsAt,
        revision: state.version + 1,
      };
    } else if (action === 'reschedule') {
      if (!active || state.booking.startsAt !== SLOTS.base.startsAt) {
        return {
          ok: false,
          replayed: false,
          code: 'contour_invalid_transition',
          state: appendError(state, 'contour_invalid_transition', direction, action, occurredAt),
        };
      }
      nextBooking = {
        ...state.booking,
        status: 'active',
        startsAt: SLOTS.moved.startsAt,
        endsAt: SLOTS.moved.endsAt,
        revision: state.version + 1,
      };
    } else {
      if (!active) {
        return {
          ok: false,
          replayed: false,
          code: 'contour_invalid_transition',
          state: appendError(state, 'contour_invalid_transition', direction, action, occurredAt),
        };
      }
      nextBooking = {
        ...state.booking,
        status: 'cancelled',
        revision: state.version + 1,
      };
    }
    const version = state.version + 1;
    const sequence = state.sequence + 1;
    const exchange = {
      sequence,
      direction,
      action,
      eventType: EVENT_TYPES[action],
      bookingStatus: nextBooking.status,
      startsAt: nextBooking.startsAt,
      endsAt: nextBooking.endsAt,
      occurredAt,
      resultingVersion: version,
    };
    const nextReceipt = {
      key: idempotencyKey,
      fingerprint,
      direction,
      action,
      resultVersion: version,
      sequence,
    };
    const lastSuccessAt = state.lastSuccessAt && Date.parse(state.lastSuccessAt) > Date.parse(occurredAt)
      ? state.lastSuccessAt
      : occurredAt;
    const nextState = freezeState({
      ...state,
      version,
      sequence,
      booking: nextBooking,
      receipts: [...state.receipts, nextReceipt].slice(-MAX_RECEIPTS),
      exchanges: [...state.exchanges, exchange].slice(-MAX_EXCHANGES),
      lastSuccessAt,
    });
    return { ok: true, replayed: false, code: 'contour_applied', version, state: nextState };
  }

  global.MinutaProviderTestContour = {
    SCHEMA,
    DIRECTIONS,
    ACTIONS,
    createTestContourState,
    validateTestContourState,
    setTestContourConnection,
    applyTestContourCommand,
  };
})(typeof window !== 'undefined' ? window : globalThis);
