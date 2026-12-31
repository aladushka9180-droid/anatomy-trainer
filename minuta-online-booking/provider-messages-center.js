(function initializeProviderMessagesCenter(global) {
  'use strict';

  const core = global.MinutaMessagesCore;
  const providerMounts = new WeakMap();
  const PROVIDER_RPC_MAP = Object.freeze({
    capability:'get_minuta_message_capability_v162',
    setCapability:'set_minuta_message_center_settings_v162',
    openConversation:'open_minuta_provider_conversation_v162',
    listConversations:'list_minuta_provider_conversations_v162',
    timeline:'get_minuta_provider_message_timeline_v162',
    send:'send_minuta_provider_message_v162',
    markRead:'mark_minuta_provider_message_read_v162',
    proposeAction:'propose_minuta_message_action_v162',
    openSupport:'open_minuta_provider_support_v162'
  });

  const ACTION_LABELS = Object.freeze({
    propose_time:'Предложить другое время',
    send_address:'Отправить адрес',
    send_preparation:'Отправить подготовку',
    visit_context:'Показать маршрут визита'
  });

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
    })[character]);
  }

  function rows(value) {
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.items)) return value.items;
    if (Array.isArray(value?.conversations)) return value.conversations;
    if (Array.isArray(value?.timeline)) return value.timeline;
    return [];
  }

  function unwrap(value) {
    return Array.isArray(value) && value.length === 1 ? value[0] : value;
  }

  function rpcError(result, name) {
    if (result?.error) throw Object.assign(new Error(result.error.message || `${name}_failed`), result.error);
    return result?.data;
  }

  function conversationFromRow(item) {
    return core.normalizeConversation({
      id:item?.conversation_id || item?.id,
      kind:item?.conversation_kind || item?.kind,
      title:item?.title || item?.counterparty_name || item?.client_name || (item?.kind === 'support' ? 'Поддержка Eldion' : 'Клиент'),
      subtitle:item?.state === 'closed' && (item?.conversation_kind || item?.kind) === 'support' ? 'Обращение завершено' : item?.subtitle || item?.booking_summary || item?.service_name,
      preview:item?.last_message_preview || item?.last_preview || item?.preview,
      updated_at:item?.last_activity_at || item?.updated_at,
      unread_count:item?.unread_count ?? 0,
      booking:item?.booking || (item?.booking_code ? item : null),
      can_send:item?.can_send !== false && item?.state !== 'closed',
      archived:item?.archived === true
    });
  }

  function actionFromTimeline(item) {
    if (!item) return null;
    const kind = item.action_type || item.action?.action_type || item.action?.kind;
    return {
      id:item.action_id || item.action?.action_id || item.action?.id || item.id,
      kind,
      title:item.action_title || item.action?.title || item.action?.payload?.title,
      summary:item.action_summary || item.action?.summary || item.action?.payload?.summary || item.action?.payload?.body
        || (item.action?.payload?.target_date ? `Новое время: ${item.action.payload.target_date}, ${String(item.action.payload.target_time || '').slice(0, 5)}` : ''),
      confirm_label:item.confirm_label || item.action?.confirm_label,
      state:(item.action_state || item.action?.state) === 'proposed' ? 'available' : (item.action_state || item.action?.state)
    };
  }

  function messageFromRow(item) {
    const entryKind = item?.entry_kind || item?.item_type || item?.kind;
    const inferredKind = entryKind === 'message'
      ? (item?.action ? 'action' : item?.message_kind === 'voice' ? 'voice' : item?.message_kind === 'attachment' ? 'attachment' : 'human')
      : entryKind;
    const senderRole = String(item?.sender_role || '');
    const authorKind = item?.sender_kind || item?.actor_kind || item?.author_kind
      || (entryKind === 'system' ? 'system' : senderRole === 'client' ? 'client' : senderRole === 'support' ? 'support' : 'provider');
    return core.normalizeMessage({
      ...item,
      id:item?.message_id || item?.event_id || item?.id || (entryKind === 'system' ? `system:${item?.conversation_id || item?.conversation}:${item?.sequence}` : ''),
      conversation_id:item?.conversation_id || item?.conversation,
      kind:inferredKind,
      author_kind:authorKind,
      author_label:item?.sender_label || item?.actor_label || item?.author_label,
      body:item?.body || item?.event_text || item?.summary || item?.event_type,
      created_at:item?.created_at || item?.sent_at,
      action:actionFromTimeline(item),
      media:item?.media
    });
  }

  function normalizeConversationEnvelope(data) {
    const source = unwrap(data);
    const conversations = rows(source).map(conversationFromRow);
    if (conversations.some(item => !item)) throw new Error('conversation_response_invalid');
    return {
      items:conversations,
      next_cursor:source?.next_cursor || null,
      before_activity:source?.next_before_activity || null,
      before_id:source?.next_before_id || null
    };
  }

  function normalizeTimelineEnvelope(data, conversationId) {
    const source = unwrap(data);
    const mismatched = item => (item?.conversation_id !== undefined && item.conversation_id !== conversationId)
      || (item?.conversation !== undefined && item.conversation !== conversationId);
    if (mismatched(source) || rows(source).some(mismatched)) throw new Error('timeline_response_invalid');
    const messages = rows(source).map(item => messageFromRow({ ...item, conversation_id:conversationId }));
    if (messages.some(item => !item || item.conversation_id !== conversationId)) throw new Error('timeline_response_invalid');
    return {
      items:messages,
      before_sequence:source?.has_more === true ? source?.first_sequence || messages[0]?.sequence || null : source?.next_before_sequence || null,
      after_sequence:source?.last_sequence || messages.at(-1)?.sequence || 0
    };
  }

  function createProviderBridge({ db, organizationId, rpcMap = {} }) {
    if (!db || !core.identifier(organizationId)) throw new Error('provider_message_context_required');
    const map = Object.freeze({ ...PROVIDER_RPC_MAP, ...rpcMap });
    const call = async (name, parameters) => rpcError(await db.rpc(map[name], parameters), map[name]);
    return Object.freeze({
      async capability() {
        const data = unwrap(await call('capability', { p_organization:organizationId }));
        if (!data || String(data.organization_id || organizationId) !== organizationId) throw new Error('message_capability_invalid');
        return {
          enabled:data.enabled === true || data.client_chat_enabled === true,
          media_enabled:data.media_enabled === true,
          transcription_enabled:data.transcription_enabled === true,
          support_enabled:data.support_enabled === true,
          reason:String(data.reason || '')
        };
      },
      async setCapability({ enabled, supportEnabled = false }) {
        const data = unwrap(await call('setCapability', {
          p_organization:organizationId,
          p_client_chat_enabled:enabled === true,
          p_support_enabled:supportEnabled === true
        }));
        return {
          enabled:data?.enabled === true || data?.client_chat_enabled === true,
          media_enabled:data?.media_enabled === true,
          transcription_enabled:data?.transcription_enabled === true,
          support_enabled:data?.support_enabled === true,
          reason:String(data?.reason || '')
        };
      },
      async listConversations({ beforeActivity = null, beforeId = null, query = '' } = {}) {
        const data = await call('listConversations', {
          p_organization:organizationId,
          p_before_activity:beforeActivity,
          p_before_id:beforeId,
          p_limit:50,
          p_query:String(query || '').slice(0, 120)
        });
        return normalizeConversationEnvelope(data);
      },
      async openConversation({ bookingCode, requestId }) {
        const data = unwrap(await call('openConversation', {
          p_organization:organizationId,
          p_booking:String(bookingCode || ''),
          p_request_id:requestId
        }));
        const conversationId = core.identifier(data?.conversation_id);
        if (!conversationId || data?.kind !== 'client' || data?.booking_id !== String(bookingCode || '')) throw new Error('conversation_open_unconfirmed');
        return { ...data,conversation_id:conversationId };
      },
      async timeline({ conversationId, afterSequence = null, beforeSequence = null }) {
        const data = await call('timeline', {
          p_conversation:conversationId,
          p_after_sequence:afterSequence,
          p_before_sequence:beforeSequence,
          p_limit:100
        });
        return normalizeTimelineEnvelope(data, conversationId);
      },
      async send({ conversation_id, client_request_id, body, author_kind = 'provider' }) {
        const data = unwrap(await call('send', {
          p_conversation:conversation_id,
          p_request_id:client_request_id,
          p_body:body
        }));
        core.checkSendReceipt(data, conversation_id, client_request_id);
        const message = messageFromRow({ ...data, body, author_kind, entry_kind:'message' });
        if (!message) throw new Error('message_ack_unconfirmed');
        return message;
      },
      async lookup({ conversationId, requestId }) {
        const timeline = await this.timeline({ conversationId, afterSequence:null, beforeSequence:Number.MAX_SAFE_INTEGER });
        return timeline.items.find(item => item.client_request_id === requestId) || null;
      },
      async markRead({ conversationId, sequence }) {
        return unwrap(await call('markRead', { p_conversation:conversationId, p_sequence:sequence }));
      },
      async proposeAction({ conversationId, bookingCode, requestId, actionType, payload }) {
        return unwrap(await call('proposeAction', {
          p_conversation:conversationId,
          p_booking:String(bookingCode || ''),
          p_request_id:requestId,
          p_action_type:actionType,
          p_payload:payload || {}
        }));
      },
      async openSupport({ requestId, message, diagnostics, diagnosticsConsent }) {
        const data = unwrap(await call('openSupport', {
          p_organization:organizationId,
          p_request_id:requestId,
          p_message:message,
          p_diagnostics:diagnosticsConsent ? Object.fromEntries((diagnostics || []).map(item => [item.key, item.value])) : {},
          p_diagnostics_consent:diagnosticsConsent === true
        }));
        return conversationFromRow(data) || data;
      }
    });
  }

  function formatMoment(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleString('ru-RU', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
  }

  function initials(value) {
    const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
    return (parts.slice(0, 2).map(part => part[0]).join('') || 'С').toUpperCase();
  }

  function statusLabel(item) {
    if (!item.local) return item.read_at ? 'прочитано' : '';
    return ({
      'queued-offline':'ждёт интернет', sending:'отправляется', checking:'проверяем отправку',
      sent:'отправлено', failed:item.lost_ack ? 'результат не подтверждён' : 'не отправлено'
    })[item.status] || '';
  }

  function actorSide(item, actorKind) {
    if (item.author_kind === 'system') return 'system';
    if (actorKind === 'client' && item.author_kind === 'client') return 'client-self';
    if (actorKind === 'support' && item.author_kind === 'support') return 'client-self';
    return item.author_kind === 'provider' && actorKind !== 'provider' ? 'client' : item.author_kind;
  }

  function messageMarkup(item, actorKind) {
    if (item.kind === 'system') {
      return `<li class="message-center-entry message-center-system" role="note"><div class="message-center-system-line"><strong>${escapeHtml(item.body)}</strong>${item.author_label ? ` · ${escapeHtml(item.author_label)}` : ''} · ${escapeHtml(formatMoment(item.created_at))}</div></li>`;
    }
    if (item.kind === 'action' && item.action) {
      const requiresConfirmation = item.action.kind === 'propose_time';
      const actionable = requiresConfirmation && actorKind === 'client' && item.action.state === 'available';
      const footer = requiresConfirmation
        ? `<button type="button" data-message-action="${escapeHtml(item.action.id)}" ${actionable ? '' : 'disabled'}>${escapeHtml(actionable ? item.action.confirm_label : item.action.state === 'applied' ? 'Выполнено' : item.action.state === 'available' ? 'Ожидает подтверждения клиента' : 'Недоступно')}</button>`
        : '<span class="message-center-action-note">Информация по записи</span>';
      return `<li class="message-center-entry" data-author="${escapeHtml(actorSide(item, actorKind))}"><article class="message-center-action-card"><small>Действие по записи</small><strong>${escapeHtml(item.action.title || ACTION_LABELS[item.action.kind] || 'Предложение')}</strong><p>${escapeHtml(item.action.summary || item.body)}</p>${footer}</article></li>`;
    }
    const media = item.kind === 'voice' || item.kind === 'attachment';
    const transcript = item.media?.transcript_state === 'ready' && item.media.transcript
      ? `<details class="message-center-transcript"><summary>Расшифровка</summary><p>${escapeHtml(item.media.transcript)}</p></details>`
      : item.kind === 'voice' ? `<span class="message-center-media-status">${item.media?.transcript_state === 'failed' ? 'Расшифровка не удалась' : item.media?.transcript_state === 'processing' ? 'Расшифровка готовится' : 'Расшифровка недоступна'}</span>` : '';
    const retry = item.local && item.status === 'failed'
      ? `<button class="message-center-retry" type="button" data-message-retry="${escapeHtml(item.client_request_id)}">Повторить безопасно</button>` : '';
    return `<li class="message-center-entry" data-author="${escapeHtml(actorSide(item, actorKind))}"><article class="message-center-bubble">${media ? `<div class="message-center-media"><strong>${escapeHtml(item.media?.label || (item.kind === 'voice' ? 'Голосовое сообщение' : 'Вложение'))}</strong>${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}${transcript}</div>` : `<p>${escapeHtml(item.body)}</p>`}<div class="message-center-message-meta"><time datetime="${escapeHtml(item.created_at)}">${escapeHtml(formatMoment(item.created_at))}</time><span class="message-center-message-status" data-status="${escapeHtml(item.status)}">${escapeHtml(statusLabel(item))}</span></div>${retry}</article></li>`;
  }

  function createMessageCenter(options) {
    const root = options.root;
    const bridge = options.bridge;
    const actorKind = ['client','support'].includes(options.actorKind) ? options.actorKind : 'provider';
    const productName = actorKind !== 'client' ? 'Eldion Pro' : 'Eldion';
    const conversationTitle = item => item?.kind === 'support' && /^(?:Поддержка (?:Prime ?Time|Eldion)(?: Pro)?)$/.test(item.title || '') ? `Поддержка ${productName}` : item?.title || '';
    if (!root || !bridge || !core) throw new Error('message_center_contract_required');
    let destroyed = false;
    function isActive() {
      try { return !destroyed && !options.signal?.aborted && (typeof options.isCurrent !== 'function' || options.isCurrent()); }
      catch { return false; }
    }
    if (!isActive()) throw new Error('message_center_context_stale');
    const scope = core.identifier(options.scope) || actorKind;
    const canManageSettings = actorKind === 'provider' && options.canManageSettings === true && typeof bridge.setCapability === 'function';
    let storage = options.storage;
    try { storage ||= global.sessionStorage; } catch { /* the composer keeps unsaved text */ }
    const outbox = core.createOutbox({ storage, scope });
    const drafts = new Map();
    let draftId = '';
    let composing = false;
    let openRevision = 0;
    let awaitingBooking = Boolean(options.pendingBooking);
    let listRevision = 0;
    let flushing = false;
    // Core persists before deliver resumes, so retirement must guard those writes too.
    const deliveryOutbox = Object.freeze({
      update:(requestId, patch) => isActive() ? outbox.update(requestId, patch) : null,
      acknowledge:requestId => { if (isActive()) outbox.acknowledge(requestId); }
    });
    let capability = { enabled:false, media_enabled:false, transcription_enabled:false, support_enabled:false };
    let conversations = [];
    let selectedId = core.identifier(options.initialConversationId);
    let messages = [];
    let afterSequence = 0;
    let beforeSequence = null;
    let conversationCursor = null;
    let listExpanded = false;
    let loading = false;
    let timelineRevision = 0;
    let pendingTimelineRevision = 0;
    let timelineConversationId = '';
    let query = '';
    let unreadOnly = false;
    let conversationKind = actorKind === 'support' ? 'support' : 'client';
    const supportDrafts = new Map();
    let supportForm = null;
    let supportBookingContext = null;
    const pendingSupportOperations = new Map();
    let pollTimer = null;
    let lastDialogTrigger = null;
    let preparedAction = null;
    const callbacks = new Map();
    const listeners = [];
    function listen(target, type, handler) {
      target.addEventListener(type, handler);
      listeners.push([target, type, handler]);
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      drafts.clear();
      unbindInput();
      supportDrafts.clear();
      supportForm = null;
      timelineRevision += 1;
      clearTimeout(pollTimer);
      callbacks.forEach(clearTimeout);
      listeners.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
      listeners.length = 0;
    }

    root.classList.add('message-center');
    root.innerHTML = `<section class="message-center-shell" aria-labelledby="messageCenterTitle">
      <header class="message-center-heading"><div class="message-center-heading-copy"><small class="message-center-eyebrow">${actorKind === 'support' ? 'Рабочее место поддержки' : actorKind === 'provider' ? 'Связь с клиентами' : 'Личный раздел'}</small><h1 id="messageCenterTitle" tabindex="-1">${actorKind === 'support' ? 'Обращения' : 'Сообщения'}</h1><p>${actorKind === 'support' ? 'Обращения пользователей и ответы сотрудников поддержки.' : `${actorKind === 'client' ? 'Переписка с мастерами' : 'Переписка с клиентами'} и техподдержка ${productName} в одном разделе.`}</p>${actorKind === 'provider' ? '<nav class="message-center-context-links" aria-label="Связанные разделы"><button type="button" data-provider-view="notifications">Доставка уведомлений</button><button type="button" data-open-notification-templates>Шаблоны сообщений</button></nav>' : ''}</div><span class="message-center-state" data-message-connection role="status" aria-live="polite">Проверяем доступ…</span></header>
      <nav class="message-center-kinds" aria-label="Тип переписки" ${actorKind === 'support' ? 'hidden' : ''}><button type="button" data-message-kind="client" aria-pressed="true">${actorKind === 'client' ? 'Мои записи' : 'Клиенты'}</button><button type="button" data-message-kind="support" aria-pressed="false">Техподдержка</button></nav>
      <div class="message-center-toolbar"><label class="message-center-search"><span class="sr-only">Поиск диалогов</span><svg aria-hidden="true"><use href="ui-icons.svg#icon-search"></use></svg><input type="search" maxlength="80" placeholder="Найти клиента или запись" data-message-search></label><label class="message-center-unread"><input type="checkbox" data-message-unread><span>Только непрочитанные</span></label>${canManageSettings ? '<button type="button" class="message-center-settings" data-message-enable>Настроить сообщения</button>' : ''}</div>
      <div class="message-center-notice" data-message-notice hidden><div><strong data-message-notice-title></strong><span data-message-notice-text></span></div><div class="message-center-notice-actions"><button type="button" data-message-reload>Повторить</button></div></div>
      <div class="message-center-workspace" data-message-workspace data-mobile-pane="list">
        <aside class="message-center-conversations" aria-label="Диалоги"><div class="message-center-conversation-head"><strong>Диалоги</strong><span data-message-total>0</span></div><ul class="message-center-list" data-message-list></ul><button type="button" class="message-center-page-more" data-message-more-conversations hidden>Загрузить ещё диалоги</button><div class="message-center-support-cta" data-message-support-cta hidden><p>Ответ сотрудника поддержки появится в этом же диалоге.</p><button type="button" data-message-open-support>Поддержка ${productName}</button></div></aside>
        <section class="message-center-thread" aria-labelledby="messageThreadTitle"><header class="message-center-thread-head"><button class="message-center-back" type="button" data-message-back aria-label="Назад к диалогам"><svg aria-hidden="true"><use href="ui-icons.svg#icon-arrow-left"></use></svg></button><div class="message-center-thread-title"><strong id="messageThreadTitle" tabindex="-1">Выберите диалог</strong><span data-message-thread-subtitle></span></div><a class="message-center-booking-link" data-message-booking-link href="my-bookings.html" hidden>Запись</a><details class="message-center-thread-actions" data-message-provider-actions hidden><summary>Действия</summary><div>${Object.entries(ACTION_LABELS).map(([key,label]) => `<button type="button" data-message-propose="${key}">${escapeHtml(label)}</button>`).join('')}</div></details>${actorKind === 'support' ? '<button type="button" data-message-claim hidden>Взять в работу</button><button type="button" data-message-resolve hidden>Завершить обращение</button>' : ''}<button type="button" class="message-center-page-more" data-message-older hidden>Показать предыдущие сообщения</button></header>
          <ol class="message-center-timeline" data-message-timeline aria-live="polite" aria-busy="false"><li class="message-center-empty"><div><strong>Выберите диалог</strong><p>Здесь появится переписка и контекст записи.</p></div></li></ol>
          <form class="message-center-composer" data-message-composer hidden><div class="message-center-composer-row"><button class="message-center-media-button" type="button" disabled aria-describedby="messageMediaAvailability" title="Вложения пока недоступны"><span aria-hidden="true">＋</span><span class="sr-only">Добавить вложение — недоступно</span></button><label><span class="sr-only">Сообщение</span><textarea data-message-input rows="1" maxlength="4000" placeholder="Сообщение…"></textarea></label><button class="message-center-send" type="submit" aria-label="Отправить сообщение"><svg aria-hidden="true"><use href="ui-icons.svg#icon-arrow-right"></use></svg></button></div><small class="message-center-media-help" id="messageMediaAvailability" data-message-media-help>Вложения, голос и расшифровка пока недоступны.</small></form>
        </section>
      </div>
      <dialog class="message-center-dialog" data-message-confirm-dialog aria-labelledby="messageConfirmTitle"><form method="dialog" data-message-confirm-form><header class="message-center-dialog-head"><h2 id="messageConfirmTitle">Подтвердите действие</h2><button class="message-center-dialog-close" type="button" data-message-dialog-close aria-label="Закрыть">×</button></header><div class="message-center-dialog-body"><p data-message-confirm-summary></p><div data-message-proposed-time hidden><label>Дата<input type="date" data-message-action-date></label><label>Время<input type="time" data-message-action-time></label></div><div data-message-action-note hidden><label><span data-message-action-note-label>Текст для клиента</span><textarea maxlength="2000" rows="4" data-message-action-note-input></textarea></label></div><p class="message-center-dialog-error" data-message-confirm-error role="alert" hidden></p></div><footer class="message-center-dialog-actions"><button type="button" data-message-dialog-close>Отмена</button><button type="submit" data-message-confirm-submit>Подтвердить</button></footer></form></dialog>
      <dialog class="message-center-dialog" data-message-support-dialog aria-labelledby="messageSupportTitle"><form method="dialog" data-message-support-form><header class="message-center-dialog-head"><h2 id="messageSupportTitle">Поддержка Eldion</h2><button class="message-center-dialog-close" type="button" data-message-dialog-close aria-label="Закрыть">×</button></header><div class="message-center-dialog-body"><p>Опишите вопрос. Ничего не будет отправлено, пока вы не нажмёте «Передать человеку».</p><label>Сообщение<textarea maxlength="2000" required data-message-support-text></textarea></label><details class="message-center-diagnostics"><summary>Что можно приложить</summary><ul data-message-diagnostics></ul></details><label class="message-center-consent"><input type="checkbox" data-message-diagnostics-consent><span>Разрешаю приложить только перечисленную диагностику. Логи, секреты и персональные данные не отправляются.</span></label><p class="message-center-dialog-error" data-message-support-error role="alert" hidden></p></div><footer class="message-center-dialog-actions"><button type="button" data-message-dialog-close>Не отправлять</button><button type="submit">Передать человеку</button></footer></form></dialog>
      <dialog class="message-center-dialog" data-message-settings-dialog aria-labelledby="messageSettingsTitle"><form method="dialog" data-message-settings-form><header class="message-center-dialog-head"><h2 id="messageSettingsTitle">Настроить сообщения</h2><button class="message-center-dialog-close" type="button" data-message-dialog-close aria-label="Закрыть">×</button></header><div class="message-center-dialog-body"><label class="message-center-consent"><input type="checkbox" data-message-settings-client><span>Переписка с клиентами по записям</span></label><label class="message-center-consent"><input type="checkbox" data-message-settings-support><span>Обращения в техподдержку Eldion Pro</span></label><p>Никаких сообщений автоматически отправлено не будет.</p><p class="message-center-dialog-error" data-message-settings-error role="alert" hidden></p></div><footer class="message-center-dialog-actions"><button type="button" data-message-dialog-close>Отмена</button><button type="submit" data-message-settings-submit>Сохранить</button></footer></form></dialog>
    </section>`;

    const find = selector => root.querySelector(selector);
    const listNode = find('[data-message-list]');
    const timelineNode = find('[data-message-timeline]');
    const workspace = find('[data-message-workspace]');
    const composer = find('[data-message-composer]');
    let input = find('[data-message-input]');

    function setConnection(state, label) {
      if (!isActive()) return;
      const node = find('[data-message-connection]');
      node.dataset.state = state;
      node.textContent = label;
    }

    function setNotice(title = '', body = '') {
      if (!isActive()) return;
      const node = find('[data-message-notice]');
      node.hidden = !title;
      find('[data-message-notice-title]').textContent = title;
      find('[data-message-notice-text]').textContent = body;
    }

    function visibleConversations() {
      return conversations.filter(item => item.kind === conversationKind && (!unreadOnly || item.unread_count > 0)
        && (!query || `${conversationTitle(item)} ${item.subtitle} ${item.preview} ${item.booking?.booking_code || ''}`.toLocaleLowerCase('ru-RU').includes(query)));
    }

    function renderConversationList() {
      if (!isActive()) return;
      root.querySelectorAll('[data-message-kind]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.messageKind === conversationKind)));
      find('[data-message-support-cta]').hidden = actorKind === 'support' || conversationKind !== 'support' || capability.support_enabled !== true;
      find('[data-message-search]').placeholder = conversationKind === 'support' ? 'Найти обращение' : actorKind === 'client' ? 'Найти мастера или запись' : 'Найти клиента или запись';
      const items = visibleConversations();
      find('[data-message-total]').textContent = String(items.length);
      if (!items.length) {
        if (conversationCursor) {
          listNode.innerHTML = '<li class="message-center-empty"><div><strong>Среди загруженных диалогов совпадений нет</strong><p>Загрузите следующую страницу.</p></div></li>';
          return;
        }
        listNode.innerHTML = `<li class="message-center-empty"><div><strong>${query || unreadOnly ? 'Ничего не найдено' : conversationKind === 'support' ? 'Обращений пока нет' : 'Диалогов пока нет'}</strong><p>${query || unreadOnly ? 'Измените поиск или фильтр.' : conversationKind === 'support' ? actorKind === 'support' ? 'Здесь появятся доступные вам обращения.' : capability.support_enabled ? 'Опишите вопрос, чтобы начать разговор с поддержкой.' : 'Обращения в поддержку пока выключены.' : 'Переписка появится после открытия диалога по записи.'}</p></div></li>`;
        return;
      }
      listNode.innerHTML = items.map(item => `<li><button type="button" data-message-conversation="${escapeHtml(item.id)}" aria-current="${item.id === selectedId}">${(item.kind === 'client' && options.renderClientAvatar?.(item)) || `<span class="message-center-avatar" aria-hidden="true">${escapeHtml(item.kind === 'support' ? 'E' : initials(item.title))}</span>`}<span class="message-center-list-copy"><strong>${escapeHtml(conversationTitle(item))}</strong><span>${escapeHtml(item.preview || item.subtitle || 'Диалог открыт')}</span></span><span class="message-center-list-meta"><time datetime="${escapeHtml(item.updated_at)}">${escapeHtml(formatMoment(item.updated_at))}</time>${item.unread_count ? `<b class="message-center-unread-count" aria-label="Непрочитанных: ${item.unread_count}">${item.unread_count > 99 ? '99+' : item.unread_count}</b>` : ''}</span></button></li>`).join('');
    }

    function selectedConversation() {
      return conversations.find(item => item.id === selectedId) || null;
    }

    function renderTimeline({ preserveScroll = false, prepend = false } = {}) {
      if (!isActive()) return;
      const conversation = selectedConversation();
      const merged = core.mergeMessages(messages.filter(item => item.conversation_id === selectedId), outbox.list(selectedId));
      const previousTop = timelineNode.scrollTop;
      const previousBottom = timelineNode.scrollHeight - previousTop;
      const following = previousBottom <= timelineNode.clientHeight + 2;
      if (!conversation) {
        timelineNode.innerHTML = '<li class="message-center-empty"><div><strong>Выберите диалог</strong><p>Здесь появится переписка и контекст записи.</p></div></li>';
        return;
      }
      timelineNode.innerHTML = merged.length
        ? merged.map(item => messageMarkup(item, actorKind)).join('')
        : '<li class="message-center-empty"><div><strong>Начните разговор</strong><p>Сообщение появится только после подтверждения сервером.</p></div></li>';
      if (prepend) timelineNode.scrollTop = Math.max(0, timelineNode.scrollHeight - previousBottom);
      else if (preserveScroll && !following) timelineNode.scrollTop = previousTop;
      else timelineNode.scrollTop = timelineNode.scrollHeight;
    }

    function renderThreadHeader() {
      if (!isActive()) return;
      const conversation = selectedConversation();
      if (draftId !== selectedId) {
        if (draftId && input.value) drafts.set(draftId, input.value);
        else drafts.delete(draftId);
        // Chromium can refocus a blurred textarea on a late IME commit. Retire that node.
        if (composing) {
          unbindInput();
          const next = input.cloneNode(false);
          input.replaceWith(next);
          input = next;
          composing = false;
          bindInput();
        }
        draftId = selectedId;
        input.value = drafts.get(draftId) || '';
        find('[data-message-provider-actions]').open = false;
        if (preparedAction) {
          preparedAction = null;
          closeDialog(find('[data-message-confirm-dialog]'));
        }
      }
      if (conversation?.kind === 'client') supportBookingContext = conversation.booking?.booking_code || '';
      find('[data-message-older]').hidden = !conversation || !beforeSequence;
      find('#messageThreadTitle').textContent = conversationTitle(conversation) || 'Выберите диалог';
      find('[data-message-thread-subtitle]').textContent = conversation?.subtitle || (conversation?.kind === 'support' ? 'Отдельный канал поддержки' : '');
      const bookingLink = find('[data-message-booking-link]');
      bookingLink.hidden = !conversation?.booking?.booking_code;
      if (!bookingLink.hidden) {
        const url = new URL(options.bookingReturnUrl || (actorKind === 'provider' ? 'provider.html?section=bookings' : 'my-bookings.html'), global.location?.href || 'https://example.invalid/');
        url.searchParams.set('booking', conversation.booking.booking_code);
        bookingLink.href = `${url.pathname}${url.search}`;
      }
      const actions = find('[data-message-provider-actions]');
      actions.hidden = actorKind !== 'provider' || !conversation?.booking || !conversation.can_send;
      const available = conversation?.kind === 'support' && actorKind !== 'support' ? capability.support_enabled : capability.enabled;
      composer.hidden = !conversation || !conversation.can_send || available !== true;
      input.disabled = composer.hidden;
      if (actorKind === 'support') {
        find('[data-message-claim]').hidden = !conversation || bridge.requestState?.(conversation.id) !== 'waiting_for_human';
        find('[data-message-resolve]').hidden = !conversation?.can_send;
      }
    }

    // Includes [data-provider-panel][hidden] and hidden hosts of the client and support views.
    const panelHidden = () => !!root.closest?.('[hidden]');
    async function loadConversations({ keepSelection = true, more = false, poll = false, returning = false } = {}) {
      if (!isActive() || (loading && (poll || more))) return false;
      const request = ++listRevision;
      const selection = openRevision;
      loading = true;
      const indicate = () => setConnection(navigator.onLine ? 'loading' : 'offline', navigator.onLine ? 'Обновляем…' : 'Нет сети');
      const indicator = returning && conversations.length && navigator.onLine
        ? setTimeout(() => { if (isActive() && request === listRevision && panelVisible()) indicate(); }, 450)
        : null;
      if (indicator === null) indicate();
      try {
        if (!navigator.onLine) throw new Error('offline');
        const previous = selectedId, revision = timelineRevision, requestedQuery = query;
        const response = await bridge.listConversations({ query:query.trim(),beforeActivity:more ? conversationCursor?.before_activity : null,beforeId:more ? conversationCursor?.before_id : null });
        clearTimeout(indicator);
        if (!isActive() || request !== listRevision || (poll && !panelVisible())) return false;
        if (requestedQuery !== query || selection !== openRevision || (poll && (revision !== timelineRevision || selectedId !== previous))) {
          setConnection(navigator.onLine ? 'online' : 'offline', navigator.onLine ? 'Синхронизировано' : 'Нет сети');
          return false;
        }
        const preservePages = listExpanded && keepSelection && !more;
        conversations = more || preservePages ? [...new Map([...conversations,...response.items].map(item => [item.id,item])).values()] : response.items;
        if (!preservePages) conversationCursor = response.next_cursor;
        if (more) listExpanded = true;
        find('[data-message-more-conversations]').hidden = !conversationCursor;
        if (!keepSelection || !conversations.some(item => item.id === selectedId && item.kind === conversationKind)) {
          selectedId = awaitingBooking ? '' : visibleConversations()[0]?.id || ''; messages = []; afterSequence = 0; beforeSequence = null;
        }
        renderConversationList();
        renderThreadHeader();
        setNotice();
        setConnection('online', 'Синхронизировано');
        if (selectedId && threadVisible()) {
          const resume = returning && afterSequence > 0 && timelineConversationId === selectedId;
          await loadTimeline({ focus:false, incremental:(poll || resume) && selectedId === previous, poll });
        }
        else renderTimeline();
        return true;
      } catch (error) {
        if (!isActive() || request !== listRevision || (poll && !panelVisible())) return false;
        const offline = !navigator.onLine || core.connectionFailure(error);
        setConnection(offline ? 'offline' : 'error', offline ? 'Нет сети' : 'Не удалось обновить');
        setNotice(offline ? 'Работаем без сети' : 'Сообщения временно недоступны', offline ? 'Черновик можно сохранить. Отправка продолжится после подключения.' : `Другие разделы ${productName} продолжают работать.`);
        if (!conversations.length) listNode.innerHTML = `<li class="message-center-error"><div><strong>${offline ? 'Нет соединения' : 'Не удалось загрузить диалоги'}</strong><p>Повторите безопасно: сообщения не будут дублироваться.</p><button type="button" data-message-reload>Повторить</button></div></li>`;
        return false;
      } finally { clearTimeout(indicator); if (request === listRevision) loading = false; }
    }

    async function loadTimeline({ focus = false, incremental = false, older = false, poll = false } = {}) {
      if (!isActive() || !panelVisible()) return false;
      const conversation = selectedConversation();
      const revision = ++timelineRevision;
      const isCurrent = () => isActive() && revision === timelineRevision && conversation?.id === selectedId;
      if (conversation && timelineConversationId !== conversation.id) {
        timelineConversationId = conversation.id;
        messages = [];
        afterSequence = 0;
        renderTimeline();
      }
      if (!conversation || !navigator.onLine) { renderTimeline(); return false; }
      pendingTimelineRevision = revision;
      timelineNode.setAttribute('aria-busy', 'true');
      try {
        const response = await bridge.timeline({ conversationId:conversation.id, afterSequence:incremental ? afterSequence : null,beforeSequence:incremental ? null : older ? beforeSequence : Number.MAX_SAFE_INTEGER });
        if (!isCurrent() || (poll && !panelVisible())) return false;
        messages = core.mergeMessages([...messages, ...response.items]);
        if (!incremental) beforeSequence = response.before_sequence;
        find('[data-message-older]').hidden = !beforeSequence;
        afterSequence = Math.max(afterSequence, response.after_sequence || messages.at(-1)?.sequence || 0);
        for (const entry of outbox.list(conversation.id)) {
          if (messages.some(item => item.client_request_id === entry.client_request_id)) outbox.acknowledge(entry.client_request_id);
        }
        if (!incremental || response.items.length) renderTimeline({ preserveScroll:incremental, prepend:older });
        if (focus) {
          find('#messageThreadTitle').focus({ preventScroll:true });
          // A queued conversation can be outside the first page on reconnect.
          if (outbox.list(conversation.id).some(item => item.status === 'queued-offline')) void flushOutbox();
        }
        const highest = messages.at(-1)?.sequence || 0;
        if (highest && conversation.unread_count && threadVisible() && typeof bridge.markRead === 'function') {
          void bridge.markRead({ conversationId:conversation.id, sequence:highest }).then(() => {
            if (!isCurrent()) return;
            conversations = conversations.map(item => item.id === conversation.id ? Object.freeze({ ...item, unread_count:0 }) : item);
            renderConversationList();
          }).catch(() => {});
        }
        return true;
      } catch {
        if (!isCurrent() || (poll && !panelVisible())) return false;
        setNotice('Не удалось обновить диалог', 'Текст не потерян. Повторите после восстановления связи.');
        renderTimeline();
        return false;
      } finally {
        if (pendingTimelineRevision === revision) pendingTimelineRevision = 0;
        if (isCurrent()) timelineNode.setAttribute('aria-busy', 'false');
      }
    }

    function panelVisible() {
      return !document.hidden && !panelHidden();
    }

    function threadVisible() {
      return panelVisible() && (workspace.dataset.mobilePane === 'thread' || !global.matchMedia?.('(max-width: 760px)').matches);
    }

    async function deliver(entry, batch = false) {
      if (!isActive()) return null;
      const result = await core.sendOutboxEntry({
        entry,
        outbox:deliveryOutbox,
        online:navigator.onLine,
        send:payload => {
          if (!isActive()) throw new Error('message_center_context_stale');
          return bridge.send(payload);
        },
        lookup:requestId => {
          if (!isActive()) throw new Error('message_center_context_stale');
          return bridge.lookup({ conversationId:entry.conversation_id, requestId });
        }
      });
      if (!isActive()) return null;
      if (entry.conversation_id !== selectedId) return result;
      if (result?.id && !result.local) messages = core.mergeMessages([...messages, result]);
      if (!batch) renderTimeline();
      if (result?.status === 'failed') setNotice('Отправка не подтверждена', 'Проверьте связь и нажмите «Повторить безопасно»: используется тот же номер запроса.');
      else if (result?.id) setNotice();
      return result;
    }

    async function sendMessage(event) {
      event.preventDefault();
      if (!isActive()) return;
      const conversation = selectedConversation();
      const body = input.value.trim();
      if (composing || !conversation?.can_send || !body || composer.hidden || draftId !== conversation.id) return;
      let entry;
      try {
        if (!storage) throw new Error('message_outbox_storage');
        entry = outbox.queue(conversation.id, body, actorKind, navigator.onLine);
      } catch (error) {
        setNotice(error.message === 'message_outbox_full' ? 'В очереди уже 100 сообщений' : 'Не удалось сохранить сообщение',
          'Текст остался в поле ввода. Освободите место и повторите отправку.');
        return;
      }
      drafts.delete(conversation.id);
      input.value = '';
      renderTimeline();
      await deliver(entry);
    }

    async function retryMessage(clientRequestId) {
      if (!isActive()) return;
      const pending = outbox.list(selectedId).find(item => item.client_request_id === clientRequestId);
      if (composer.hidden || pending?.status !== 'failed') return;
      const entry = core.retryEntry(outbox, clientRequestId, navigator.onLine);
      if (!entry) return;
      renderTimeline();
      await deliver(entry);
    }

    function closeDialog(dialog) {
      if (dialog?.open) dialog.close();
      lastDialogTrigger?.focus?.();
      lastDialogTrigger = null;
    }

    async function prepareMessageAction(actionId, trigger) {
      if (!isActive() || actorKind !== 'client' || typeof bridge.prepareAction !== 'function') return;
      const target = selectedId;
      lastDialogTrigger = trigger;
      trigger.disabled = true;
      try {
        const prepared = await bridge.prepareAction({ actionId, requestId:core.createRequestId() });
        if (!isActive() || target !== selectedId) return;
        if (!prepared?.confirmation_token || !prepared?.summary) throw new Error('action_confirmation_unavailable');
        preparedAction = { ...prepared, target, actionId, requestId:core.createRequestId(), mode:'apply' };
        find('[data-message-confirm-summary]').textContent = prepared.summary;
        find('[data-message-confirm-submit]').textContent = prepared.confirm_label || 'Подтвердить изменение';
        find('[data-message-confirm-error]').hidden = true;
        find('[data-message-proposed-time]').hidden = true;
        find('[data-message-confirm-dialog]').showModal();
      } catch {
        if (!isActive()) return;
        setNotice('Действие сейчас недоступно', 'Запись могла измениться. Обновите диалог и проверьте актуальное состояние.');
        lastDialogTrigger = null;
      } finally { if (isActive()) trigger.disabled = false; }
    }

    function openProposal(actionType, trigger) {
      if (!isActive()) return;
      const conversation = selectedConversation();
      if (actorKind !== 'provider' || !conversation?.booking || typeof bridge.proposeAction !== 'function') return;
      lastDialogTrigger = trigger;
      preparedAction = { target:selectedId, mode:'propose', actionType, requestId:core.createRequestId() };
      find('[data-message-confirm-summary]').textContent = `${ACTION_LABELS[actionType]}. Карточка появится в диалоге только после подтверждения сервером.`;
      find('[data-message-confirm-submit]').textContent = 'Отправить предложение';
      find('[data-message-confirm-error]').hidden = true;
      find('[data-message-proposed-time]').hidden = actionType !== 'propose_time';
      find('[data-message-action-note]').hidden = actionType === 'propose_time';
      find('[data-message-action-date]').value = '';
      find('[data-message-action-time]').value = '';
      find('[data-message-action-date]').required = actionType === 'propose_time';
      find('[data-message-action-time]').required = actionType === 'propose_time';
      find('[data-message-action-note-input]').required = actionType !== 'propose_time';
      find('[data-message-action-note-input]').value = '';
      find('[data-message-action-note-label]').textContent = ({
        send_address:'Адрес и как найти вход',
        send_preparation:'Как подготовиться к визиту',
        visit_context:'Контекст визита для клиента'
      })[actionType] || 'Текст для клиента';
      find('[data-message-confirm-dialog]').showModal();
    }

    async function submitAction(event) {
      event.preventDefault();
      if (!isActive()) return;
      const submit = find('[data-message-confirm-submit]');
      const errorNode = find('[data-message-confirm-error]');
      const conversation = selectedConversation();
      const operation = preparedAction;
      if (submit.disabled || !operation || !conversation || operation.target !== conversation.id) return;
      if (operation.mode === 'propose' && operation.actionType === 'propose_time'
        && (!find('[data-message-action-date]').value || !find('[data-message-action-time]').value)) return;
      submit.disabled = true;
      errorNode.hidden = true;
      try {
        if (preparedAction.mode === 'apply') {
          const result = await bridge.applyAction({
            actionId:preparedAction.actionId,
            confirmationToken:preparedAction.confirmation_token,
            requestId:preparedAction.requestId
          });
          if (!isActive() || preparedAction !== operation) return;
          if (result?.applied !== true) {
            if (result?.status === 'failed') await loadTimeline();
            throw new Error(result?.error_code || 'action_not_applied');
          }
          messages = messages.map(item => item.action?.id === operation.actionId
            ? { ...item, action:{ ...item.action, state:'applied' } } : item);
        } else {
          const payload = preparedAction.actionType === 'propose_time' ? {
            target_date:find('[data-message-action-date]').value,
            target_time:find('[data-message-action-time]').value
          } : {
            title:ACTION_LABELS[preparedAction.actionType],
            body:find('[data-message-action-note-input]').value.trim()
          };
          const result = await bridge.proposeAction({
            conversationId:conversation.id,
            bookingCode:conversation.booking.booking_id,
            requestId:preparedAction.requestId,
            actionType:preparedAction.actionType,
            payload
          });
          if (!isActive() || preparedAction !== operation) return;
          if (!result?.action_id && !result?.id) throw new Error('proposal_not_confirmed');
        }
        closeDialog(find('[data-message-confirm-dialog]'));
        preparedAction = null;
        await loadTimeline({ incremental:operation.mode !== 'apply' });
      } catch {
        if (!isActive() || preparedAction !== operation) return;
        errorNode.textContent = 'Действие не подтверждено. Обновите запись и проверьте время и доступность.';
        errorNode.hidden = false;
      } finally { if (isActive()) submit.disabled = false; }
    }

    function diagnosticsPreview() {
      const supplied = typeof options.diagnosticsPreview === 'function' ? options.diagnosticsPreview() : [];
      return Array.isArray(supplied) ? supplied.filter(item => item && item.label && item.value).slice(0, 8) : [];
    }

    function supportContext(preview) {
      const bookingCode = selectedConversation()?.booking?.booking_code || (supportBookingContext
        ?? (typeof options.supportBookingCode === 'function' ? options.supportBookingCode() : ''));
      if (!supportDrafts.has(bookingCode)) supportDrafts.set(bookingCode, { text:'', pending:null, sending:false });
      return { bookingCode, draft:supportDrafts.get(bookingCode), diagnostics:preview.map(item => ({ ...item })) };
    }

    function openSupport(trigger) {
      if (!isActive()) return;
      lastDialogTrigger = trigger;
      const preview = diagnosticsPreview();
      const field = find('[data-message-support-text]');
      if (supportForm) supportForm.draft.text = field.value;
      supportForm = supportContext(preview);
      field.value = supportForm.draft.text;
      find('[data-message-support-form]').querySelector('button[type="submit"]').disabled = supportForm.draft.sending;
      find('[data-message-diagnostics]').innerHTML = preview.length
        ? preview.map(item => `<li>${escapeHtml(item.label)}: ${escapeHtml(item.value)}</li>`).join('')
        : '<li>Диагностика не будет приложена</li>';
      find('[data-message-diagnostics-consent]').checked = false;
      find('[data-message-support-error]').hidden = true;
      find('[data-message-support-dialog]').showModal();
      setTimeout(() => { if (isActive()) find('[data-message-support-text]').focus(); }, 0);
    }

    async function submitSupport(event) {
      event.preventDefault();
      if (!isActive()) return;
      const form = event.currentTarget;
      const message = find('[data-message-support-text]').value.trim();
      const consent = find('[data-message-diagnostics-consent]').checked;
      const errorNode = find('[data-message-support-error]');
      const submit = form.querySelector('button[type="submit"]');
      if (!supportForm && actorKind === 'provider') supportForm = supportContext([]);
      if (!message || submit.disabled || !supportForm) return;
      const context = supportForm;
      const { bookingCode, draft } = context;
      if (draft.sending) return;
      draft.text = find('[data-message-support-text]').value;
      draft.sending = true;
      submit.disabled = true;
      errorNode.hidden = true;
      try {
        const diagnostics = consent ? context.diagnostics : [];
        const payload = JSON.stringify({message,diagnostics,consent,bookingCode});
        if (draft.pending?.payload !== payload) draft.pending = {payload,requestId:core.createRequestId()};
        const result = await bridge.openSupport({
          requestId:draft.pending.requestId,
          message,
          diagnostics,
          diagnosticsConsent:consent,
          bookingCode
        });
        if (!isActive()) return;
        const conversationId = core.identifier(result?.conversation_id || result?.id);
        if (!conversationId) throw new Error('support_not_confirmed');
        draft.pending = null;
        const field = find('[data-message-support-text]');
        const currentDraft = supportForm?.draft === draft;
        if (currentDraft) draft.text = field.value;
        if (draft.text.trim() !== message) return;
        draft.text = '';
        if (currentDraft) field.value = '';
        if (supportForm !== context || !find('[data-message-support-dialog]').open) return;
        const selection = openRevision;
        closeDialog(find('[data-message-support-dialog]'));
        await loadConversations({ keepSelection:false });
        if (supportForm === context && selection === openRevision) controller.select(conversationId);
      } catch {
        if (!isActive() || supportForm !== context) return;
        errorNode.textContent = navigator.onLine ? 'Обращение не подтверждено сервером. Ничего не было отмечено как отправленное.' : 'Нет соединения. Текст сохранён в поле; отправьте после подключения.';
        errorNode.hidden = false;
      } finally {
        draft.sending = false;
        if (isActive() && supportForm?.draft === draft) submit.disabled = false;
      }
    }

    async function flushOutbox() {
      if (flushing || !isActive() || !navigator.onLine) return;
      flushing = true;
      let dirty = false;
      let lastPaint = Date.now();
      try {
        for (const queued of outbox.list()) {
          if (!isActive() || !navigator.onLine) break;
          const entry = outbox.list().find(item => item.client_request_id === queued.client_request_id);
          if (entry?.status !== 'queued-offline') continue;
          const target = conversations.find(item => item.id === entry.conversation_id);
          if (!target?.can_send || !(target.kind === 'support' && actorKind !== 'support' ? capability.support_enabled : capability.enabled)) continue;
          await deliver(core.retryEntry(outbox, entry.client_request_id, true), true);
          if (!isActive()) break;
          dirty ||= entry.conversation_id === selectedId;
          if (dirty && Date.now() - lastPaint >= 100) {
            renderTimeline();
            lastPaint = Date.now();
            dirty = false;
          }
        }
      } finally {
        flushing = false;
        if (dirty && isActive()) renderTimeline();
      }
    }

    function schedulePoll() {
      clearTimeout(pollTimer);
      if (!isActive()) return;
      pollTimer = setTimeout(async () => {
        // Pro polling must not supersede the selected conversation's pending read.
        if (panelVisible() && navigator.onLine && !pendingTimelineRevision) {
          await loadConversations({poll:true});
        }
        schedulePoll();
      }, 15000);
    }

    let capabilityRevision = 0;
    async function initialize(returning = false) {
      if (!isActive()) return false;
      const revision = ++capabilityRevision;
      let next;
      try {
        next = await bridge.capability();
      } catch (error) {
        next = { enabled:false, support_enabled:false, reason:String(error?.message || '') };
      }
      if (!isActive() || revision !== capabilityRevision) return false;
      capability = next;
      const mediaHelp = find('[data-message-media-help]');
      mediaHelp.textContent = capability.media_enabled
        ? 'Сервер разрешил медиа, но загрузка в этом интерфейсе пока не включена.'
        : 'Вложения, голос и расшифровка пока недоступны.';
      if (!capability.enabled && !capability.support_enabled) {
        ++listRevision; ++timelineRevision; loading = false;
        clearTimeout(pollTimer);
        conversations = []; selectedId = ''; messages = []; afterSequence = 0; beforeSequence = null; conversationCursor = null;
        find('[data-message-more-conversations]').hidden = true;
        renderConversationList(); renderThreadHeader(); renderTimeline();
        setConnection('error', 'Раздел пока выключен');
        setNotice(actorKind === 'support' ? 'Доступ сотрудника не подтверждён' : capability.reason ? 'Не удалось подключить сообщения' : 'Переписка выключена', actorKind === 'support' ? 'Войдите под учётной записью, которой назначен доступ к техподдержке.' : capability.reason ? 'Повторите проверку подключения. Если ошибка сохраняется, обратитесь к администратору.' : canManageSettings ? 'Выберите нужные каналы в настройках сообщений.' : 'Включить переписку может владелец или администратор организации.');
        listNode.innerHTML = '<li class="message-center-empty"><div><strong>Раздел пока недоступен</strong><p>Здесь не показаны тестовые собеседники или фиктивные статусы.</p></div></li>';
        return false;
      }
      if (!capability.enabled && capability.support_enabled) conversationKind = 'support';
      const refreshed = await loadConversations({ returning });
      if (!isActive()) return false;
      if (refreshed) await flushOutbox();
      if (!isActive()) return false;
      schedulePoll();
      return true;
    }

    function openSettingsActivation(trigger) {
      if (!isActive() || !canManageSettings) return;
      lastDialogTrigger = trigger;
      find('[data-message-settings-error]').hidden = true;
      find('[data-message-settings-client]').checked = capability.enabled;
      find('[data-message-settings-support]').checked = capability.support_enabled;
      find('[data-message-settings-dialog]').showModal();
    }

    async function submitSettingsActivation(event) {
      event.preventDefault();
      if (!isActive() || !canManageSettings) return;
      const submit = find('[data-message-settings-submit]');
      const errorNode = find('[data-message-settings-error]');
      submit.disabled = true;
      errorNode.hidden = true;
      try {
        const enabled = find('[data-message-settings-client]').checked;
        const supportEnabled = find('[data-message-settings-support]').checked;
        const result = await bridge.setCapability({ enabled,supportEnabled });
        if (!isActive()) return;
        if (result?.enabled !== enabled || result?.support_enabled !== supportEnabled) throw new Error('message_activation_unconfirmed');
        capability = result;
        closeDialog(find('[data-message-settings-dialog]'));
        await initialize();
      } catch {
        if (!isActive()) return;
        errorNode.textContent = 'Сервер не подтвердил включение. Настройки не считаются изменёнными.';
        errorNode.hidden = false;
      } finally { if (isActive()) submit.disabled = false; }
    }

    listen(root, 'click', event => {
      if (!isActive()) return;
      const kind = event.target.closest('[data-message-kind]');
      if (kind) {
        openRevision += 1;
        awaitingBooking = false;
        conversationKind = kind.dataset.messageKind; selectedId = ''; messages = []; afterSequence = 0; beforeSequence = null;
        workspace.dataset.mobilePane = 'list'; renderConversationList(); renderThreadHeader(); renderTimeline();
        return;
      }
      const supportOperation = event.target.closest('[data-message-claim],[data-message-resolve]');
      if (supportOperation && actorKind === 'support' && selectedId) {
        supportOperation.disabled = true;
        const operation = supportOperation.hasAttribute('data-message-claim') ? 'claim' : 'resolve';
        const operationKey = `${operation}:${selectedId}`;
        if (!pendingSupportOperations.has(operationKey)) pendingSupportOperations.set(operationKey,core.createRequestId());
        void bridge[operation]({conversationId:selectedId,requestId:pendingSupportOperations.get(operationKey)}).then(() => {
          pendingSupportOperations.delete(operationKey); return loadConversations();
        }).catch(() => {
          if (isActive()) setNotice('Действие не подтверждено', 'Обновите обращение. Для завершения сначала отправьте ответ пользователю.');
        }).finally(() => {supportOperation.disabled=false;});
        return;
      }
      const conversation = event.target.closest('[data-message-conversation]');
      if (conversation) {
        openRevision += 1;
        awaitingBooking = false;
        selectedId = conversation.dataset.messageConversation;
        messages = [];
        afterSequence = 0;
        beforeSequence = null;
        workspace.dataset.mobilePane = 'thread';
        renderConversationList();
        renderThreadHeader();
        void loadTimeline({ focus:true });
        return;
      }
      const retry = event.target.closest('[data-message-retry]');
      if (event.target.closest('[data-message-more-conversations]')) { void loadConversations({more:true}); return; }
      if (event.target.closest('[data-message-older]')) { void loadTimeline({older:true}); return; }
      if (retry) { void retryMessage(retry.dataset.messageRetry); return; }
      const action = event.target.closest('[data-message-action]');
      if (action) { void prepareMessageAction(action.dataset.messageAction, action); return; }
      const proposal = event.target.closest('[data-message-propose]');
      if (proposal) { openProposal(proposal.dataset.messagePropose, proposal); return; }
      const support = event.target.closest('[data-message-open-support]');
      if (support) { openSupport(support); return; }
      const enable = event.target.closest('[data-message-enable]');
      if (enable) { openSettingsActivation(enable); return; }
      if (event.target.closest('[data-message-reload]')) { void initialize(); return; }
      if (event.target.closest('[data-message-back]')) {
        workspace.dataset.mobilePane = 'list';
        [...listNode.querySelectorAll('[data-message-conversation]')].find(node => node.dataset.messageConversation === selectedId)?.focus();
        return;
      }
      const close = event.target.closest('[data-message-dialog-close]');
      if (close) closeDialog(close.closest('dialog'));
    });
    listen(composer, 'submit', sendMessage);
    const inputHandlers = {
      compositionstart:() => { composing = true; },
      compositionend:() => { composing = false; },
      keydown:event => {
        if (event.key === 'Enter' && !composing && !event.shiftKey && !event.isComposing && !event.repeat && event.keyCode !== 229) {
          event.preventDefault();
          composer.requestSubmit();
        }
      }
    };
    function bindInput() {
      for (const [type, handler] of Object.entries(inputHandlers)) input.addEventListener(type, handler);
    }
    function unbindInput() {
      for (const [type, handler] of Object.entries(inputHandlers)) input.removeEventListener(type, handler);
    }
    bindInput();
    listen(find('[data-message-confirm-form]'), 'submit', submitAction);
    listen(find('[data-message-support-form]'), 'submit', submitSupport);
    listen(find('[data-message-settings-form]'), 'submit', submitSettingsActivation);
    listen(find('[data-message-search]'), 'input', event => {
      clearTimeout(callbacks.get('search'));
      query = event.target.value.trim().toLocaleLowerCase('ru-RU');
      listExpanded = false;
      renderConversationList();
      const selection = openRevision;
      callbacks.set('search', setTimeout(() => {
        if (selection === openRevision) void loadConversations({keepSelection:false});
      }, 300));
    });
    listen(find('[data-message-unread]'), 'change', event => { unreadOnly = event.target.checked; renderConversationList(); });
    const onlineHandler = () => { setConnection('loading', 'Восстанавливаем связь…'); void loadConversations().then(refreshed => refreshed && flushOutbox()); };
    const offlineHandler = () => { setConnection('offline', 'Нет сети'); setNotice('Работаем без сети', 'Новое сообщение останется в очереди на этом устройстве до повторной отправки.'); };
    const sessionResetHandler = () => { outbox.clear(); destroy(); root.innerHTML = ""; };
    // The mobile list does not need a hidden timeline. Fetch it if the split view opens.
    const narrow = global.matchMedia?.('(max-width: 760px)');
    if (narrow?.addEventListener) listen(narrow, 'change', () => {
      if (!narrow.matches && isActive() && threadVisible() && selectedId && !loading && !pendingTimelineRevision)
        void loadTimeline({ incremental:timelineConversationId === selectedId && afterSequence > 0 });
    });
    listen(global, 'online', onlineHandler);
    listen(global, 'offline', offlineHandler);
    listen(global, 'minuta:provider-session-reset', sessionResetHandler);
    if (options.signal) listen(options.signal, 'abort', destroy);

    const controller = Object.freeze({
      initialize,
      isActive,
      reload:() => initialize(true),
      async openBooking(bookingId) {
        if (!isActive() || actorKind === 'support' || !bookingId || capability.enabled !== true) return false;
        const attempt = ++openRevision;
        const current = () => isActive() && attempt === openRevision;
        awaitingBooking = true;
        selectedId = '';
        messages = [];
        renderConversationList(); renderThreadHeader(); renderTimeline();
        const opened = await bridge.openConversation({ bookingCode:bookingId, requestId:core.createRequestId() });
        if (!current()) return false;
        const conversationId = core.identifier(opened?.conversation_id || opened?.id);
        if (!conversationId) throw new Error('conversation_open_unconfirmed');
        // The receipt identifies a target. Only real list metadata enables the composer.
        let cursor = null;
        const seen = new Set();
        do {
          const key = JSON.stringify(cursor);
          if (seen.has(key)) break;
          seen.add(key);
          const response = await bridge.listConversations({ query:'', beforeActivity:cursor?.before_activity || null, beforeId:cursor?.before_id || null });
          if (!current()) return false;
          const target = response.items.find(item => item.id === conversationId && item.kind === 'client');
          if (target) {
            const reference = actorKind === 'client' ? target.booking?.booking_code : target.booking?.booking_id;
            if (reference && reference !== bookingId) return false;
            if (!cursor && !query && !listExpanded) {
              conversations = response.items;
              conversationCursor = response.next_cursor;
              find('[data-message-more-conversations]').hidden = !conversationCursor;
            } else {
              conversations = [...new Map([...conversations, target].map(item => [item.id, item])).values()];
              listExpanded = true;
            }
            return this.select(conversationId);
          }
          cursor = response.next_cursor;
        } while (cursor);
        return false;
      },
      select:conversationId => {
        if (!isActive()) return false;
        if (!conversations.some(item => item.id === conversationId)) return false;
        openRevision += 1;
        awaitingBooking = false;
        selectedId = conversationId; conversationKind = selectedConversation().kind; messages = []; afterSequence = 0; beforeSequence = null;
        workspace.dataset.mobilePane = 'thread';
        renderConversationList(); renderThreadHeader(); void loadTimeline({ focus:true }); return true;
      },
      clearSession:() => outbox.clear(),
      destroy,
      snapshot:() => ({ capability:{ ...capability }, conversationCount:conversations.length, selectedId, messageCount:messages.length, outbox:outbox.list() })
    });
    return controller;
  }

  async function mount(options = {}) {
    const root = options.root || document.querySelector('[data-provider-messages-root],#providerMessagesRoot');
    if (!root) return null;
    const entry = { controller:null };
    const ownerIsCurrent = () => {
      try { return !options.signal?.aborted && (typeof options.isCurrent !== 'function' || options.isCurrent()); }
      catch { return false; }
    };
    const isCurrent = () => providerMounts.get(root) === entry && ownerIsCurrent();
    if (!ownerIsCurrent()) return null;
    providerMounts.get(root)?.controller?.destroy();
    providerMounts.set(root, entry);
    try {
      const bridge = options.bridge || createProviderBridge(options);
      const session = options.db?.auth?.getSession ? await options.db.auth.getSession() : null;
      if (!isCurrent()) return null;
      const actorId = core.identifier(session?.data?.session?.user?.id || options.userId) || (options.bridge ? 'preview' : '');
      if (!actorId) throw new Error('authentication_required');
      const controller = createMessageCenter({
        ...options,
        root,
        bridge,
        isCurrent,
        actorKind:'provider',
        scope:`provider:${actorId}:${options.organizationId || 'unknown'}`,
        bookingReturnUrl:'provider.html?section=bookings'
      });
      entry.controller = controller;
      await controller.initialize();
      if (!isCurrent() || !controller.isActive()) { controller.destroy(); return null; }
      if (options.db?.rpc && session?.data?.session?.user?.id) {
        void (async () => {
          const {data,error} = await options.db.rpc('get_minuta_support_capability_v1', {});
          if (error || data?.enabled !== true || !controller.isActive()) return;
          const links = root.querySelector('.message-center-context-links');
          if (!links) return;
          const link = document.createElement('a');
          link.href = 'support.html';
          link.textContent = 'Обращения пользователей';
          links.append(link);
        })().catch(() => { /* The operator entry is optional for ordinary providers. */ });
      }
      return controller;
    } catch (error) {
      entry.controller?.destroy();
      if (!isCurrent()) return null;
      root.classList.add('message-center');
      root.innerHTML = '<div class="message-center-error"><div><strong>Сообщения пока недоступны</strong><p>Не удалось подтвердить доступ к сообщениям. Остальные разделы продолжают работать.</p></div></div>';
      return null;
    }
  }

  global.MinutaProviderMessages = Object.freeze({
    RPC_MAP:PROVIDER_RPC_MAP,
    ACTION_LABELS,
    createProviderBridge,
    createMessageCenter,
    mount,
    normalizeConversationEnvelope,
    normalizeTimelineEnvelope
  });
})(typeof window !== 'undefined' ? window : globalThis);
