(function () {
  'use strict';

  const moduleUrl = document.currentScript?.src;
  const icon = name => name === 'gift'
    ? '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13"/><path d="M12 7H8.5A2.5 2.5 0 1 1 11 4.5L12 7Zm0 0h3.5A2.5 2.5 0 1 0 13 4.5L12 7Z"/></svg>'
    : `<svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-${name}"></use></svg>`;
  // The shared sprite forces fill:none on symbols. Earned visits also need a shape cue.
  const earnedHeart = '<svg class="ui-icon is-earned" aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="M20 8.8c0 5-8 10.2-8 10.2S4 13.8 4 8.8A4.3 4.3 0 0 1 12 6.6a4.3 4.3 0 0 1 8 2.2Z"/></svg>';

  function mountSoftView($) {
    const panel = $('#loyaltyPanel'), form = $('#loyaltyProgramForm'), fields = $('#loyaltyProgramFields');
    if (!panel?.querySelector || !form || !fields || !document.createElement) return null;
    if (!document.getElementById('loyaltySoftStyles')) {
      const sheet = document.createElement('link'); sheet.id = 'loyaltySoftStyles'; sheet.rel = 'stylesheet';
      const source = new URL(moduleUrl || 'loyalty-program-v166.js', document.baseURI);
      const url = new URL('loyalty-soft-ui.css', source); url.search = source.search; sheet.href = url.href;
      document.head.append(sheet);
    }
    const make = (tag, className, html = '') => {
      const node = document.createElement(tag); node.className = className; node.innerHTML = html; return node;
    };
    if (!panel.classList.contains('loyalty-soft')) {
      panel.classList.add('loyalty-soft');
      panel.querySelector('.panel-head h3')?.insertAdjacentHTML('afterbegin', icon('heart'));
      panel.querySelector('.panel-head small')?.remove();
      panel.querySelector('.organization-invite-help').textContent = 'Награждайте клиентов за завершённые визиты.';
      const status = $('#loyaltyWorkflowStatus');
      panel.querySelector('.panel-head h3').after(status);
      status.classList.add('ls-status'); status.innerHTML = '<span id="loyaltySavedStatus"></span>';
      const heading = make('div','ls-settings-head',`${icon('settings')}<strong>Настройки программы</strong>`);
      const cycleNote = make('p','ls-cycle-note'); cycleNote.id = 'loyaltyCycleNote';
      form.prepend(heading,cycleNote);
      const summary = make('section','ls-saved-summary',`<div>${icon('gift')}<span><strong id="loyaltySavedTitle"></strong><small id="loyaltySavedGoal"></small><small id="loyaltySavedDetails"></small></span></div><button type="button" class="secondary-button" id="editLoyaltyProgram" aria-controls="loyaltyProgramForm" aria-expanded="false">${icon('edit')}Изменить</button>`);
      summary.id = 'loyaltySavedSummary'; summary.hidden = true; form.before(summary);
      const sections = [...fields.children];
      const goalLabel = $('#loyaltyGoalPreset').closest('label'), validityLabel = $('#loyaltyValidity').closest('label');
      const rewardLabel = $('#loyaltyRewardKind').closest('label'), valueLabel = $('#loyaltyRewardValueField');
      for (const option of $('#loyaltyRewardKind').options) option.textContent = ({percent:'Скидка, %',fixed:'Скидка, ₽',text:'Бонус или дополнение'})[option.value] || option.textContent;
      const titleLabel = $('#loyaltyRewardTitle').closest('label'), termsLabel = $('#loyaltyRewardTerms').closest('label');
      const basics = make('div','ls-basics');
      const goalField = make('div','ls-goal-field'); goalField.append(goalLabel,$('#loyaltyGoalCustomField'));
      goalLabel.querySelector('small')?.remove(); validityLabel.querySelector('small')?.remove();
      basics.append(goalField,validityLabel,rewardLabel,valueLabel);
      const clientText = make('details','ls-client-text',`<summary>${icon('edit')}<span>Название и условия для клиента</span></summary>`);
      clientText.id = 'loyaltyClientText'; clientText.open = !window.matchMedia('(max-width:600px)').matches;
      const editor = make('div','ls-client-fields'); editor.append(titleLabel,termsLabel); clientText.append(editor);
      const lower = make('div','ls-config-lower'); lower.append(clientText,panel.querySelector('.loyalty-program-preview'));
      const preview = lower.querySelector('.loyalty-program-preview');
      preview.querySelector('small').textContent = 'Предпросмотр награды';
      const rewardName = make('span','ls-preview-name'); rewardName.id = 'loyaltyPreviewReward';
      const terms = make('span','ls-preview-terms'); terms.id = 'loyaltyPreviewTerms'; preview.append(rewardName,terms);
      fields.replaceChildren(basics,lower);
      sections.forEach(node => node.remove());
      const enable = $('#loyaltyEnabled'); enable.setAttribute('role','switch');
      const enableHelp = form.querySelector('.loyalty-enable-field small'); enableHelp.textContent = 'Отсчёт начинается со следующего завершённого визита.';
      const footer = make('div','ls-form-footer','<p>Скидки и сообщения не применяются автоматически.</p>');
      footer.append(form.querySelector('button[type="submit"]')); form.append(footer);
      for (const [id,name] of [['loyaltyIssuedCount','gift'],['loyaltyRedeemedCount','check']]) {
        $('#'+id)?.previousElementSibling?.insertAdjacentHTML('afterbegin',icon(name));
      }
      panel.querySelector('.loyalty-operation summary .ui-icon')?.replaceWith(make('span','ls-adjust-icon',icon('settings')));
      for (const [selector,name] of [['.loyalty-program-clients','users'],['.loyalty-program-rewards','spark']]) {
        panel.querySelector(`${selector} .resource-subhead strong`)?.insertAdjacentHTML('afterbegin',icon(name));
      }
      panel.querySelector('.resource-audit summary strong')?.insertAdjacentHTML('afterbegin',icon('list'));
      form.addEventListener('invalid', event => {
        if (clientText.contains(event.target)) clientText.open = true;
      },true);
    }
    return {
      edit(open, focus = false) {
        form.hidden = !open; $('#loyaltySavedSummary').hidden = open;
        $('#editLoyaltyProgram').setAttribute('aria-expanded', String(open));
        if (focus) (open ? $('#loyaltyEnabled') : $('#editLoyaltyProgram')).focus();
      },
      saved(data, rewardDescription, goalDescription) {
        $('#loyaltySavedStatus').textContent = data?.enabled ? 'Включена' : 'Выключена';
        $('#loyaltyWorkflowStatus').dataset.enabled = String(Boolean(data?.enabled));
        $('#loyaltyCycleNote').textContent = data?.enabled
          ? 'Текущие циклы сохраняют прежние правила. Изменения применяются к новым циклам.'
          : 'История и выданные награды сохранены.';
        $('#loyaltySavedTitle').textContent = data?.rule?.id ? rewardDescription : 'Программа ещё не настроена';
        $('#loyaltySavedGoal').textContent = data?.rule?.id ? goalDescription : '';
        $('#loyaltySavedDetails').textContent = data?.rule?.id
          ? (data.rule.validity_days ? `${data.rule.validity_days} дней с выдачи` : 'Без срока')
          : 'Настройте цель, награду и срок.';
      },
      preview(title, terms) {
        $('#loyaltyPreviewReward').textContent = title;
        $('#loyaltyPreviewTerms').textContent = terms; $('#loyaltyPreviewTerms').hidden = !terms;
      },
      revealTitle() { $('#loyaltyClientText').open = true; }
    };
  }

  function createController(options) {
    const { db, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability } = options;
    const select = typeof options.$ === 'function' ? options.$ : selector => document.querySelector(selector);
    const $ = selector => select(selector);
    let organization = null;
    let referrals = null;
    let payload = null;
    let availability = 'idle';
    let revision = 0;
    let scopeRevision = 0;
    let selectedClient = null;
    let cardAccessDenied = false;
    let accessRead = null;
    let visitsChanged = false;
    let suspendedOrganizationId = null;
    let expiryTimer;
    function captureVisitChange() {
      const scope = scopeRevision;
      return () => { if (scope === scopeRevision) visitsChanged = true; };
    }
    let writing = false;
    let automaticRewardTitle = false;
    let softView = null, editing = null;
    const pendingIntents = new Map();
    let clientsById = new Map(), accountsByClient = new Map(), pendingByClient = new Map();
    const pageSize = 50;
    let clientsOffset = 0, rewardsOffset = 0;
    let mutationIssue = '';
    let mutationRejected = false;
    let adjustmentPreview = null, adjustmentPreviewRevision = 0;

    const uuid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const stableJson = value => {
      if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
      if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
      return JSON.stringify(value);
    };
    const digest = value => {
      let hash = 2166136261;
      for (const character of stableJson(value)) { hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16777619); }
      return (hash >>> 0).toString(36);
    };
    const intentKey = action => `minuta-loyalty-v166:${action}:${organization?.id || 'none'}:${getCurrentUser()?.id || 'none'}`;
    function prepareIntent(action, parameters) {
      const { p_expected_before, p_expected_cycle, p_expected_rule, ...businessParameters } = parameters;
      const expectations = action === 'adjustment' ? { p_expected_before, p_expected_cycle, p_expected_rule } : undefined;
      const key = intentKey(action), fingerprint = digest(action === 'adjustment' ? businessParameters : parameters);
      const pending = pendingIntents.get(key);
      if (pending) return pending.fingerprint === fingerprint
        ? { key, requestId:pending.requestId, expectations:pending.expectations, previouslyUnconfirmed:Boolean(pending.submitted) }
        : { error:'Сначала подтвердите результат предыдущего действия: обновите данные и повторите его с исходными значениями.' };
      try {
        const saved = JSON.parse(localStorage.getItem(key) || 'null');
        if (saved?.requestId) {
          if (saved.fingerprint !== fingerprint) return { error:'Сначала подтвердите результат предыдущего действия: обновите данные и повторите его с исходными значениями.' };
          // A durable intent recovered after reload may already have reached the server.
          pendingIntents.set(key,{...saved,submitted:true});
          return { key, requestId:saved.requestId, expectations:saved.expectations, previouslyUnconfirmed:true };
        }
        const next = { fingerprint, requestId:uuid(), ...(expectations ? {expectations} : {}) };
        localStorage.setItem(key, JSON.stringify(next));
        const persisted = JSON.parse(localStorage.getItem(key) || 'null');
        if (persisted?.requestId !== next.requestId || persisted?.fingerprint !== fingerprint) throw new Error('intent_not_persisted');
        pendingIntents.set(key,next);
        return { key, requestId:next.requestId, expectations };
      } catch (_) { return { error:'Действие не отправлено: браузер не сохранил данные для безопасного повтора. Проверьте доступность хранилища и повторите.' }; }
    }
    function clearIntent(intent) {
      if (!intent?.key) return;
      pendingIntents.delete(intent.key);
      try { localStorage.removeItem(intent.key); } catch (_) {}
    }
    const integer = value => Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0;
    const visitWord = value => {
      const count = Math.abs(integer(value));
      if (count % 100 >= 11 && count % 100 <= 14) return 'визитов';
      if (count % 10 === 1) return 'визит';
      if (count % 10 >= 2 && count % 10 <= 4) return 'визита';
      return 'визитов';
    };
    const dateText = value => value ? new Date(value).toLocaleDateString('ru-RU', { day:'numeric', month:'short', year:'numeric' }) : 'без срока';
    const clientById = id => clientsById.get(id) || null;
    const accountByClient = id => accountsByClient.get(id) || null;
    let listExpiryTimer, activeRewards = [];
    const expires = row => row.expires_at ? Date.parse(row.expires_at) : Infinity;
    const availableReward = (row, now) => row.status === 'pending' && expires(row) > now;

    function indexPayload() {
      clientsById = new Map((payload?.clients || []).map(item => [item.id,item]));
      accountsByClient = new Map((payload?.accounts || []).map(item => [item.client_account_id,item]));
      indexRewards();
    }
    function indexRewards() {
      if (listExpiryTimer != null) clearTimeout(listExpiryTimer);
      listExpiryTimer = null;
      const now = Date.now();
      let nextExpiry = Infinity;
      activeRewards = [];
      pendingByClient = new Map();
      for (const reward of payload?.rewards || []) {
        if (reward.status !== 'pending') continue;
        const expiry = expires(reward);
        if (!(expiry > now)) continue;
        nextExpiry = Math.min(nextExpiry, expiry);
        activeRewards.push(reward);
        const id = reward.client_account_id;
        if (!pendingByClient.has(id)) pendingByClient.set(id, []);
        pendingByClient.get(id).push(reward);
      }
      if (Number.isFinite(nextExpiry)) {
        listExpiryTimer = setTimeout(() => {
          indexRewards();
          renderClients();
          renderRewards();
          applyWriteAvailability?.();
        }, Math.min(2147483647, nextExpiry - now + 1));
        listExpiryTimer?.unref?.();
      }
    }
    function pageControls(holder, kind, total, offset) {
      let controls = holder.parentElement?.querySelector(`[data-loyalty-pagination="${kind}"]`);
      if (!controls && document.createElement && holder.after) {
        controls = document.createElement('div'); controls.dataset.loyaltyPagination = kind;
        controls.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px';
        for (const direction of ['previous','next']) {
          const button = document.createElement('button'); button.type='button'; button.className='secondary-button';
          button.style.cssText='width:auto;flex:0 0 auto';
          button.dataset.loyaltyPage=kind; button.dataset.direction=direction; button.setAttribute('aria-controls',holder.id);
          button.textContent=direction==='previous'?'Предыдущие':'Следующие'; controls.append(button);
        }
        const status = document.createElement('small'); status.setAttribute('aria-live','polite'); controls.insertBefore(status,controls.lastChild);
        holder.after(controls);
      }
      if (!controls) return;
      controls.hidden = total <= pageSize;
      controls.querySelector('[data-direction="previous"]').disabled = offset === 0;
      controls.querySelector('[data-direction="next"]').disabled = offset + pageSize >= total;
      controls.querySelector('small').textContent = `${total ? offset+1 : 0}–${Math.min(total,offset+pageSize)} из ${total}`;
    }
    const rewardText = row => {
      if (!row) return 'Награда';
      if (row.reward_kind === 'percent') return `${integer(row.reward_value) / 100}% скидка`;
      if (row.reward_kind === 'fixed') return `${integer(row.reward_value).toLocaleString('ru-RU')} ₽ скидка`;
      return row.reward_title || 'Бонус';
    };
    const showError = (selector, message) => {
      const holder = $(selector); if (!holder) return;
      holder.textContent = message; holder.hidden = false;
    };
    const clearError = selector => { const holder = $(selector); if (holder) { holder.hidden = true; holder.textContent = ''; } };

    function clearAdjustmentPreview(message = 'Выберите клиента и число визитов для проверки.') {
      adjustmentPreviewRevision += 1;
      adjustmentPreview = null;
      const holder = $('#loyaltyAdjustmentPreview');
      if (holder) holder.textContent = message;
      const button = $('#loyaltyAdjustmentForm button[type="submit"]');
      if (button) button.disabled = true;
    }

    async function refreshAdjustmentPreview() {
      const client = $('#loyaltyAdjustmentClient')?.value;
      const rawDelta = $('#loyaltyAdjustmentPoints')?.value;
      const delta = Number(rawDelta);
      clearAdjustmentPreview();
      if (!organization?.id || !client || !rawDelta || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100) return;
      const current = adjustmentPreviewRevision, organizationId = organization.id;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration();
      $('#loyaltyAdjustmentPreview').textContent = 'Проверяем точный прогресс на сервере…';
      try {
        const { data, error } = await db.rpc('preview_minuta_loyalty_adjustment_v166', {
          p_organization:organizationId,p_client_account:client,p_delta:delta
        });
        if (error) throw error;
        if (current !== adjustmentPreviewRevision || organization?.id !== organizationId || !sessionIsCurrent(userId,generation)) return;
        if (!data || !Number.isInteger(data.before) || !Number.isInteger(data.after)
          || !Number.isInteger(data.goal_visits) || !Number.isInteger(data.cycle_number)
          || data.delta !== delta || data.after !== data.before + delta || data.goal_visits < 2
          || typeof data.allowed !== 'boolean') throw new Error('invalid_loyalty_preview');
        const allowed = data.allowed && data.after >= 0 && data.after <= data.goal_visits;
        adjustmentPreview = { ...data, allowed, organizationId, clientId:client, userId, generation };
        $('#loyaltyAdjustmentPreview').textContent = allowed
          ? `Было ${data.before} → станет ${data.after} из ${data.goal_visits} ${visitWord(data.goal_visits)}.${data.reaches_goal ? ' Цель достигнута; сервер проверит выдачу награды и новый цикл.' : ''}`
          : `Было ${data.before} → станет ${data.after}. Допустимый итог: от 0 до ${data.goal_visits} визитов. Измените число визитов.`;
        $('#loyaltyAdjustmentForm button[type="submit"]').disabled = !allowed || writing;
      } catch (_) {
        if (current !== adjustmentPreviewRevision || organization?.id !== organizationId || !sessionIsCurrent(userId,generation)) return;
        clearAdjustmentPreview('Не удалось проверить точный прогресс. Повторите проверку перед сохранением.');
      }
    }

    function goal() {
      const preset = $('#loyaltyGoalPreset')?.value || '10';
      return preset === 'custom' ? integer($('#loyaltyGoalCustom')?.value) : integer(preset);
    }
    function rewardValue() {
      const kind = $('#loyaltyRewardKind')?.value;
      if (kind === 'text') return null;
      const raw = Number($('#loyaltyRewardValue')?.value);
      return kind === 'percent' ? Math.round(raw * 100) : Math.round(raw);
    }
    function validity() {
      const value = $('#loyaltyValidity')?.value;
      return value === 'none' ? null : integer(value);
    }
    function rewardTitleIssue(kind, value, title) {
      if (kind === 'text') return '';
      const claims = [...title.matchAll(/(\d+(?:[\s\u00a0]\d{3})*(?:[.,]\d+)?)\s*(%|％|₽|руб(?:\.|ля|лей|ль)?)/giu)];
      const amount = kind === 'percent' ? `${value}%` : `${integer(value).toLocaleString('ru-RU')} ₽`;
      for (const claim of claims) {
        const percent = /[%％]/u.test(claim[2]);
        if (percent !== (kind === 'percent')) return `В настройках скидка ${amount}, а в названии другая единица. Измените название или тип награды.`;
        if (Number(claim[1].replace(/[\s\u00a0]/g,'').replace(',','.')) !== value) return `В настройках скидка ${amount}, а в названии другой размер. Уточните название или размер награды.`;
      }
      return '';
    }
    function updateForm() {
      const enabled = Boolean($('#loyaltyEnabled')?.checked);
      const preset = $('#loyaltyGoalPreset')?.value || '10';
      const kind = $('#loyaltyRewardKind')?.value || 'percent';
      const value = Number($('#loyaltyRewardValue')?.value || 0);
      const period = validity();
      if ($('#loyaltyProgramFields')) $('#loyaltyProgramFields').inert = !enabled;
      if ($('#loyaltyGoalCustomField')) $('#loyaltyGoalCustomField').hidden = preset !== 'custom';
      if ($('#loyaltyRewardValueField')) $('#loyaltyRewardValueField').hidden = kind === 'text';
      for (const field of $('#loyaltyProgramFields')?.querySelectorAll('input,select,textarea') || []) {
        field.disabled = !enabled || (field.id === 'loyaltyGoalCustom' && preset !== 'custom')
          || (field.id === 'loyaltyRewardValue' && kind === 'text');
      }
      const input = $('#loyaltyRewardValue');
      if (input) { input.max = kind === 'percent' ? '100' : '10000000'; input.step = kind === 'percent' ? '0.01' : '1'; }
      if ($('#loyaltyRewardValueLabel')) $('#loyaltyRewardValueLabel').textContent = kind === 'percent' ? 'Скидка, %' : 'Скидка, ₽';
      const title = $('#loyaltyRewardTitle');
      if (title && automaticRewardTitle) title.value = kind === 'percent' ? `Скидка ${value}% на следующий визит`
        : kind === 'fixed' ? `Скидка ${integer(value).toLocaleString('ru-RU')} ₽ на следующий визит` : 'Бонус на следующий визит';
      const issue = enabled && title ? rewardTitleIssue(kind,value,title.value.trim()) : '';
      title?.setCustomValidity(issue);
      if (title) { if (issue) title.setAttribute('aria-invalid','true'); else title.removeAttribute('aria-invalid'); }
      const hint = $('#loyaltyRewardTitleHint');
      if (hint) { hint.textContent = issue; hint.hidden = !issue; }
      const description = kind === 'percent' ? `скидка ${value || 0}%` : kind === 'fixed'
        ? `скидка ${integer(value).toLocaleString('ru-RU')} ₽` : ($('#loyaltyRewardTitle')?.value.trim() || 'бонус');
      if ($('#loyaltyPreviewTitle')) $('#loyaltyPreviewTitle').textContent = `${goal()} ${visitWord(goal())} → ${description}`;
      if ($('#loyaltyPreviewText')) $('#loyaltyPreviewText').textContent = enabled
        ? `После ${goal()}-го завершённого визита появится одна награда${period ? ` на ${period} дней` : ' без срока'}.`
        : 'Включите программу, чтобы начать отсчёт со следующего завершённого визита.';
      softView?.preview(title?.value.trim() || 'Награда', $('#loyaltyRewardTerms')?.value.trim() || '');
    }

    function renderCard() {
      if (expiryTimer != null) clearTimeout(expiryTimer);
      expiryTimer = null;
      $('#clientMilestoneRewards')?.remove?.();
      const card = $('#clientMilestoneCard');
      const orbit = $('#clientProfileOrbit');
      if (!card || !orbit) return;
      const allowed = !cardAccessDenied && organization?.id && (!organization.current_role || ['owner','admin'].includes(organization.current_role));
      const activeRule = Boolean(payload?.enabled && payload?.rule?.id);
      if (!selectedClient || !allowed || visitsChanged || availability !== 'ready' || (activeRule && !selectedClient.clientAccountId)) {
        card.hidden = !selectedClient || !allowed || visitsChanged;
        orbit.classList.remove('has-loyalty-progress');
        orbit.style.setProperty('--client-level-progress', '0turn');
        if (!orbit.classList.contains('has-session-frame')) orbit.removeAttribute('aria-label');
        card.style.setProperty('--client-level-width', '0%');
        const bar = $('#clientMilestoneProgress');
        if (bar) {
          bar.hidden = true;
          bar.removeAttribute('aria-valuenow');
          bar.removeAttribute('aria-valuemax');
        }
        const unavailable = availability !== 'ready';
        $('#clientMilestoneText').textContent = card.hidden ? '' : unavailable
          ? 'Программа временно недоступна' : 'Прогресс и награды недоступны';
        $('#clientMilestoneHint').textContent = card.hidden ? '' : unavailable
          ? 'Не удалось проверить прогресс и награды.' : 'К карточке не привязан аккаунт клиента.';
        return;
      }
      const enabled = activeRule;
      const bar = $('#clientMilestoneProgress');
      if (bar) bar.hidden = !enabled;
      const account = accountByClient(selectedClient.clientAccountId);
      const now = Date.now();
      const rewards = (pendingByClient.get(selectedClient.clientAccountId) || [])
        .filter(row => expires(row) > now).sort((a,b) => expires(a) - expires(b));
      const pending = selectedClient.clientAccountId && rewards[0];
      const target = integer(account?.goal_visits || payload?.rule?.goal_visits || 0);
      const progress = Math.min(target, Math.max(0, integer(account?.progress)));
      card.hidden = false;
      orbit.classList.toggle('has-loyalty-progress', enabled);
      orbit.style.setProperty('--client-level-progress', `${target ? progress / target : 0}turn`);
      orbit.removeAttribute('data-client-level');
      $('#clientMilestoneProgress')?.setAttribute('aria-valuemax', String(target || 1));
      $('#clientMilestoneProgress')?.setAttribute('aria-valuenow', String(progress));
      card.style.setProperty('--client-level-width', `${target ? Math.round(progress / target * 100) : 0}%`);
      if (!enabled && !pending) {
        $('#clientMilestoneText').textContent = 'Программа не включена';
        $('#clientMilestoneHint').textContent = 'Настройте цель, награду и срок примерно за минуту.';
        if (!orbit.classList.contains('has-session-frame')) orbit.setAttribute('aria-label', 'Программа лояльности не включена');
        return;
      }
      if (pending) {
        const notice = enabled ? '' : 'Начисления отключены. ';
        $('#clientMilestoneText').textContent = notice + `Награда доступна: ${rewardText(pending)}`;
        const deadline = row => row.expires_at ? 'Использовать до ' + dateText(row.expires_at) : 'Без срока';
        const terms = row => [row.reward_title !== rewardText(row) && row.reward_title, row.reward_terms].filter(Boolean).join('. ');
        const hint = $('#clientMilestoneHint');
        const info = terms(pending);
        const more = rewards.length > 1 || info.length > 100;
        hint.textContent = [!more && info, deadline(pending) + (pending.expires_at ? '' : '. Использование подтверждает мастер.')].filter(Boolean).join('. ');
        if (hint.style) hint.style.overflowWrap = 'anywhere';
        if (more && hint.parentElement?.append) {
          const details = document.createElement('details');
          details.id = 'clientMilestoneRewards';
          details.style.overflowWrap = 'anywhere';
          const summary = document.createElement('summary');
          summary.textContent = rewards.length > 1 ? 'Все награды (' + rewards.length + ')' : 'Условия награды';
          details.append(summary);
          for (const row of rewards) {
            const line = document.createElement('p');
            line.textContent = [rewardText(row), terms(row), deadline(row)].filter(Boolean).join(' · ');
            details.append(line);
          }
          hint.parentElement.append(details);
        }
        if (pending.expires_at) {
          expiryTimer = setTimeout(renderCard, Math.min(2147483647, expires(pending) - now + 1));
          expiryTimer?.unref?.();
        }
        if (!orbit.classList.contains('has-session-frame')) orbit.setAttribute('aria-label', notice + `Награда доступна. ${rewardText(pending)}`);
        return;
      }
      const remaining = Math.max(0, target - progress);
      $('#clientMilestoneText').textContent = `${progress} из ${target} ${visitWord(target)}`;
      const cycleTitle = account?.reward_title || (!account?.rule_id || account.rule_id === payload.rule.id ? payload.rule.reward_title : '');
      $('#clientMilestoneHint').textContent = cycleTitle
        ? `Ещё ${remaining} ${visitWord(remaining)} до награды «${cycleTitle}»`
        : `Ещё ${remaining} ${visitWord(remaining)} до награды по условиям вашего цикла`;
      if (!orbit.classList.contains('has-session-frame')) orbit.setAttribute('aria-label', `${progress} из ${target} визитов, ещё ${remaining} до награды`);
    }

    function progressTrack(progress, target) {
      if (!target) return '';
      const marks = target <= 10
        ? Array.from({length:target}, (_,i) => i === target-1
          ? icon('gift') : i < progress ? earnedHeart : icon('heart')).join('')
        : `<progress value="${progress}" max="${target}"></progress>${icon('gift')}`;
      return `<div class="ls-track${progress === target ? ' is-complete' : ''}" aria-hidden="true">${marks}</div>`;
    }

    function renderClients() {
      const holder = $('#loyaltyBalancesList');
      if (!holder) return;
      const rows = (payload?.clients || []).map(client => {
        const account = accountByClient(client.id);
        const target = integer(account?.goal_visits || payload?.rule?.goal_visits || 0);
        const progress = Math.min(target, Math.max(0, integer(account?.progress)));
        const pending = pendingByClient.has(client.id);
        return { client, target, progress, pending };
      }).filter(row => row.progress || row.pending).sort((a,b) => Number(b.pending)-Number(a.pending) || b.progress-a.progress);
      clientsOffset = Math.min(clientsOffset,Math.max(0,Math.ceil(rows.length/pageSize)-1)*pageSize);
      holder.innerHTML = rows.length ? rows.slice(clientsOffset,clientsOffset+pageSize).map(({ client, target, progress, pending }) => `<article class="loyalty-client-row">
        <strong>${escapeHtml(client.client_name || 'Клиент')}</strong>
        ${target ? `<span class="loyalty-progress-value">${progress} из ${target}</span>` : ''}
        ${progressTrack(progress,target)}
        <small>${pending ? 'Награда доступна' : progress === target ? 'Цель достигнута' : `Ещё ${target-progress} ${visitWord(target-progress)} до награды`}</small>
      </article>`).join('') : '<div class="organization-empty"><strong>Пока нет прогресса</strong><small>Прошлые визиты автоматически не учитываются.</small></div>';
      pageControls(holder,'clients',rows.length,clientsOffset);
    }

    function renderRewards() {
      const holder = $('#loyaltyRewardsList');
      if (!holder) return;
      const rewards = activeRewards;
      rewardsOffset = Math.min(rewardsOffset,Math.max(0,Math.ceil(rewards.length/pageSize)-1)*pageSize);
      holder.innerHTML = rewards.length ? rewards.slice(rewardsOffset,rewardsOffset+pageSize).map(reward => {
        const client = clientById(reward.client_account_id);
        return `<article class="loyalty-reward-row"><div><strong>${escapeHtml(client?.client_name || 'Клиент')} · ${escapeHtml(rewardText(reward))}</strong><small>${reward.expires_at ? `До ${escapeHtml(dateText(reward.expires_at))}` : 'Без срока'}${reward.reward_terms ? ` · ${escapeHtml(reward.reward_terms)}` : ''}</small></div><button class="secondary-button" type="button" data-redeem-loyalty-reward="${escapeHtml(reward.id)}">Отметить использованной</button></article>`;
      }).join('') : '<div class="organization-empty"><strong>Пока нет наград</strong><small>Одна награда за каждую достигнутую цель.</small></div>';
      pageControls(holder,'rewards',rewards.length,rewardsOffset);
    }

    function renderHistory() {
      const holder = $('#loyaltyLedgerList'); if (!holder) return;
      const labels = { program_enabled:'Программа включена',program_disabled:'Программа выключена',rule_changed:'Правила изменены',visit_counted:'Визит засчитан',visit_reversed:'Визит отменён',reward_issued:'Награда выдана',reward_redeemed:'Награда использована',reward_expired:'Срок награды истёк',reward_voided:'Награда отозвана',manual_adjustment:'Прогресс скорректирован' };
      holder.innerHTML = (payload?.history || []).length ? payload.history.map(entry => `<article><div><strong>${escapeHtml(labels[entry.event_type] || entry.event_type)}</strong><small>${entry.client_account_id ? escapeHtml(clientById(entry.client_account_id)?.client_name || 'Клиент') : 'Общие настройки'}${entry.reason ? ` · ${escapeHtml(entry.reason)}` : ''}</small></div><time>${escapeHtml(dateText(entry.created_at))}</time></article>`).join('') : '<div class="organization-empty"><strong>История пока пуста</strong><small>Здесь останутся все изменения программы.</small></div>';
    }

    function render() {
      if(window.MinutaReferrals){referrals ||= window.MinutaReferrals.createController({db,container:$('#loyaltyWorkspace'),requireWrites,notify,getScope:()=>({organizationId:organization?.id,userId:getCurrentUser()?.id,generation:getSessionGeneration(),role:organization?.current_role})});referrals.setContext(payload?.clients||[]);}
      const enabled = Boolean(payload?.enabled);
      const rule = payload?.rule || {};
      if ($('#loyaltyEnabled')) $('#loyaltyEnabled').checked = enabled;
      if (rule.id) {
        automaticRewardTitle = false;
        const preset = [5,10,20].includes(integer(rule.goal_visits)) ? String(rule.goal_visits) : 'custom';
        $('#loyaltyGoalPreset').value = preset;
        $('#loyaltyGoalCustom').value = String(rule.goal_visits || 10);
        $('#loyaltyRewardKind').value = rule.reward_kind || 'percent';
        $('#loyaltyRewardValue').value = rule.reward_kind === 'percent' ? String(Number(rule.reward_value || 0) / 100) : String(rule.reward_value || '');
        $('#loyaltyRewardTitle').value = rule.reward_title || '';
        $('#loyaltyRewardTerms').value = rule.reward_terms || '';
        $('#loyaltyValidity').value = rule.validity_days == null ? 'none' : String(rule.validity_days);
      } else {
        automaticRewardTitle = true;
        $('#loyaltyRewardKind').value = 'percent';
        $('#loyaltyRewardValue').value = '10';
      }
      $('#loyaltyIssuedCount').textContent = String(payload?.stats?.issued || 0);
      $('#loyaltyRedeemedCount').textContent = String(payload?.stats?.redeemed || 0);
      const clients = payload?.clients || [];
      const adjustmentClient = $('#loyaltyAdjustmentClient').value;
      $('#loyaltyAdjustmentClient').innerHTML = `<option value="">Выберите клиента</option>${clients.map(client => `<option value="${escapeHtml(client.id)}">${escapeHtml(client.client_name || 'Клиент')}</option>`).join('')}`;
      if (clientsById.has(adjustmentClient)) $('#loyaltyAdjustmentClient').value = adjustmentClient;
      renderClients(); renderRewards(); renderHistory(); updateForm(); renderCard(); clearAdjustmentPreview();
      if (!softView) $('#loyaltyWorkflowStatus').textContent = enabled ? 'Программа включена. Текущие циклы сохраняют правила, с которыми начались.' : 'Программа выключена. История и выданные награды сохранены.';
      softView?.saved(payload, rewardText(rule), `За ${rule.goal_visits} ${visitWord(rule.goal_visits) === 'визит' ? 'завершённый' : 'завершённых'} ${visitWord(rule.goal_visits)}`);
      if (editing === null) editing = !rule.id;
      softView?.edit(editing);
      applyWriteAvailability?.();
    }

    async function load({ preserveSettings = false } = {}) {
      if (!organization?.id || !getCurrentUser()?.id) return false;
      const userId = getCurrentUser().id, generation = getSessionGeneration(), current = ++revision, organizationId = organization.id;
      visitsChanged = false;
      availability = 'loading';
      $('#loyaltyLoading').hidden = false; $('#loyaltyUnavailable').hidden = true;
      try {
        const { data, error } = await db.rpc('get_minuta_loyalty_program_workspace_v166', { p_organization:organizationId });
        if (error) throw error;
        if (!sessionIsCurrent(userId,generation) || current !== revision || organization?.id !== organizationId) return false;
        cardAccessDenied = false;
        payload = data || {}; indexPayload(); availability = 'ready';
        $('#loyaltyWorkspace').hidden = false; render(); return true;
      } catch (error) {
        if (!sessionIsCurrent(userId,generation) || current !== revision) return false;
        if (error?.code === '42501' || [401, 403].includes(error?.status)) cardAccessDenied = true;
        availability = 'failed';
        renderCard();
        $('#loyaltyWorkspace').hidden = !preserveSettings; $('#loyaltyUnavailable').hidden = false;
        $('#loyaltyUnavailableText').textContent = preserveSettings
          ? 'Свежие данные не загрузились. Черновик сохранён; повторите загрузку или исходное сохранение.'
          : navigator.onLine === false ? 'Нет сети. Данные не изменены; повторите после подключения.' : 'Данные не изменены. Повторите загрузку.';
        return false;
      } finally { if (current === revision) $('#loyaltyLoading').hidden = true; }
    }

    async function mutate(rpc, parameters, button, success, intent) {
      mutationIssue = '';
      mutationRejected = false;
      if (writing || !organization?.id || !requireWrites()) return false;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id;
      const scope = scopeRevision;
      const isCurrent = () => scope === scopeRevision && sessionIsCurrent(userId,generation) && organization?.id === organizationId;
      writing = true; if (button) button.disabled = true;
      const prepared = pendingIntents.get(intent?.key);
      if (prepared && prepared.requestId === intent?.requestId) prepared.submitted = true;
      try {
        const { error } = await db.rpc(rpc, parameters);
        if (error) throw error;
        if (!isCurrent()) return null;
        const refreshed = await load({ preserveSettings:rpc === 'set_minuta_loyalty_program_v166' });
        if (!isCurrent()) return null;
        if (rpc === 'set_minuta_loyalty_program_v166' && !refreshed) {
          mutationIssue = 'Не удалось подтвердить актуальные настройки. Черновик сохранён; повторите исходное действие после обновления данных.';
          return false;
        }
        clearIntent(intent);
        notify(success); return true;
      } catch (error) {
        if (!isCurrent()) return null;
        const code = String(error?.code || '');
        const known = code.startsWith('22') || code.startsWith('23') || code === '42501' || code === '55000' || code === 'P0002';
        const confirmedRejection = known && !intent?.previouslyUnconfirmed;
        mutationRejected = confirmedRejection;
        if (confirmedRejection) clearIntent(intent);
        mutationIssue = confirmedRejection ? 'Действие отклонено. Проверьте права и допустимость введённых значений.'
          : 'Не удалось подтвердить результат. Действие могло быть выполнено; обновите данные и повторите только исходное действие.';
        if (!confirmedRejection) notify(mutationIssue);
        return false;
      } finally { writing = false; if (button) button.disabled = rpc === 'confirm_minuta_loyalty_adjustment_v166' ? !adjustmentPreview?.allowed : false; }
    }

    async function submit(event) {
      if (event.target.id === 'loyaltyProgramForm') {
        event.preventDefault(); clearError('#loyaltyRuleError');
        const enabled = $('#loyaltyEnabled').checked, target = goal(), kind = $('#loyaltyRewardKind').value;
        if (enabled && (target < 2 || target > 100)) { showError('#loyaltyRuleError','Цель должна быть от 2 до 100 визитов.'); return; }
        const titleIssue = enabled ? rewardTitleIssue(kind,Number($('#loyaltyRewardValue').value),$('#loyaltyRewardTitle').value.trim()) : '';
        if (titleIssue) { showError('#loyaltyRuleError',titleIssue); softView?.revealTitle(); $('#loyaltyRewardTitle').focus(); return; }
        const parameters = { p_organization:organization.id,p_enabled:enabled,p_goal_visits:enabled?target:null,p_reward_kind:enabled?kind:null,p_reward_value:enabled?rewardValue():null,p_reward_title:enabled?$('#loyaltyRewardTitle').value.trim():null,p_reward_terms:enabled?$('#loyaltyRewardTerms').value.trim():null,p_validity_days:enabled?validity():null };
        const intent = prepareIntent('settings',parameters);
        if (intent.error) { showError('#loyaltyRuleError',intent.error); return; }
        parameters.p_request_id = intent.requestId;
        const ok = await mutate('set_minuta_loyalty_program_v166',parameters,event.submitter,enabled?'Программа лояльности сохранена':'Программа выключена; история сохранена',intent);
        if (ok === null) return;
        if (!ok) showError('#loyaltyRuleError',mutationIssue || 'Сохранение не отправлено. Проверьте доступность записи и повторите.');
        else { editing = false; softView?.edit(false,true); }
      }
      if (event.target.id === 'loyaltyAdjustmentForm') {
        event.preventDefault(); clearError('#loyaltyAdjustmentError');
        const client = $('#loyaltyAdjustmentClient').value, delta = Number($('#loyaltyAdjustmentPoints').value), reason = $('#loyaltyAdjustmentReason').value.trim();
        if (!client || !delta || reason.length < 3) { showError('#loyaltyAdjustmentError','Выберите клиента, изменение и укажите причину.'); return; }
        const preview = adjustmentPreview;
        if (!Number.isInteger(delta) || !preview?.allowed || preview.delta !== delta
          || preview.organizationId !== organization?.id || preview.clientId !== client
          || !sessionIsCurrent(preview.userId,preview.generation)) {
          showError('#loyaltyAdjustmentError','Сначала проверьте точный прогресс для этого изменения.');
          await refreshAdjustmentPreview(); return;
        }
        const parameters = {p_organization:organization.id,p_client_account:client,p_delta:delta,p_reason:reason,
          p_expected_before:preview.before,p_expected_cycle:preview.cycle_number,p_expected_rule:preview.rule_id};
        const intent = prepareIntent('adjustment',parameters);
        if (intent.error) { showError('#loyaltyAdjustmentError',intent.error); return; }
        Object.assign(parameters,intent.expectations || {});
        parameters.p_request_id = intent.requestId;
        const ok = await mutate('confirm_minuta_loyalty_adjustment_v166',parameters,event.submitter,'Прогресс скорректирован',intent);
        if (ok === null) return;
        if (ok) { event.target.reset(); clearAdjustmentPreview(); }
        else {
          showError('#loyaltyAdjustmentError',mutationIssue || 'Корректировка не отправлена. Проверьте доступность записи и повторите.');
          if (mutationRejected) await refreshAdjustmentPreview();
        }
      }
    }

    async function click(event) {
      if (event.target.closest('#editLoyaltyProgram')) { editing = true; softView?.edit(true,true); return; }
      if (event.target.closest('#reloadLoyalty')) { await load({ preserveSettings:Boolean(editing && payload) }); return; }
      const page = event.target.closest('[data-loyalty-page]');
      if (page) {
        const delta = page.dataset.direction==='previous' ? -pageSize : pageSize;
        if (page.dataset.loyaltyPage === 'clients') { clientsOffset = Math.max(0,clientsOffset+delta); renderClients(); }
        else { rewardsOffset = Math.max(0,rewardsOffset+delta); renderRewards(); }
        if (page.disabled) page.parentElement.querySelector(`[data-direction="${delta>0?'previous':'next'}"]`)?.focus();
        return;
      }
      const redeem = event.target.closest('[data-redeem-loyalty-reward]');
      if (!redeem) return;
      const reward = payload?.rewards?.find(row => row.id === redeem.dataset.redeemLoyaltyReward);
      const client = clientById(reward?.client_account_id);
      if (!reward || !availableReward(reward, Date.now()) || !confirm(`Отметить награду «${rewardText(reward)}» для ${client?.client_name || 'клиента'} использованной?`)) return;
      if (!availableReward(reward, Date.now())) {
        notify('Срок награды истёк.');
        return;
      }
      const parameters = {p_organization:organization.id,p_reward:reward.id,p_booking:null,p_reason:'Подтверждено мастером'};
      const intent = prepareIntent('redeem',parameters);
      if (intent.error) { notify(intent.error); return; }
      parameters.p_request_id = intent.requestId;
      await mutate('redeem_minuta_loyalty_reward_v166',parameters,redeem,'Награда отмечена использованной',intent);
    }

    function input(event) {
      if (event.target.id === 'loyaltyRewardTitle') automaticRewardTitle = false;
      if (event.target.closest('#loyaltyProgramForm')) { clearError('#loyaltyRuleError'); updateForm(); }
      if (event.target.closest('#loyaltyAdjustmentForm')) {
        clearError('#loyaltyAdjustmentError');
        if (['loyaltyAdjustmentClient','loyaltyAdjustmentPoints'].includes(event.target.id)) void refreshAdjustmentPreview();
      }
    }
    function change(event) {
      if (event.target.closest('#loyaltyProgramForm')) updateForm();
      if (event.target.id === 'loyaltyAdjustmentClient') void refreshAdjustmentPreview();
    }
    function bind() {
      softView = mountSoftView($);
      const form = $('#loyaltyAdjustmentForm');
      if (form && !$('#loyaltyAdjustmentPreview')) {
        const input = $('#loyaltyAdjustmentPoints');
        if (input?.parentElement?.firstChild?.nodeType === 3) input.parentElement.firstChild.textContent = 'Изменить на, визитов';
        const preview = document.createElement('p');
        preview.id = 'loyaltyAdjustmentPreview'; preview.className = 'loyalty-form-help';
        preview.setAttribute('role','status'); preview.setAttribute('aria-live','polite');
        form.insertBefore(preview,$('#loyaltyAdjustmentError')); clearAdjustmentPreview();
      }
      document.addEventListener('submit',submit); document.addEventListener('click',click);
      document.addEventListener('input',input); document.addEventListener('change',change);
    }
    function reset() {
      accessRead = null;
      suspendedOrganizationId = null;
      visitsChanged = false;
      referrals?.reset();scopeRevision+=1;organization=null;payload=null;indexPayload();pendingIntents.clear();clientsOffset=0;rewardsOffset=0;availability='idle';revision+=1;setClient(null);automaticRewardTitle=false;editing=null;clearAdjustmentPreview();$('#loyaltyWorkspace')?.setAttribute('hidden',''); }
    async function setOrganization(next) {
      // Losing access also invalidates an in-flight refresh of the same organization.
      if (next?.id && !['owner','admin'].includes(next.current_role)
          && (next.current_role || organization?.current_role || suspendedOrganizationId)) {
        reset();
        suspendedOrganizationId = next.id;
        for (const id of ['loyaltyLoading','loyaltyUnavailable','loyaltyWorkspace']) {
          const node = $('#' + id);
          if (node) node.hidden = true;
        }
        for (const id of ['loyaltyBalancesList','loyaltyRewardsList','loyaltyLedgerList','loyaltyAdjustmentClient']) {
          const node = $('#' + id);
          if (node) node.innerHTML = '';
        }
        return false;
      }
      if (next?.id !== organization?.id || next?.current_role !== organization?.current_role) {
        scopeRevision+=1;
        setClient(null);
      }
      // Never reuse a pre-demotion reward when the card becomes accessible again.
      if (!visitsChanged && accessRead?.scope === scopeRevision) return accessRead.promise;
      const regainedAccess = next?.id && next.id === organization?.id && ['owner','admin'].includes(next?.current_role)
        && !['owner','admin'].includes(organization?.current_role);
      const refresh = regainedAccess || visitsChanged || (next?.id && next.id === suspendedOrganizationId);
      suspendedOrganizationId = null;
      if (next?.id && organization?.id === next.id && payload && !refresh) { organization=next; render(); return true; }
      clearAdjustmentPreview();
      organization=next || null; payload=null; indexPayload(); clientsOffset=0; rewardsOffset=0; editing=null; if (!organization?.id) { reset(); return false; }
      if (!refresh) return load();
      const read = { scope:scopeRevision, promise:load() };
      accessRead = read;
      try { return await read.promise; }
      finally { if (accessRead === read) accessRead = null; }
    }
    function setClient(client) { selectedClient=client || null; renderCard(); }
    return { bind,load,reset,setOrganization,setClient,captureVisitChange,get availability(){return availability;},get payload(){return payload;} };
  }

  window.MinutaLoyalty = { createController };
})();
