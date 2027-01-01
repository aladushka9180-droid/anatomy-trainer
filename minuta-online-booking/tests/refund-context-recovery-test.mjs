#!/usr/bin/env node
// Controller context safety regressions. Original 18-case baseline was 5 PASS/13 RED.
// No same-intent lost-reply/new-key duplication; concurrent invokes below belong
// to explicitly different organizations, testing ownership of the new busy state.
// Executes actual controller, provider construction, full handleSession and actual
// organization callback. DOM/auth/bootstrap/transport are explicit local fixtures.
// Not native browser, actual JWT login, database, payment or deployment evidence.
// No invented controller session API: options come from actual provider wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

const controllerSource = readFileSync(new URL('../payment-management.js', import.meta.url), 'utf8');
const providerSource = readFileSync(new URL('../provider.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function between(start, end, includeEnd = false) {
  const from = providerSource.indexOf(start); assert.notEqual(from, -1, start);
  const to = providerSource.indexOf(end, from); assert.notEqual(to, -1, end);
  return providerSource.slice(from, to + (includeEnd ? end.length : 0));
}
function declaration(name) {
  const start = providerSource.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `Missing actual function: ${name}`);
  const lineEnd = providerSource.indexOf('\n', start);
  const end = providerSource.slice(start, lineEnd).endsWith('}')
    ? lineEnd
    : providerSource.indexOf('\n}', start) + 2;
  assert.ok(end > start, `Missing actual function end: ${name}`);
  return providerSource.slice(start, end);
}
const construction = between('const paymentController = ', 'paymentController.bind();', true);
const history = providerSource.includes('const openHistoryViews =') ? between('const openHistoryViews =','function openBookingSheet(id)') : '';
const loginHints = between('const providerRecentKey =', 'async function logout()');
const sessionFunction = declaration('dismissOfflineBookingCompletion') + '\n' + history + loginHints + between('async function handleSession(session) {', 'async function providerAccessAllowed(');
const orgBlock = between('onActiveOrganizationChange: organization => {', '\n  }\n});\norganizationController.bind();');
const orgCallback = `${orgBlock.slice('onActiveOrganizationChange: '.length)}\n  }`;
const lifecycleDeclarations = ['bookingSeriesCancellationRevision', 'bookingEditorRevision', 'bookingMetadataRevision', 'portfolioEditorRevision', 'clientBenefitLifecycleController', 'clientProfileDetailsState', 'clientBlockRoleAllowed'].map(name => {
  const declaration = providerSource.match(new RegExp(`^let ${name} = [^;]+;`, 'm'))?.[0];
  assert.ok(declaration, `Missing actual lifecycle declaration: ${name}`);
  return declaration;
}).join('\n');
const scheduleNameDeclarations = ['serviceScheduleNames', 'serviceScheduleNamesUpdatedAt', 'serviceScheduleNamesPending'].map(name => {
  const declarationSource = providerSource.match(new RegExp(`^let ${name} = [^;]+;`, 'm'))?.[0];
  assert.ok(declarationSource, `Missing actual service schedule name declaration: ${name}`);
  return declarationSource;
}).join('\n');
const scheduleNameFunctions = ['serviceScheduleNamesStorageKey', 'normalizeServiceScheduleNames', 'restoreServiceScheduleNames', 'persistLocalServiceScheduleNames']
  .map(declaration)
  .join('\n');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actorA = id(1), actorB = id(2), orgA = id(10), orgB = id(11), attemptA = id(20), attemptB = id(21);
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const expectedOptions = ['$', 'db', 'escapeHtml', 'notify', 'refreshNavigation', 'requireWrites'];

async function harness({ digestTicks = 0, initialEnabled = true } = {}) {
  const refundStorage = new Map();
  const elements = new Map(), handlers = new Map(), windowHandlers = new Map();
  const rpcCalls = [], invokeCalls = [], notifications = [], resetEvents = [], deviceClears = [];
  let formResets = 0, navigationRenders = 0, optionsKeys, nextUuid = 100;
  const invocations = [], invocationStarts = [], submissions = [], loadQueue = [], settingsQueue = [];
  function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }
  const controlIds = ['#paymentRefundAttempt', '#paymentRefundAmount', '#paymentRefundReason', '#refundSubmit', '#reloadPaymentProvider'];
  function $(selector) {
    if (!elements.has(selector)) {
      let markup = '', value = '', optionIds = [];
      const element = {
        id: selector.slice(1), hidden: false, disabled: false, checked: false, textContent: '', dataset: {}, max: '',
        classList: { contains: token => selector === '#clientsLayout' && token === 'clients-layout' },
        get value() { return value; },
        set value(next) { value = selector === '#paymentRefundAttempt' && !optionIds.includes(String(next)) ? '' : String(next); },
        get innerHTML() { return markup; },
        set innerHTML(next) {
          markup = String(next);
          if (selector === '#paymentRefundAttempt') {
            optionIds = [...markup.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
            value = optionIds[0] || ''; // Browser select default after options replacement.
          }
        },
        querySelector: () => null,
        querySelectorAll: () => controlIds.map($),
        replaceChildren() { this.innerHTML = ''; this.textContent = ''; },
        addEventListener(name, callback) { handlers.set(`${selector}:${name}`, callback); },
        reset() {
          assert.equal(selector, '#paymentRefundForm'); formResets += 1;
          $('#paymentRefundAmount').value = ''; $('#paymentRefundReason').value = '';
          const select = $('#paymentRefundAttempt');
          select.value = /<option value="([^"]+)"/.exec(select.innerHTML)?.[1] || '';
        },
      };
      // The synthetic actors have IDs only. Their login forms and empty hint
      // list must not be counted as resets of the refund form.
      if (selector === '#loginForm' || selector === '#providerPhoneLoginForm' || selector === '#dayOffForm') element.reset = noOp;
      if (selector === '#providerRecentLogins') Object.assign(element, {
        parentElement: { hidden: true }, childElementCount: 0, replaceChildren: noOp
      });
      if (selector === '#priceListDialog') Object.assign(element, {
        open: false, close() { this.open = false; },
      });
      elements.set(selector, element);
    }
    return elements.get(selector);
  }
  const noOp = () => {};
  const controllerStub = () => ({ reset() {}, setOrganization() {}, refreshAvailability: async () => {} });
  const ctx = {
    $, $$: () => [], Map, Set, Promise, Date, Intl,
    providerFourController:null,currentUser: { id: actorA }, sessionGeneration: 1, providerSessionTrust:'verified', activeClientOrganizationId: '',
    displayPreferencesSaveRevision: 0, displayPreferencesSaveTimer: null, synchronizationRetryTimer: null,
    notificationTimer: null, bookingsChannel: null, recoveryMode: false, bookingCreationReady: true,
    providerLoginCodeRequested: false, resetProviderPhoneLogin: noOp, clearFormError: noOp, closeProviderMobileMore: noOp,
    DEFAULT_DISPLAY_PREFERENCES: {}, DEFAULT_TELEGRAM_CLIENT_SETTINGS: {},
    providerCacheMaintenance: Promise.resolve(), ownServices: [], allBookings: [],
    providerBookingViewRevisions: new Map(), updateServiceCatalogState:noOp, maskAuthPasswords:noOp,
    bookingOutcomes: new Map(), bookingSessionItems: new Map(), bookingColors: new Map(), clientNotes: new Map(),
    navigator: { onLine: true }, writesAllowed: true,
    setTimeout: noOp, clearTimeout: noOp, setInterval: () => 1, clearInterval: noOp,
    CustomEvent: class { constructor(type) { this.type = type; } },
    document: { addEventListener: (name, callback) => handlers.set(name, callback) },
    window: {
      crypto: { randomUUID: () => id(++nextUuid), subtle:{ digest:async (...args) => {
        for (let turn = 0; turn < digestTicks; turn++) await tick();
        return webcrypto.subtle.digest(...args);
      } } },
      localStorage:{getItem:key=>refundStorage.get(key)??null,setItem:(key,value)=>refundStorage.set(key,value),removeItem:key=>refundStorage.delete(key)},
      confirm: () => true, scrollTo: noOp,
      addEventListener: (type, callback) => {
        if (!windowHandlers.has(type)) windowHandlers.set(type, []);
        windowHandlers.get(type).push(callback);
      },
      dispatchEvent(event) {
        resetEvents.push(event.type);
        for (const callback of windowHandlers.get(event.type) || []) callback(event);
      },
    },
    escapeHtml: value => String(value ?? ''),
    notify: message => notifications.push(message),
    refreshSectionNavigation: () => { navigationRenders += 1; },
    requireWrites: () => ctx.writesAllowed,
    sessionIsCurrent: (user, generation) => ctx.currentUser?.id === user && ctx.sessionGeneration === generation,
    setWritesAllowed: value => { ctx.writesAllowed = value; },
    setBookingCreationReady: value => { ctx.bookingCreationReady = value; },
    providerAccessAllowed: async () => true,
    clearProviderDeviceData: async (...args) => { deviceClears.push(clone(args)); },
    restoreDisplayPreferences: () => ({ pending: false }),
    hydrateCachedBookings: async () => null,
    hydrateOfflineBookingInputs: async () => {}, loadOfflineBookingQueue: async () => {},
    providerViewFromLocation: () => 'bookings',
    synchronizeProvider: async () => {
      // Explicit replacement data fixture, NOT actual synchronizeProvider internals.
      ctx.allBookings = [{ id: `booking-${ctx.currentUser.id}`, actor: ctx.currentUser.id }];
      ctx.bookingOutcomes = new Map([['current', { actor: ctx.currentUser.id }]]);
      ctx.bookingSessionItems = new Map([['current', { actor: ctx.currentUser.id }]]);
      ctx.writesAllowed = true;
    },
    resetVisits(){}, // Visitor panel projection is outside the refund fixture.
    resetClientCertificates(){}, certificateController:null, organizationFlowController: null,
    freeSlotsController: { invalidateScope() {} }, REPORT_DEMO_SLUG: 'fixture-demo',
  };
  ctx.localStorage = ctx.window.localStorage;
  for (const name of ['teamCalendarController', 'groupBookingsController', 'integrationController', 'notificationCenterController', 'providerFeedbackController', 'feedbackInboxController',
    'clientFieldsController', 'clientRecordsController', 'clientResultsController', 'clientImportController', 'organizationController', 'resourceController', 'shiftController',
    'payrollController', 'benefitController', 'loyaltyController', 'inventoryController', 'retentionController', 'orgPlanLicenseController',
    'batchBookingsController', 'bookingPolicyController', 'dataGovernanceController']) ctx[name] = controllerStub();
  for (const name of ['renderProviderVerification', 'resetReportSessionState', 'stopLiveUpdates', 'restoreTelegramClientSettings',
    'renderTelegramClientSettings', 'syncTgForm', 'renderProviderPhoneState', 'renderProviderSocialState', 'setAuthTabImmediate', 'showFormError',
    'finishProviderBoot', 'loadBookingColors', 'loadBookingNotes', 'loadLocalClientLabels', 'loadPendingClientNotes', 'restoreServiceDurationDefaults',
    'applyDisplayPreferences', 'renderDisplayPreferencesForm', 'queueDisplayPreferencesSync', 'updateScheduleSaveState',
    'renderNotifications', 'startTopbarClock', 'stopTopbarClock', 'showRecoveryReset', 'closeBookingSheet',
    'renderOfflineBookingQueue', 'setSyncState', 'renderTopbarDateTime', 'renderDateStrip', 'renderNotificationTemplates',
    'renderBookingPolicyForm', 'renderVisitorNotificationForm', 'loadClientAppearanceSettings', 'flushOfflineBookings', 'startLiveUpdates',
    'setProviderView', 'syncScheduleContextHistory', 'renderReportDataSourceControl', 'updateProviderClientLinks',
    'loadBookingSettings', 'renderWaitlist', 'loadWaitlist', 'prepareOrganizationFeatures', 'renderDaysOff']) ctx[name] = noOp;
  function payload(organization) {
    assert.ok([orgA, orgB].includes(organization));
    return { organization_id: organization, current_role: 'owner', settings: { enabled: true, environment: 'test' },
      recent_attempts: [{ environment:'test', id: organization === orgA ? attemptA : attemptB, status: 'succeeded', amount_minor: 10000,
        captured_amount_minor: 10000, refunded_amount_minor: 0, reserved_refund_amount_minor:0,
        refundable_amount_minor:10000, refund_in_progress:false, created_at: '2026-09-05T00:00:00Z' }] };
  }
  ctx.db = {
    rpc: async (name, params) => {
      assert.ok(['get_minuta_payment_workspace', 'set_minuta_yookassa_settings'].includes(name));
      rpcCalls.push({ name, params: clone(params), actor: ctx.currentUser?.id ?? null });
      if (name === 'set_minuta_yookassa_settings') return settingsQueue.shift()?.promise
        ?? { data: { organization_id:params.p_organization }, error: null };
      if (loadQueue.length) return loadQueue.shift().promise;
      return { data: payload(params.p_organization), error: null };
    },
    functions: { invoke: (name, params) => {
      assert.equal(name, 'yookassa-refund'); invokeCalls.push({ name, params: clone(params), actor: ctx.currentUser?.id ?? null });
      invocationStarts[invokeCalls.length - 1]?.resolve();
      const operation = deferred(); invocations.push(operation); return operation.promise;
    } },
    auth: { signOut: async () => {} },
    from: name => {
      assert.equal(name, 'performer_profiles');
      return { select: () => ({ eq: () => ({ single: async () => ({ data: { display_name: 'Fixture' } }) }) }) };
    },
  };
  ctx.TextEncoder = TextEncoder;
  const vm = createContext(ctx);
  runInContext(controllerSource, vm, { filename: 'actual-payment-management.js' });
  runInContext(['closeClientBlockConfirmation', 'clearClientBlockAccess'].map(declaration).join('\n'), vm, { filename: 'actual-client-block-helpers.js' });
  const actualCreate = ctx.window.MinutaPayments.createController;
  ctx.window.MinutaPayments.createController = options => {
    optionsKeys = Object.keys(options).sort(); return actualCreate(options);
  };
  runInContext(`${lifecycleDeclarations}\n${scheduleNameDeclarations}\n${scheduleNameFunctions}\n${declaration('syncProviderDisplayTimers')}\n${construction}\n${sessionFunction}\nvar onOrgChange = ${orgCallback};`, vm, { filename: 'actual-provider-excerpts.js' });
  const controller = runInContext('paymentController', vm);
  async function switchOrg(organization, role = 'owner') {
    ctx.onOrgChange({ id: organization, current_role: role, public_slug: `fixture-${organization}` });
    // Actual callback does not await setOrganization; drain its fulfilled mock RPC.
    await tick(); await tick();
  }
  if (!initialEnabled) {
    const initial = payload(orgA);
    initial.settings.enabled = false;
    deferLoad().resolve({data:initial});
  }
  await switchOrg(orgA);
  if (!initialEnabled) $('#paymentProviderEnabled').checked = true;
  async function session(user) { await ctx.handleSession(user ? { user: { id: user } } : null); await tick(); }
  function maps() { return { bookings: clone(ctx.allBookings), outcomes: clone([...ctx.bookingOutcomes]), sessions: clone([...ctx.bookingSessionItems]) }; }
  function ui() {
    return { panelHidden: $('#paymentProviderPanel').hidden, formHidden: $('#paymentRefundForm').hidden,
      amount: $('#paymentRefundAmount').value, reason: $('#paymentRefundReason').value,
      attempt: $('#paymentRefundAttempt').value, controls: controlIds.map(selector => [selector, $(selector).disabled]),
      attemptOptions: $('#paymentRefundAttempt').innerHTML,
      formResets, navigationRenders };
  }
  async function submit(organization = orgA, attempt = attemptA) {
    $('#paymentRefundAttempt').value = attempt;
    $('#paymentRefundAmount').value = '10.00'; $('#paymentRefundReason').value = 'Возврат из контекста A';
    const index = submissions.length;
    const started = deferred();
    invocationStarts.push(started);
    submissions.push(Promise.resolve(handlers.get('submit')({ target: $('#paymentRefundForm'), preventDefault() {} }))
      .then(() => null, error => ({ name: error.name, message: error.message })));
    // WebCrypto completes on a worker pool, not after a bounded number of event
    // loop turns. Wait for the actual invoke boundary before changing context.
    let deadline;
    try {
      await Promise.race([
        started.promise,
        submissions[index].then(result => { throw new Error(`Refund submit completed before invoke: ${JSON.stringify(result)}`); }),
        new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Timed out waiting for refund invoke')), 10000); })
      ]);
    } finally { clearTimeout(deadline); }
    assert.equal(invokeCalls.length, index + 1);
    assert.equal(invokeCalls[index].params.body.organization_id, organization);
    assert.equal(invokeCalls[index].params.body.attempt_id, attempt);
  }
  async function settle(kind, index = 0) {
    if (kind === 'success') invocations[index].resolve({ data: { ok: true, refund_id: id(90 + index), status: 'succeeded', amount_minor: 1000 }, error: null });
    else if (kind === 'error') invocations[index].resolve({ data: null, error: { name: 'FunctionsFetchError', message: 'Failed to send a request to the Edge Function' } });
    else invocations[index].reject(new Error('defensive_unexpected_invoke_rejection'));
    const escaped = await submissions[index]; await tick(); return escaped;
  }
  function deferLoad() { const operation = deferred(); loadQueue.push(operation); return operation; }
  function deferSettings() { const operation = deferred(); settingsQueue.push(operation); return operation; }
  return { ctx, optionsKeys, invokeCalls, rpcCalls, notifications, resetEvents, deviceClears,
    ui, maps, submit, settle, switchOrg, session, payload, deferLoad, deferSettings, load: () => controller.load(),
    submitRefundForm: () => handlers.get('submit')({ target: $('#paymentRefundForm'), preventDefault() {} }),
    submitSettings: () => handlers.get('submit')({ target: $('#paymentProviderSettingsForm'), preventDefault() {} }) };
}

test('cancelled refund review shows source, amount, remainder and reason without invoking refund', async () => {
  const h = await harness();
  let review = '';
  h.ctx.window.confirm = message => { review = message; return false; };
  h.ctx.$('#paymentRefundAmount').value = '10.00';
  h.ctx.$('#paymentRefundReason').value = 'Изолированная причина';
  assert.equal(h.ui().attempt, attemptA);
  await h.submitRefundForm();
  assert.match(review, new RegExp(attemptA));
  assert.match(review, /10[,.]00 ₽/);
  assert.match(review, /доступно.*100[,.]00 ₽/i);
  assert.match(review, /Изолированная причина/);
  assert.match(review, /отменить.*нельзя/i);
  assert.equal(h.invokeCalls.length, 0);
  assert.equal(h.ui().amount, '10.00', 'cancellation must preserve form data');
});

test('fixture evidence: options originate from actual provider construction, not invented session APIs', async t => {
  const h = await harness();
  for (const key of expectedOptions) assert.ok(h.optionsKeys.includes(key));
  t.diagnostic(`actual controller option keys=${JSON.stringify(h.optionsKeys)}`);
  t.diagnostic(`controller sha256=${createHash('sha256').update(controllerSource).digest('hex')}; provider sha256=${createHash('sha256').update(providerSource).digest('hex')}`);
});

test('fixture waits for real invoke when WebCrypto needs more than 50 event-loop turns', async () => {
  const h = await harness({ digestTicks:100 });
  await h.submit();
  assert.equal(h.invokeCalls.length, 1);
  await h.switchOrg(orgA, 'specialist');
  const before = h.ui(), notices = h.notifications.length;
  assert.equal(await h.settle('error'), null);
  assert.deepEqual(h.ui(), before);
  assert.deepEqual(h.notifications.slice(notices), []);
});

for (const kind of ['success', 'error']) {
  test(`positive same actor/org: current ${kind} may update its own form`, async () => {
    const h = await harness(); await h.submit(); const before = h.rpcCalls.length;
    assert.equal(await h.settle(kind), null);
    assert.equal(h.invokeCalls.length, 1);
    assert.equal(h.rpcCalls.length - before, 1);
    assert.equal(h.notifications.length, 1);
    assert.equal(h.ui().formResets, 0, 'Completed intent remains attached until explicit new refund');
    assert.equal(h.ui().controls.every(([selector, disabled]) => disabled === (selector === '#paymentRefundAttempt')), true);
  });
}
test('positive actual same-user token refresh does not reset session generation', async () => {
  const h = await harness(); await h.submit(); const generation = h.ctx.sessionGeneration;
  await h.session(actorA);
  assert.equal(h.ctx.sessionGeneration, generation); assert.equal(h.resetEvents.length, 0);
  assert.equal(await h.settle('success'), null); assert.equal(h.ui().formResets, 0);
});
test('positive same-org callback refresh keeps the current refund attached', async () => {
  const h = await harness(); await h.submit(); await h.switchOrg(orgA);
  const beforeRpc = h.rpcCalls.length;
  assert.equal(await h.settle('success'), null);
  assert.equal(h.invokeCalls.length, 1); assert.equal(h.rpcCalls.length - beforeRpc, 1);
  assert.equal(h.ui().formResets, 0); assert.deepEqual(h.notifications, ['Возврат выполнен']);
});
test('SAFETY organization switch must release the previous context busy state', async t => {
  const h = await harness(); await h.submit(); await h.switchOrg(orgB);
  const controlsBeforeLateReply = h.ui().controls;
  // Resolve transport so the fixture leaves no pending operation behind; this
  // assertion concerns B's state BEFORE that late reply, not its later cleanup.
  await h.settle('error');
  t.diagnostic(JSON.stringify({ controlsBeforeLateReply }));
  assert.equal(controlsBeforeLateReply.every(([, disabled]) => !disabled), true,
    'Organization B cannot inherit organization A refund busy lock');
});

const transitions = {
  'organization A -> organization B': async h => { await h.switchOrg(orgB); },
  'same organization owner -> specialist': async h => { await h.switchOrg(orgA, 'specialist'); },
  'logout': async h => { await h.session(null); assert.equal(h.ctx.currentUser, null); },
  'logout -> same actor fresh session -> reopen A': async h => {
    const generation = h.ctx.sessionGeneration;
    await h.session(null); await h.session(actorA); await h.switchOrg(orgA);
    assert.equal(h.ctx.currentUser.id, actorA); assert.equal(h.ctx.sessionGeneration, generation + 2);
  },
  'account A -> account B with replaced maps -> reopen B': async h => {
    const oldOutcomes = h.ctx.bookingOutcomes, oldBookings = h.ctx.allBookings;
    h.ctx.offlineBookingCompletion={client:'Account A'};
    await h.session(actorB); await h.switchOrg(orgB);
    assert.equal(h.ctx.offlineBookingCompletion,null);
    assert.ok(h.deviceClears.some(([user,options]) => user===actorA && options?.preserveOfflineBookings===true));
    assert.notEqual(h.ctx.bookingOutcomes, oldOutcomes); assert.notEqual(h.ctx.allBookings, oldBookings);
    assert.equal(h.ctx.bookingOutcomes.get('current').actor, actorB);
    assert.ok(h.deviceClears.some(([user]) => user === actorA));
  },
};
for (const [name, transition] of Object.entries(transitions)) {
  for (const kind of ['success', 'error', 'unexpected-reject']) {
    test(`SAFETY ${name}: late ${kind} must not affect the replacement context`, async t => {
      const h = await harness(); await h.submit(); await transition(h);
      const beforeUi = h.ui(), beforeMaps = h.maps(), beforeRpc = h.rpcCalls.length, beforeNotifications = h.notifications.length;
      const escaped = await h.settle(kind);
      const observed = { escaped, additionalRpc: h.rpcCalls.slice(beforeRpc),
        notifications: h.notifications.slice(beforeNotifications), beforeUi, afterUi: h.ui(),
        mapsUnchanged: JSON.stringify(h.maps()) === JSON.stringify(beforeMaps), invokeCount: h.invokeCalls.length };
      t.diagnostic(JSON.stringify(observed));
      assert.equal(h.invokeCalls.length, 1, 'This is NOT a repeat-submit/duplicate-refund scenario');
      assert.deepEqual(h.maps(), beforeMaps, 'Current-account maps must remain unchanged');
      assert.equal(escaped, null, 'Defensive adapter rejection must be contained even after context disposal');
      assert.deepEqual(h.notifications.slice(beforeNotifications), [], 'Old refund must not toast in another context');
      assert.deepEqual(h.rpcCalls.slice(beforeRpc), [], 'Old completion must not reload the replacement organization');
      assert.deepEqual(h.ui(), beforeUi, 'Old completion must not reset/unlock/render another form');
    });
  }
}

test('foreign organization workspace is rejected fail-closed', async () => {
  const h = await harness(), load = h.deferLoad(), pending = h.load();
  load.resolve({ data:h.payload(orgB), error:null });
  const result = await pending;
  assert.equal(result.scopeMismatch, true);
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden, true);
  assert.match(h.ctx.$('#paymentProviderUnavailableText').textContent, /другой организации/);
});

for (const kind of ['success', 'error', 'unexpected-reject']) {
  test(`late workspace A ${kind} cannot overwrite loaded organization B`, async () => {
    const h = await harness(), old = h.deferLoad(); const pending = h.load();
    await h.switchOrg(orgB);
    const before = h.ui(), notices = h.notifications.length;
    if (kind === 'success') old.resolve({ data: h.payload(orgA), error: null });
    else if (kind === 'error') old.resolve({ data: null, error: { code: '42501', message: 'payment_access_denied' } });
    else old.reject(new Error('old_workspace_rejected'));
    await pending;
    assert.deepEqual(h.ui(), before); assert.deepEqual(h.notifications.slice(notices), []);
    assert.equal(h.invokeCalls.length, 0);
  });
  test(`old refund ${kind} cannot unlock a new organization B refund`, async () => {
    const h = await harness(); await h.submit(); await h.switchOrg(orgB); await h.submit(orgB, attemptB);
    const before = h.ui(), beforeRpc = h.rpcCalls.length, notices = h.notifications.length;
    assert.ok(before.controls.every(([, disabled]) => disabled));
    assert.equal(await h.settle(kind, 0), null);
    assert.deepEqual(h.ui(), before); assert.equal(h.rpcCalls.length, beforeRpc);
    assert.deepEqual(h.notifications.slice(notices), []);
    assert.equal(h.invokeCalls.length, 2); // Two different organizations, NOT same-refund replay.
    assert.equal(await h.settle('success', 1), null);
    assert.equal(h.ui().controls.every(([selector, disabled]) => disabled === (selector === '#paymentRefundAttempt')), true);
    assert.deepEqual(h.notifications.slice(notices), ['Возврат выполнен']);
  });
}
test('same-org workspace loads accept only the latest response without invalidating a refund', async () => {
  const h = await harness(); await h.submit();
  const old = h.deferLoad(), oldLoad = h.load(), latest = h.deferLoad(), latestLoad = h.load();
  const latestPayload = h.payload(orgA); latestPayload.recent_attempts[0].captured_amount_minor = 9000;
  latestPayload.recent_attempts[0].refundable_amount_minor = 9000;
  latest.resolve({ data: latestPayload, error: null }); await latestLoad;
  const before = h.ui(); old.resolve({ data: h.payload(orgA), error: null }); await oldLoad;
  assert.deepEqual(h.ui(), before); assert.ok(h.ui().controls.every(([, disabled]) => disabled));
  assert.equal(await h.settle('success'), null); assert.deepEqual(h.notifications, ['Возврат выполнен']);
});
test('authoritative workspace role downgrade invalidates pending write authority', async () => {
  const h = await harness(); await h.submit(); const response = h.deferLoad(), load = h.load();
  response.resolve({ data: { ...h.payload(orgA), current_role: 'specialist' }, error: null }); await load;
  const before = h.ui(), beforeRpc = h.rpcCalls.length;
  assert.equal(before.panelHidden, true);
  assert.equal(await h.settle('success'), null);
  assert.deepEqual(h.ui(), before); assert.equal(h.rpcCalls.length, beforeRpc); assert.deepEqual(h.notifications, []);
});
test('old refund post-success reload cannot clear a new operation busy state', async () => {
  const h = await harness(); await h.submit(); const oldLoad = h.deferLoad();
  const oldCompletion = h.settle('success'); await tick();
  await h.switchOrg(orgB); await h.submit(orgB, attemptB);
  const before = h.ui(), notices = h.notifications.length;
  oldLoad.resolve({ data: h.payload(orgA), error: null }); assert.equal(await oldCompletion, null);
  assert.deepEqual(h.ui(), before); assert.deepEqual(h.notifications.slice(notices), []);
  assert.equal(await h.settle('success', 1), null);
});
test('current unexpected refund rejection remains unknown and releases its own busy state', async () => {
  const h = await harness(); await h.submit();
  assert.equal(await h.settle('unexpected-reject'), null);
  assert.equal(h.ui().formResets, 0); assert.equal(h.ui().amount, '10.00');
  assert.ok(h.ui().controls.every(([selector, disabled]) => disabled === (selector === '#paymentRefundAttempt')));
  assert.match(h.notifications.at(-1), /не подтверждён/);
  assert.doesNotMatch(h.notifications.at(-1), /не списан|откач|отменён|не выполнен/);
});

for (const kind of ['success', 'error', 'unexpected-reject']) {
  test(`old settings ${kind} cannot affect replacement organization`, async () => {
    const h = await harness({initialEnabled:false}), response = h.deferSettings(), save = h.submitSettings();
    await h.switchOrg(orgB);
    const before = h.ui(), beforeRpc = h.rpcCalls.length, notices = h.notifications.length;
    if (kind === 'success') response.resolve({ data: {}, error: null });
    else if (kind === 'error') response.resolve({ data: null, error: { message: 'network_error' } });
    else response.reject(new Error('settings_rejected'));
    await save;
    assert.deepEqual(h.ui(), before); assert.equal(h.rpcCalls.length, beforeRpc);
    assert.deepEqual(h.notifications.slice(notices), []);
  });
}
test('same-org owner downgrade invalidates a pending settings save', async () => {
  const h = await harness({initialEnabled:false}), response = h.deferSettings(), save = h.submitSettings();
  await h.switchOrg(orgA, 'specialist'); const before = h.ui(), beforeRpc = h.rpcCalls.length;
  response.resolve({ data: {}, error: null }); await save;
  assert.deepEqual(h.ui(), before); assert.equal(h.rpcCalls.length, beforeRpc); assert.deepEqual(h.notifications, []);
});
test('settings post-save reload cannot announce success after switching organizations', async () => {
  const h = await harness({initialEnabled:false}), response = h.deferSettings(), oldLoad = h.deferLoad(), save = h.submitSettings();
  response.resolve({ data: {}, error: null }); await tick(); await h.switchOrg(orgB);
  const before = h.ui(), notices = h.notifications.length;
  oldLoad.resolve({ data: h.payload(orgA), error: null }); await save;
  assert.deepEqual(h.ui(), before); assert.deepEqual(h.notifications.slice(notices), []);
});
test('current settings unexpected rejection reports uncertainty and restores controls', async () => {
  const h = await harness({initialEnabled:false}), response = h.deferSettings(), save = h.submitSettings();
  response.reject(new Error('settings_rejected')); await save;
  assert.match(h.notifications.at(-1), /не подтверждено/);
  assert.ok(h.ui().controls.every(([, disabled]) => !disabled));
});
test('current settings success still reloads its own workspace and confirms save', async () => {
  const h = await harness({initialEnabled:false}), beforeRpc = h.rpcCalls.length;
  await h.submitSettings();
  assert.deepEqual(h.rpcCalls.slice(beforeRpc).map(call => call.name), ['set_minuta_yookassa_settings', 'get_minuta_payment_workspace']);
  assert.deepEqual(h.notifications, ['Настройки ЮKassa сохранены и проверены']);
  assert.ok(h.ui().controls.every(([, disabled]) => !disabled));
});

for (const change of ['organization','session','role']) {
  test('clear private refund draft on '+change+' change, preserve same-scope edits',async()=>{
    const h=await harness();
    h.ctx.$('#paymentRefundReason').value='private draft';
    h.ctx.$('#paymentRefundAmount').value='13.00';
    await h.switchOrg(orgA);
    assert.equal(h.ui().reason,'private draft');
    assert.equal(h.ui().amount,'13.00');
    if(change==='session') await h.session(actorB);
    await h.switchOrg(change==='organization'?orgB:orgA,change==='role'?'admin':'owner');
    assert.equal(h.ui().reason,'');
    assert.notEqual(h.ui().amount,'13.00');
    assert.equal(h.invokeCalls.length,0);
  });
}

test('keep save locked through readback and reject duplicate submissions',async()=>{
  const h=await harness({initialEnabled:false}), read=h.deferLoad(), saving=h.submitSettings();
  await tick();
  const locked=h.ctx.$('#paymentRefundAmount').disabled;
  await h.submitSettings();
  read.resolve({data:h.payload(orgA)}); await saving;
  assert.equal(locked,true);
  assert.equal(h.rpcCalls.filter(x=>x.name==='set_minuta_yookassa_settings').length,1);
  assert.equal(h.ctx.$('#paymentRefundAmount').disabled,false);
});

test('unchanged settings never start a write', async()=>{
  const h=await harness(), count=h.rpcCalls.length;
  await h.submitSettings();
  assert.equal(h.rpcCalls.length,count);
});
test('slow writes switch to readback once, never report a late write as verified',async()=>{
  const h=await harness({initialEnabled:false}), response=h.deferSettings();
  const timers=new Map();
  h.ctx.window.setTimeout=(fn,ms)=>{timers.set(ms,fn);return ms;};
  h.ctx.window.clearTimeout=id=>timers.delete(id);
  const form=h.ctx.$('#paymentProviderSettingsForm'), save=h.submitSettings();
  assert.match(form.dataset.saveState,/Сохраняем/);
  timers.get(3000)();
  assert.match(form.dataset.saveState,/задерживается/);
  const read=h.deferLoad();
  timers.get(15000)(); await tick();
  assert.match(form.dataset.saveState,/Проверяем/);
  const old=h.payload(orgA);old.settings.enabled=false;
  read.resolve({data:old});await save;
  response.resolve({data:{organization_id:orgA}});await tick();
  assert.equal(h.rpcCalls.filter(c=>c.name==='set_minuta_yookassa_settings').length,1);
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden,true);
  assert.equal(form.dataset.saveState,undefined);
  assert.match(h.notifications.at(-1),/не подтверждено/);
});

test('settings mismatch closes actions until successful scoped reload',async()=>{
  const h=await harness();
  h.ctx.$('#paymentProviderEnabled').checked=false;
  await h.submitSettings();
  assert.match(h.notifications.at(-1),/заблокирован/);
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden,true);
  assert.equal(h.ctx.$('#paymentProviderUnavailable').hidden,false);
  const before=h.rpcCalls.length;
  let prompts=0;
  h.ctx.window.confirm=()=>{prompts++;return false};
  h.ctx.$('#paymentRefundReason').value='test reason';
  await h.submitRefundForm(); await h.submitSettings();
  assert.equal(prompts,0);
  assert.equal(h.rpcCalls.length,before);
  await h.load();
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden,false);
});

test('payment timeout retains retry even if details name the RPC',async()=>{
  const h=await harness(), read=h.deferLoad(), load=h.load();
  read.resolve({error:{code:'57014',message:'statement timeout',details:'function get_minuta_payment_workspace'}});
  await load;
  assert.equal(h.ui().panelHidden,false);
  assert.equal(h.ctx.$('#paymentProviderUnavailable').hidden,false);
  await h.load();
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden,false);
});

test('one chronological journal normalizes offsets, keeps ties stable and puts unknown times last',async()=>{
  const h=await harness(), read=h.deferLoad(), load=h.load(), data=h.payload(orgA);
  data.recent_refunds=['bad','2026-09-05T04:30:00+04:00','2026-09-05T00:30:00Z'].map((created_at,i)=>({created_at,reason:'row'+i,status:'succeeded',amount_minor:100}));
  data.recent_reconciliations=[{outcome:'failed',checked_at:'2026-09-05T01:00:00Z'}];
  read.resolve({data});await load;
  const html=h.ctx.$('#paymentAttemptsList').innerHTML;
  assert.match(html,/Сверка.*row1.*row2.*Платёж.*row0/s);
  assert.doesNotMatch(html,/Invalid Date/);
  assert.equal(h.ui().attempt,attemptA);
});

test('hidden tax fields do not trigger a settings write, rejected draft survives recovery',async()=>{
  const h=await harness(), count=h.rpcCalls.length;
  h.ctx.$('#paymentVatCode').value='3';
  await h.submitSettings();
  assert.equal(h.rpcCalls.length,count);
  h.ctx.$('#paymentFiscalizationEnabled').checked=true;
  const failed=h.deferSettings();
  failed.resolve({error:{code:'22023'}});
  await h.submitSettings();
  assert.equal(h.ctx.$('#paymentProviderWorkspace').hidden,true);
  await h.load();
  assert.equal(h.ctx.$('#paymentFiscalizationEnabled').checked,true);
  assert.equal(h.ctx.$('#paymentVatCode').value,'3');
  assert.equal(h.rpcCalls.filter(c=>c.name==='set_minuta_yookassa_settings').length,1);
});
