(function initMinutaClientFields(global) {
  'use strict';

  function requestId() {
    if (global.crypto?.randomUUID) return global.crypto.randomUUID();
    throw new Error('secure_request_id_unavailable');
  }

  function createClientFieldsController(options = {}) {
    const db = options.db;
    const organizationId = options.organizationId;
    const notify = options.notify || (() => {});
    let available = true;

    if (!db || !organizationId) throw new Error('client_fields_configuration_required');

    async function rpc(name, payload) {
      const result = await db.rpc(name, payload);
      if (result.error) {
        if (/function .* does not exist|schema cache/i.test(result.error.message || '')) available = false;
        throw result.error;
      }
      return result.data;
    }

    return {
      get available() { return available; },
      async loadConfiguration() {
        if (!available) return { enabled:false,definitions:[],values:[],optional:true };
        try {
          return await rpc('get_minuta_client_field_workspace', {
            p_organization:organizationId,p_client_phone:null
          });
        } catch (error) {
          if (!available) return { enabled:false,definitions:[],values:[],optional:true };
          throw error;
        }
      },
      async load(clientPhone) {
        if (!available || !clientPhone) return { enabled:false,definitions:[],values:[],optional:true };
        try {
          return await rpc('get_minuta_client_field_workspace', {
            p_organization:organizationId,
            p_client_phone:clientPhone
          });
        } catch (error) {
          if (!available) return { enabled:false,definitions:[],values:[],optional:true };
          throw error;
        }
      },
      async setEnabled(enabled) {
        const data = await rpc('set_minuta_client_fields_enabled', {
          p_organization:organizationId,p_enabled:enabled === true,p_request_id:requestId()
        });
        notify(enabled ? 'Дополнительные поля включены' : 'Дополнительные поля выключены');
        return data;
      },
      async saveDefinition(definition) {
        const id = definition.id || requestId();
        return rpc('save_minuta_client_field_definition', {
          p_organization:organizationId,p_definition:id,p_field_key:definition.fieldKey,
          p_label:definition.label,p_field_type:definition.fieldType,p_options:definition.options || [],
          p_required:definition.required === true,p_active:definition.active !== false,
          p_sort_order:Number.isInteger(definition.sortOrder) ? definition.sortOrder : 0,
          p_request_id:requestId()
        });
      },
      async saveValue(definitionId, clientPhone, value) {
        return rpc('set_minuta_client_field_value', {
          p_organization:organizationId,p_definition:definitionId,p_client_phone:clientPhone,
          p_value:value,p_request_id:requestId()
        });
      },
      async clearValue(definitionId, clientPhone) {
        return rpc('delete_minuta_client_field_value', {
          p_organization:organizationId,p_definition:definitionId,p_client_phone:clientPhone,
          p_request_id:requestId()
        });
      }
    };
  }

  function createClientFieldsUIController(options = {}) {
    const $ = options.$ || ((selector) => document.querySelector(selector));
    const escapeHtml = options.escapeHtml || ((value) => String(value ?? ''));
    const notify = options.notify || (() => {});
    const requireWrites = options.requireWrites || (() => true);
    let organization = null;
    let api = null;
    let workspace = null;
    let workspaceRole = '';
    let selectedPhone = '';
    let clientRevision = 0;
    const savingClients = new Set();
    const clientKey = phone => JSON.stringify([organization?.id, phone]);
    let bound = false;
    let definitionEditorOpen = false;

    function resetDefinitionEditor() {
      definitionEditorOpen = false;
      $('#clientFieldDefinitionForm')?.reset?.();
      const optionsField = $('#clientFieldOptionsField');
      if (optionsField) optionsField.hidden = true;
    }

    function acceptWorkspace(data) {
      // A temporary empty workspace while changing cards is not a role change.
      if (data?.current_role && data.current_role !== workspaceRole) {
        resetDefinitionEditor();
        workspaceRole = data.current_role;
      }
      workspace = data;
    }

    function isManager() {
      return ['owner', 'admin'].includes(String(workspace?.current_role || organization?.current_role || ''));
    }

    const visitRequests = new WeakMap();
    let visitEpoch = 0;
    let visitDefinitions = [];
    let activeVisit;

    function displayVisitDefinitions() {
      const holder = $('#visitFieldDefinitions');
      if (!holder) return;
      holder.hidden = !visitDefinitions.length || !isManager();
      holder.innerHTML = holder.hidden ? '' : '<strong>Поля визита</strong>' + visitDefinitions.map(item =>
        `<article><div><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.field_key)} · ${escapeHtml(item.field_type)}${item.required ? ' · обязательно' : ''}</small></div></article>`
      ).join('');
    }

    async function readVisitFields(bookingId, epoch) {
      const org = organization;
      if (!org || epoch !== visitEpoch) return null;
      const {data,error} = await options.db.rpc('get_minuta_visit_fields',{p_organization:org.id,p_booking:bookingId});
      if (epoch !== visitEpoch || organization !== org) return null;
      if (error || !data || data.organization_id !== org.id || data.booking_id !== bookingId
        || data.current_role !== org.current_role || !Array.isArray(data.definitions)
        || !Number.isInteger(data.revision)) throw Error('visit_fields_unavailable');
      return data;
    }

    async function loadVisitDefinitions() {
      if (!organization || !isManager() || !$('#clientFieldsSettings')?.open) return;
      try {
        const data = await readVisitFields(null,visitEpoch);
        if (!data) return;
        visitDefinitions = data.definitions;
        displayVisitDefinitions();
      } catch {
        visitDefinitions = [];
        displayVisitDefinitions();
      }
    }

    async function saveVisitFields(form, bookingId, revision, payload, epoch) {
      if (!organization || epoch !== visitEpoch || !form.isConnected) return null;
      const params = {p_organization:organization.id,p_booking:bookingId,p_revision:revision,p_data:payload};
      const fingerprint = JSON.stringify(params);
      let intent = visitRequests.get(form);
      if (intent?.pending) return null;
      if (intent?.fingerprint !== fingerprint) intent = {fingerprint,id:requestId()};
      intent.pending = true;
      visitRequests.set(form,intent);
      try {
        const {data,error} = await options.db.rpc('save_minuta_visit_fields',{...params,p_request:intent.id});
        if (epoch !== visitEpoch || !form.isConnected) return null;
        if (error) throw error;
        if (data?.request_id !== intent.id || data.organization_id !== params.p_organization
          || data.booking_id !== bookingId || (bookingId ? data.revision !== revision+1 : !data.definition_id))
          throw Error('invalid_visit_receipt');
        visitRequests.delete(form);
        return data;
      } finally { intent.pending = false; }
    }

    function attachVisit(item, sheet) {
      const org = organization, epoch = visitEpoch;
      if (!org?.id || org.id !== item.organization_id || !item.id || !sheet
        || !['owner','admin','specialist'].includes(org.current_role)) return;
      const panel = document.createElement('details');
      panel.className = 'client-fields-settings visit-fields-panel';
      panel.innerHTML = '<summary>Поля визита</summary><div class="client-fields-settings-body"></div>';
      const content = panel.lastElementChild;
      sheet.insertBefore(panel,sheet.querySelector(':scope > .booking-delete-zone'));
      activeVisit = panel;
      const valid = () => panel.isConnected && activeVisit === panel && epoch === visitEpoch && organization === org
        && !$('#bookingSheet').hidden && $('#bookingSheet').dataset.bookingId === String(item.id);
      panel.readVisit = () => valid() && readVisitFields(item.id,epoch);
      let loading = false;
      panel.addEventListener('toggle',async () => {
        if (!panel.open || loading || content.firstElementChild || !valid()) return;
        loading = true;
        content.textContent = 'Загружаем поля…';
        try {
          const info = await panel.readVisit();
          if (!info || !valid()) return;
          if (!info.definitions.length) {
            content.textContent = 'Для записей пока нет дополнительных полей.';
            return;
          }
          content.innerHTML = `<form class="client-field-definition-form">
            ${info.definitions.map(d => `<label><span>${escapeHtml(d.label)}${d.required ? ' *' : ''}</span>${fieldMarkup(d,info.values?.[d.id],true)}</label>`).join('')}
            <button type="submit" class="primary">Сохранить поля визита</button><small role="status"></small></form>`;
          const form = content.firstElementChild, result = form.lastElementChild;
          form.addEventListener('submit',async event => {
            event.preventDefault();
            if (!valid() || !requireWrites() || visitRequests.get(form)?.pending) return;
            const data = {};
            for (const def of info.definitions) {
              const input = form.querySelector('[data-visit-field-value="'+CSS.escape(String(def.id))+'"]');
              const value = readValue(def,input);
              if (value !== '' && value !== null) data[def.id] = value;
              else if (def.required) { result.textContent = 'Заполните обязательные поля.'; input.focus(); return; }
            }
            const controls = Array.from(form.elements);
            controls.forEach(node => { node.disabled = true; });
            result.textContent = 'Сохраняем…';
            try {
              const response = await saveVisitFields(form,item.id,info.revision,data,epoch);
              if (response && valid()) { info.revision = response.revision; panel.onSaved?.(data); result.textContent = 'Поля визита сохранены'; }
            } catch (error) {
              if (valid()) result.textContent = error?.code === '40001'
                ? 'Запись уже изменена. Откройте её заново и проверьте значения.'
                : 'Сохранение не подтверждено. Проверьте поля и повторите.';
            } finally { if (valid()) controls.forEach(node => { node.disabled = false; }); }
          });
        } catch { if (valid()) content.textContent = 'Поля недоступны. Откройте раздел ещё раз.'; }
        finally { loading = false; }
      });
    }

    function valueByDefinition(id) {
      return workspace?.values?.find((item) => String(item.definition_id) === String(id))?.value;
    }

    function fieldMarkup(definition, visitValue, visit = false) {
      const value = visit ? visitValue : valueByDefinition(definition.id);
      const common = `data-${visit ? 'visit' : 'client'}-field-value="${escapeHtml(definition.id)}"`;
      if (definition.field_type === 'textarea') return `<textarea ${common} rows="3" maxlength="2000">${escapeHtml(value ?? '')}</textarea>`;
      if (definition.field_type === 'boolean') return `<input ${common} type="checkbox" ${value === true ? 'checked' : ''}>`;
      if (definition.field_type === 'select') {
        const choices = Array.isArray(definition.options) ? definition.options : [];
        return `<select ${common}><option value="">Не выбрано</option>${choices.map((item) => `<option value="${escapeHtml(item)}" ${String(value ?? '') === String(item) ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select>`;
      }
      const type = definition.field_type === 'number' ? 'number' : definition.field_type === 'date' ? 'date' : 'text';
      const limit = type === 'text' ? ' maxlength="200"' : type === 'number' ? ' step="any"' : '';
      return `<input ${common} type="${type}"${limit} value="${escapeHtml(visit ? String(value ?? '') : value ?? '')}">`;
    }

    function render() {
      const settings = $('#clientFieldsSettings');
      const values = $('#clientCustomFields');
      if (!settings || !values) return;
      const enabled = Boolean(workspace?.enabled);
      const definitions = Array.isArray(workspace?.definitions) ? workspace.definitions : [];
      const activeDefinitions = definitions.filter((item) => item.active);
      settings.hidden = !organization || !api?.available || !isManager();
      values.hidden = !organization || !api?.available || !enabled || !selectedPhone || !activeDefinitions.length;
      if ($('#clientFieldsEnabled')) $('#clientFieldsEnabled').checked = enabled;
      const list = $('#clientFieldDefinitionsList');
      if (list) list.innerHTML = definitions.length
        ? definitions.map((item) => `<article><div><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.field_key)} · ${escapeHtml(item.field_type)}${item.required ? ' · обязательно' : ''}${item.active ? '' : ' · выключено'}</small></div></article>`).join('')
        : '<div class="client-fields-empty"><strong>Полей пока нет</strong><small>Добавьте только действительно нужные сведения.</small></div>';
      const count = $('#clientFieldDefinitionsCount');
      if (count) count.textContent = definitions.length ? `${definitions.length} ${definitions.length === 1 ? 'поле' : definitions.length < 5 ? 'поля' : 'полей'}` : 'Пока нет';
      const definitionForm = $('#clientFieldDefinitionForm');
      if (definitionForm) definitionForm.hidden = !definitionEditorOpen;
      const addButton = $('#showClientFieldForm');
      if (addButton) addButton.hidden = definitionEditorOpen;
      const form = $('#clientCustomFieldsForm');
      if (form) {
        form.innerHTML = activeDefinitions.length
          ? `${activeDefinitions.map((item) => `<label><span>${escapeHtml(item.label)}${item.required ? ' *' : ''}</span>${fieldMarkup(item)}</label>`).join('')}<p class="form-error" id="clientCustomFieldsError" hidden></p><button class="secondary-button" type="submit">Сохранить дополнительные данные</button>`
          : '';
      }
      global.refreshSectionNavigation?.();
    }

    async function loadConfiguration() {
      const owner = api;
      if (!owner) return;
      if (selectedPhone) return setClient(selectedPhone);
      const revision = ++clientRevision;
      const data = await owner.loadConfiguration();
      if (revision !== clientRevision || owner !== api) return;
      acceptWorkspace(data);
      render();
    }

    async function setOrganization(next) {
      visitEpoch++;
      activeVisit?.remove();
      activeVisit = null;
      visitDefinitions = [];
      if (!next?.id || organization?.id !== next.id || organization.current_role !== next.current_role) {
        resetDefinitionEditor();
        workspaceRole = next?.current_role || '';
      }
      organization = next?.id ? { id:next.id, current_role:next.current_role } : null;
      api = organization ? createClientFieldsController({ db:options.db, organizationId:organization.id, notify }) : null;
      workspace = null;
      selectedPhone = '';
      clientRevision++;
      displayVisitDefinitions();
      render();
      if (!api) return;
      try { await loadConfiguration(); }
      catch { render(); }
    }

    async function setClient(phone) {
      const nextPhone = String(phone || '');
      if (nextPhone === selectedPhone && savingClients.has(clientKey(nextPhone))) return;
      const revision = ++clientRevision;
      if (selectedPhone !== nextPhone || !nextPhone) {
        selectedPhone = nextPhone;
        workspace = null;
        render();
      }
      // Returning to an in-flight save must not expose a partially written form.
      // Its owner reloads this card when the last field has settled.
      if (!api || !nextPhone || savingClients.has(clientKey(nextPhone))) return;
      let data = null;
      try { data = await api.load(nextPhone); }
      catch { /* Never display the previous client's values after a failed read. */ }
      if (revision !== clientRevision) return;
      acceptWorkspace(data);
      render();
    }

    function readValue(definition, input) {
      if (definition.field_type === 'boolean') return input.checked;
      if (definition.field_type === 'number') return input.value === '' ? null : Number(input.value);
      return input.value.trim();
    }

    async function handleChange(event) {
      if (event.target.id === 'clientFieldType') {
        const optionsField = $('#clientFieldOptionsField');
        if (optionsField) optionsField.hidden = event.target.value !== 'select';
        return;
      }
      if (event.target.id !== 'clientFieldsEnabled' || !api || !requireWrites()) return;
      event.target.disabled = true;
      const owner = api;
      try { await owner.setEnabled(event.target.checked); if (api === owner) await loadConfiguration(); }
      catch { if (api === owner) { event.target.checked = !event.target.checked; notify('Не удалось изменить дополнительные поля'); } }
      finally { event.target.disabled = false; }
    }

    async function handleSubmit(event) {
      if (event.target.id === 'clientFieldDefinitionForm') {
        event.preventDefault();
        if (!api || !requireWrites()) return;
        const type = $('#clientFieldType').value;
        const optionsList = type === 'select' ? $('#clientFieldOptions').value.split(',').map((item) => item.trim()).filter(Boolean) : [];
        if ($('#clientFieldSubject')?.value === 'visit') {
          if (!isManager()) return;
          try {
            const response = await saveVisitFields(event.target,null,0,{
              field_key:$('#clientFieldKey').value.trim().toLowerCase(),label:$('#clientFieldLabel').value.trim(),
              field_type:type,options:optionsList,required:$('#clientFieldRequired').checked,
              sort_order:Number($('#clientFieldSort').value || 0)
            },visitEpoch);
            if (!response) return;
            resetDefinitionEditor();
            render();
            await loadVisitDefinitions();
            notify('Поле визита сохранено');
          } catch { notify('Не удалось сохранить поле визита. Проверьте название, ключ и тип.'); }
          return;
        }
        const owner = api;
        try {
          await owner.saveDefinition({
            fieldKey:$('#clientFieldKey').value.trim().toLowerCase(), label:$('#clientFieldLabel').value.trim(),
            fieldType:type, options:optionsList, required:$('#clientFieldRequired').checked,
            sortOrder:Number($('#clientFieldSort').value || 0)
          });
          if (owner !== api) return;
          resetDefinitionEditor();
          await loadConfiguration();
          notify('Поле клиента сохранено');
        } catch { notify('Не удалось сохранить поле клиента'); }
        return;
      }
      if (event.target.id !== 'clientCustomFieldsForm') return;
      event.preventDefault();
      const key = clientKey(selectedPhone);
      if (!api || !selectedPhone || !workspace?.enabled || savingClients.has(key) || !requireWrites()) return;
      const owner = api, phone = selectedPhone, revision = clientRevision;
      const changes = [];
      const controls = [...event.target.querySelectorAll('input,textarea,select,button')].filter(el => !el.disabled);
      const definitions = (workspace?.definitions || []).filter((item) => item.active);
      const error = $('#clientCustomFieldsError');
      if (error) error.hidden = true;
      try {
        for (const definition of definitions) {
          const input = event.target.querySelector(`[data-client-field-value="${CSS.escape(String(definition.id))}"]`);
          if (!input) continue;
          const value = readValue(definition, input);
          const empty = value === null || value === '';
          if (empty && definition.required) throw new Error('required');
          changes.push({ id:definition.id, value, empty });
        }
        savingClients.add(key);
        controls.forEach(el => { el.disabled = true; });
        for (const change of changes) {
          if (api !== owner || !requireWrites()) return;
          if (change.empty) await owner.clearValue(change.id, phone);
          else await owner.saveValue(change.id, phone, change.value);
        }
        if (revision !== clientRevision) return;
        const data = await owner.load(phone);
        if (revision !== clientRevision) return;
        acceptWorkspace(data);
        render();
        notify('Дополнительные данные сохранены');
      } catch (cause) {
        if (error && revision === clientRevision) {
          error.textContent = cause?.message === 'required'
            ? 'Заполните обязательные поля.'
            : 'Не удалось подтвердить сохранение всех полей. Проверьте значения и повторите.';
          error.hidden = false;
        }
      } finally {
        savingClients.delete(key);
        controls.forEach(el => { el.disabled = false; });
        if (revision !== clientRevision && clientKey(selectedPhone) === key) {
          await setClient(selectedPhone);
        }
      }
    }

    function bind() {
      if (bound) return;
      bound = true;
      $('#clientFieldsSettings')?.addEventListener?.('toggle',loadVisitDefinitions);
      document.addEventListener('change', handleChange);
      document.addEventListener('submit', handleSubmit);
      document.addEventListener('click', (event) => {
        if (event.target.closest('#showClientFieldForm')) {
          definitionEditorOpen = true;
          render();
          $('#clientFieldLabel')?.focus();
        }
        if (event.target.closest('#cancelClientFieldForm')) {
          resetDefinitionEditor();
          render();
        }
      });
    }

    return { bind, setOrganization, setClient, loadConfiguration, render, attachVisit };
  }

  global.createMinutaClientFieldsController = createClientFieldsController;
  global.createMinutaClientFieldsUIController = createClientFieldsUIController;
})(window);
