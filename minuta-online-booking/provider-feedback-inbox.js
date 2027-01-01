(function (global) {
  'use strict';

  const STATUS_LABELS = Object.freeze({
    new:'Новое',
    in_review:'В работе',
    planned:'Запланировано',
    resolved:'Решено',
    closed:'Закрыто'
  });

  function createController({ db, $, notify, getCurrentUser, getOrganization, requireWrites = global.requireWrites }) {
    let bound = false;
    let loading = false;
    let revision = 0;
    let organizationId = '';
    let items = [];
    let canManage = false;
    let filter = 'all';
    let state = 'empty';
    let scope = 0;
    let rendered = '';
    const updating = new Set();

    const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    })[character]);

    function dateLabel(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleString('ru-RU', { day:'numeric',month:'short',hour:'2-digit',minute:'2-digit' });
    }

    function setState(name, message = '') {
      state = name;
      const loadingState = $('#feedbackInboxLoading');
      const emptyState = $('#feedbackInboxEmpty');
      const errorState = $('#feedbackInboxError');
      loadingState.hidden = name !== 'loading';
      emptyState.hidden = name !== 'empty';
      errorState.hidden = name !== 'error';
      if (message) $('#feedbackInboxErrorText').textContent = message;
    }

    function visibleItems() {
      if (filter === 'all') return items;
      if (filter === 'active') return items.filter(item => ['new','in_review','planned'].includes(item.status));
      return items.filter(item => ['resolved','closed'].includes(item.status));
    }

    function syncFilters() {
      document.querySelectorAll('[data-feedback-inbox-filter]').forEach(button => {
        const active = button.dataset.feedbackInboxFilter === filter;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      });
    }

    function render() {
      syncFilters();
      const list = $('#feedbackInboxList');
      const visible = visibleItems();
      const count = $('#feedbackInboxCount');
      if (count.textContent !== String(items.length)) count.textContent = String(items.length);
      // Compare the displayed data too, not just IDs: a role or status may have changed.
      const next = JSON.stringify([canManage, visible, [...updating]]);
      if (visible.length && rendered === next) {
        if (state !== 'ready') setState('ready');
        return;
      }
      rendered = next;
      if (!visible.length) {
        list.innerHTML = '';
        setState('empty');
        $('#feedbackInboxEmptyText').textContent = items.length
          ? 'В этой группе пока нет обращений.'
          : 'Здесь появятся проблемы и предложения, отправленные через обратную связь.';
        return;
      }
      setState('ready');
      list.innerHTML = visible.map(item => {
        const expected = item.expected_result
          ? `<div class="feedback-inbox-expected"><small>Ожидалось</small><p>${escape(item.expected_result)}</p></div>`
          : '';
        const details = [item.page_path, item.client_version && `версия ${item.client_version}`, item.device_summary]
          .filter(Boolean).map(escape).join(' · ');
        const statusControl = canManage
          ? `<label class="feedback-inbox-status"><span>Статус</span><select data-feedback-status="${escape(item.id)}"${updating.has(item.id) ? ' disabled' : ''} aria-label="Статус обращения №${escape(item.request_number)}">${Object.entries(STATUS_LABELS).map(([value,label]) => `<option value="${value}"${item.status === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`
          : `<span class="feedback-inbox-status-label" data-status="${escape(item.status)}">${escape(STATUS_LABELS[item.status] || item.status)}</span>`;
        return `<article class="feedback-inbox-card" data-feedback-id="${escape(item.id)}">
          <header><div><small>№${escape(item.request_number)} · ${item.kind === 'suggestion' ? 'Предложение' : 'Проблема'}</small><time datetime="${escape(item.created_at)}">${escape(dateLabel(item.created_at))}</time></div>${statusControl}</header>
          <p class="feedback-inbox-message">${escape(item.message)}</p>${expected}
          <footer>${item.has_screenshot ? '<span class="feedback-inbox-attachment">Снимок приложен</span>' : ''}${details ? `<details><summary>Технические сведения</summary><p>${details}</p></details>` : ''}</footer>
        </article>`;
      }).join('');
    }

    function clearItems() {
      items = [];
      canManage = false;
      rendered = '';
      $('#feedbackInboxList').innerHTML = '';
      $('#feedbackInboxCount').textContent = '0';
    }

    function showCopy(copy) {
      ++revision;loading=false;canManage=false;items=copy||[];render();
      if(!copy)setState('error','Для загрузки обращений подключитесь к сети.');
    }
    async function load({ force = false } = {}) {
      if(globalThis.offlineWorkspace?.offline())return showCopy(globalThis.offlineWorkspace.panelData('feedback-inbox'));
      const organization = getOrganization?.();
      const nextOrganizationId = organization?.id || '';
      if (organizationId !== nextOrganizationId) {
        ++scope;
        ++revision;
        loading = false;
        updating.clear();
        organizationId = nextOrganizationId;
        clearItems();
        filter = 'all';
        syncFilters();
      }
      if (!getCurrentUser?.() || !nextOrganizationId || !navigator.onLine) {
        ++revision;
        loading = false;
        clearItems();
        if (nextOrganizationId && getCurrentUser?.()) setState('error', 'Нет подключения к интернету. Проверьте сеть и повторите попытку.');
        else render();
        return { ok:false, skipped:true };
      }
      if (loading && !force) return { ok:false, pending:true };
      const requestRevision = ++revision;
      loading = true;
      // Let instant revalidations keep the existing layout and expanded details.
      const showLoading = () => {
        if (loading && requestRevision === revision) setState('loading');
      };
      if (items.length && global.setTimeout) global.setTimeout(showLoading, 80);
      else showLoading();
      try {
        const { data, error } = await db.rpc('get_minuta_feedback_inbox_v146', { p_organization:nextOrganizationId });
        if (requestRevision !== revision || organizationId !== nextOrganizationId) return { ok:false, stale:true };
        if (error) throw error;
        if (!Array.isArray(data?.items) || typeof data.can_manage !== 'boolean'
          || (data.organization_id && data.organization_id !== nextOrganizationId)
          || data.items.some(item => !item?.id || !item.request_number || !Object.hasOwn(STATUS_LABELS, item.status))) {
          throw new Error('incomplete_feedback_inbox');
        }
        items = data.items;
        canManage = data?.can_manage === true;
        render();
        return { ok:true };
      } catch (error) {
        if (requestRevision !== revision) return { ok:false, stale:true };
        clearItems();
        setState('error', /42501|access_denied/i.test(`${error?.code || ''} ${error?.message || ''}`)
          ? 'У вас нет доступа к обращениям этой организации.'
          : 'Не удалось загрузить обращения. Проверьте интернет и повторите попытку.');
        return { ok:false, error };
      } finally {
        if (requestRevision === revision) loading = false;
      }
    }

    async function updateStatus(select) {
      if (!canManage || select.disabled) return;
      const item = items.find(entry => entry.id === select.dataset.feedbackStatus);
      if (!item || item.status === select.value) return;
      if (loading || !navigator.onLine || updating.has(item.id) || (requireWrites && !requireWrites())) {
        select.value = item.status;
        return;
      }
      const requested = select.value;
      const previous = item.status;
      const owner = scope;
      const started = revision;
      updating.add(item.id);
      select.disabled = true;
      try {
        const { data, error } = await db.rpc('set_minuta_feedback_status_v146', {
          p_organization:organizationId,
          p_feedback:item.id,
          p_status:requested
        });
        if (owner !== scope) return;
        if (error || data?.status !== requested || data.request_number !== item.request_number) {
          throw error || new Error('feedback_status_unconfirmed');
        }
        updating.delete(item.id);
        if (started !== revision) {
          await load({ force:true });
          return;
        }
        item.status = data.status;
        item.updated_at = data.updated_at || item.updated_at;
        notify?.('Статус обращения обновлён');
        render();
      } catch {
        if (owner !== scope) return;
        updating.delete(item.id);
        select.value = previous;
        notify?.('Изменение статуса не подтверждено. Проверяем обращения…');
        await load({ force:true });
      } finally {
        if (owner === scope) {
          updating.delete(item.id);
          select.disabled = false;
        }
      }
    }

    function bind() {
      if (bound) return;
      bound = true;
      $('.feedback-inbox-view .view-title [data-feedback-inbox-reload]')?.setAttribute('aria-label', 'Обновить обращения');
      document.addEventListener('click', event => {
        const filterButton = event.target.closest('[data-feedback-inbox-filter]');
        if (filterButton) {
          filter = filterButton.dataset.feedbackInboxFilter;
          if (state === 'error' || loading) {
            syncFilters();
            if (loading) {
              clearItems();
              setState('loading');
            }
          } else render();
        }
        if (event.target.closest('[data-feedback-inbox-reload]')) void load({ force:true });
      });
      document.addEventListener('change', event => {
        const select = event.target.closest('[data-feedback-status]');
        if (select) void updateStatus(select);
      });
      global.addEventListener('online', () => {
        if ($('#dashboard')?.dataset.activeView === 'feedback-inbox') void load({ force:true });
      });
    }

    return {
      bind,
      load,showCopy,
      setOrganization(organization) {
        const nextId = organization?.id || '';
        if (nextId === organizationId) return;
        ++scope;
        updating.clear();
        ++revision;
        loading = false;
        organizationId = nextId;
        items = [];
        canManage = false;
        filter = 'all';
        render();
        if (nextId && $('#dashboard')?.dataset.activeView === 'feedback-inbox') void load({ force:true });
      },
      reset() {
        ++scope;
        updating.clear();
        ++revision;
        loading = false;
        organizationId = '';
        items = [];
        canManage = false;
        filter = 'all';
        render();
      }
    };
  }

  global.MinutaFeedbackInbox = Object.freeze({ createController });
})(window);
