(function () {
  'use strict';

  const roleLabels = { owner: 'Владелец', admin: 'Администратор', specialist: 'Специалист' };
  const DEMO_ORGANIZATION_SLUG = 'minuta-demo-statistics';
  const actionLabels = {
    organization_updated: 'Изменено название организации',
    location_created: 'Добавлен филиал',
    location_updated: 'Изменён филиал',
    member_invited: 'Создано приглашение',
    member_joined: 'Сотрудник добавлен в команду',
    member_updated: 'Изменены права сотрудника',
    invitation_cancelled: 'Приглашение отменено'
  };

  function createController(options) {
    const { db, $, $$, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability, onActiveOrganizationChange } = options;
    let organizations = [];
    let pendingInvitations = [];
    let activeOrganizationId = '';
    let availability = null;
    let requestRevision = 0;
    let write = null;
    let writeUnconfirmed = false;
    const people = window.MinutaOrganizationPeople?.createController(options);

    function workingOrganizations() {
      return organizations.filter(item => item.public_slug !== DEMO_ORGANIZATION_SLUG);
    }

    function activeOrganization() {
      const items = workingOrganizations();
      return items.find(item => item.id === activeOrganizationId) || items[0] || null;
    }

    function getActiveOrganization() {
      const organization = activeOrganization();
      return organization ? {
        id: organization.id,
        name: organization.name,
        public_slug: organization.public_slug,
        public_booking_enabled: Boolean(organization.public_booking_enabled),
        current_role: organization.current_role,
        can_manage: organization.can_manage,
        locations: Array.isArray(organization.locations) ? organization.locations.map(item => ({ ...item })) : [],
        members: Array.isArray(organization.members) ? organization.members.map(item => ({ ...item })) : []
      } : null;
    }

    function getOrganizations() {
      return organizations.map(organization => ({
        id: organization.id,
        name: organization.name,
        public_slug: organization.public_slug,
        public_booking_enabled: Boolean(organization.public_booking_enabled),
        current_role: organization.current_role,
        can_manage: organization.can_manage
      }));
    }

    function configuredBusinessName(organization) {
      const name = String(organization?.name || '').replace(/\s+/g, ' ').trim();
      return /\s[—-]\sорганизация$/iu.test(name) ? '' : name;
    }

    function renderProviderBrand(organization) {
      const configuredName = configuredBusinessName(organization);
      const visibleName = configuredName || 'Ваш бизнес';
      const name = $('#providerBusinessName');
      const edit = $('#editProviderBusinessName');
      if (name) name.textContent = visibleName;
      if (!edit) return;
      const canEdit = Boolean(organization?.id && organization.can_manage);
      edit.disabled = !canEdit;
      edit.setAttribute('aria-label', configuredName ? `Изменить название «${configuredName}»` : 'Указать название бизнеса');
      edit.title = configuredName ? `Изменить название «${configuredName}»` : 'Указать название бизнеса';
    }

    function emitActiveOrganization(temporaryFailure = false) {
      // Preserve drafts only on a retryable read.
      const overview = $('#organizationOverviewSection');
      if (overview) overview.dataset.retryWorkspace = temporaryFailure ? 'true' : 'false';
      const organization = getActiveOrganization();
      renderProviderBrand(organization);
      onActiveOrganizationChange?.(organization);
    }

    function reset() {
      ++requestRevision;
      write?.();
      writeUnconfirmed = false;
      people?.reset();
      organizations = [];
      pendingInvitations = [];
      activeOrganizationId = '';
      availability = null;
      render();
      $('#organizationRoleBadge').textContent = 'Загрузка';
      if ($('#teamBadge')) $('#teamBadge').textContent = '0';
      emitActiveOrganization();
    }

    function setUnavailable(message, unsupported = false, temporaryFailure = false) {
      availability = unsupported ? 'unsupported' : 'error';
      organizations = [];
      pendingInvitations = [];
      if (!temporaryFailure) activeOrganizationId = '';
      finishLoading();
      $('#organizationWorkspace').hidden = true;
      $('#organizationPersonalInvites').hidden = true;
      $('#organizationName').disabled = true;
      $('#organizationUnavailable').querySelector('strong').textContent = unsupported
        ? 'Раздел пока не активирован' : 'Не удалось загрузить организацию';
      $('#organizationUnavailable').hidden = false;
      $('#organizationUnavailableText').textContent = message;
      $('#organizationRoleBadge').textContent = unsupported ? 'Не активировано' : 'Ошибка загрузки';
      if ($('#teamBadge')) $('#teamBadge').textContent = '0';
      emitActiveOrganization(temporaryFailure);
    }

    function validWorkspace(payload) {
      const source = payload?.workspace || payload;
      const rows = value => Array.isArray(value) && value.every(item =>
        item && typeof item === 'object' && !Array.isArray(item));
      // Validate the whole snapshot before replacing the current workspace.
      return rows(source?.organizations)
        && (source.pending_invitations == null || rows(source.pending_invitations))
        && source.organizations.every(org => typeof org.id === 'string' && org.id.trim()
          && typeof org.name === 'string'
          && (org.can_manage === undefined || typeof org.can_manage === 'boolean')
          && (org.members == null || (rows(org.members)
            && org.members.every(member => typeof member.display_name === 'string')))
          && ['locations', 'invitations', 'audit'].every(key => org[key] == null || rows(org[key])));
    }

    function applyPayload(payload) {
      const source = payload?.workspace || payload;
      organizations = Array.isArray(source?.organizations) ? source.organizations : [];
      pendingInvitations = Array.isArray(source?.pending_invitations) ? source.pending_invitations : [];
      const orgs = workingOrganizations();
      if (!orgs.some(item => item.id === activeOrganizationId)) activeOrganizationId = orgs[0]?.id || '';
      availability = 'ready';
      render();
      emitActiveOrganization();
    }

    function isUnsupportedError(error) {
      return error.code === 'PGRST202' || error.code === '42883';
    }

    function startLoading() {
      $('#organizationLoading').hidden = false;
      $('#organizationLoading').setAttribute('aria-busy', 'true');
      $('#organizationUnavailable').hidden = true;
    }

    function finishLoading() {
      $('#organizationLoading').hidden = true;
      $('#organizationLoading').removeAttribute('aria-busy');
    }

    async function load(overview) {
      if (write) return { ok: false, optional: true, busy: true };
      const userId = getCurrentUser()?.id;
      const generation = getSessionGeneration();
      const revision = ++requestRevision;
      if (!userId) return { ok: false, optional: true };
      startLoading();
      if (availability !== 'ready') $('#organizationWorkspace').hidden = true;
      let response;
      try { response = await db.rpc('get_minuta_workspace'); }
      catch { response = { error: { code: 'NETWORK_ERROR' } }; }
      const { data, error: transportError } = response || {};
      const error = transportError || (response?.status === 0 || !validWorkspace(data) ? { code: 'INVALID_WORKSPACE' } : null);
      if (!sessionIsCurrent(userId, generation) || revision !== requestRevision) return { ok: false, optional: true, stale: true };
      if (error) {
        const accessDenied = [401, 403].includes(response?.status)
          || ['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(error.code);
        const unsupported = !accessDenied && isUnsupportedError(error);
        setUnavailable(
          unsupported
            ? 'База ещё не обновлена до версии команды. Старые записи, услуги и расписание продолжают работать.'
            : 'Не удалось безопасно загрузить команду. Другие разделы кабинета не заблокированы.',
          unsupported,
          !unsupported && !accessDenied
        );
        return { ok: false, optional: true, unsupported };
      }
      const source = data.workspace || data;
      if (overview === true && !writeUnconfirmed &&
          JSON.stringify([organizations, pendingInvitations]) === JSON.stringify([source.organizations, source.pending_invitations || []])) {
        finishLoading();
        $('#organizationOverviewSection').dispatchEvent(new Event('minuta:workspace-verified'));
      } else applyPayload(data);
      writeUnconfirmed = false;
      return { ok: true, optional: true };
    }

    function render() {
      if (availability === null) {
        startLoading();
        $('#organizationPersonalInvites').hidden = true;
        $('#organizationWorkspace').hidden = true;
        return;
      }
      people?.capture();
      finishLoading();
      $('#organizationUnavailable').hidden = true;
      $('#organizationPersonalInvites').hidden = !pendingInvitations.length;
      $('#personalInvitationsList').innerHTML = pendingInvitations.map(personalInvitationCard).join('');
      const orgs = workingOrganizations();
      $('#organizationWorkspace').hidden = !orgs.length;
      if (!orgs.length) {
        availability = 'error';
        if (!pendingInvitations.length) {
          $('#organizationUnavailable').querySelector('strong').textContent = 'Нет доступной организации';
          $('#organizationUnavailable').hidden = false;
          $('#organizationUnavailableText').textContent = organizations.length
            ? 'Рабочая организация пока не создана. Создайте её или обратитесь к владельцу команды.'
            : 'Вы пока не состоите в активной организации. Обратитесь к владельцу или администратору.';
        }
        $('#organizationRoleBadge').textContent = pendingInvitations.length ? 'Приглашение' : 'Нет доступа';
        if ($('#teamBadge')) $('#teamBadge').textContent = '0';
        return;
      }
      const organization = activeOrganization();
      const canManage = Boolean(organization.can_manage);
      const members = Array.isArray(organization.members) ? organization.members : [];
      const locations = Array.isArray(organization.locations) ? organization.locations : [];
      const invitations = Array.isArray(organization.invitations) ? organization.invitations : [];
      const audit = Array.isArray(organization.audit) ? organization.audit : [];
      const switcher = $('#organizationSwitcher');

      $('#organizationRoleBadge').textContent = roleLabels[organization.current_role] || 'Участник';
      if ($('#teamBadge')) $('#teamBadge').textContent = String(members.filter(item => item.active).length || 1);
      $('#organizationTitle').textContent = organization.name;
      $('#organizationAvatar').textContent = (typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('ru').segment(organization.name).containing(0)?.segment
        : Array.from(organization.name)[0])?.toUpperCase() || '';
      $('#organizationSlug').textContent = `Код организации: ${organization.public_slug || 'не указан'}`;
      $('#organizationPublicState').textContent = organization.public_booking_enabled
        ? 'Онлайн-запись команды включена'
        : 'Онлайн-запись команды пока выключена';
      $('#organizationName').value = organization.name;
      $('#organizationName').disabled = !canManage;
      $('#organizationForm').querySelector('button').hidden = !canManage;
      $('#organizationSwitcherField').hidden = orgs.length < 2;
      const labels = orgs.map(item => `${item.name} · ${roleLabels[item.current_role] || item.current_role}`);
      const occurrences = new Map();
      for (const label of labels) occurrences.set(label, (occurrences.get(label) || 0) + 1);
      switcher.innerHTML = orgs.map((item, index) => {
        const label = labels[index];
        const suffix = occurrences.get(label) > 1 && item.public_slug ? ' · ' + item.public_slug : '';
        return `<option value="${escapeHtml(item.id)}" ${item.id === organization.id ? 'selected' : ''}>${escapeHtml(label + suffix)}</option>`;
      }).join('');

      $('#locationsCount').textContent = String(locations.filter(item => item.active).length);
      $('#locationsList').innerHTML = locations.length ? locations.map(location => locationCard(location, canManage)).join('') : emptyState('Филиалов пока нет', 'Добавьте первое место работы.');
      $('#locationCreator').hidden = !canManage;

      $('#membersCount').textContent = String(members.filter(item => item.active).length);
      $('#membersList').innerHTML = members.length ? members.map(member => memberCard(member, organization, canManage)).join('') : emptyState('Сотрудников пока нет', 'Пригласите специалиста по email.');
      $('#memberCreator').hidden = !canManage;
      const ownerOnlyOptions = $$('#memberRole option[value="owner"], #memberRole option[value="admin"]');
      ownerOnlyOptions.forEach(option => { option.disabled = organization.current_role !== 'owner'; });

      $('#invitationsPanel').hidden = !canManage || !invitations.length;
      $('#invitationsCount').textContent = String(invitations.length);
      $('#invitationsList').innerHTML = invitations.map(invitationCard).join('');

      $('#organizationAuditPanel').hidden = !canManage;
      const rolePanel = $('#organizationNamedRoles');
      if (rolePanel) rolePanel.hidden = !canManage || organization.current_role !== 'owner';
      $('#auditCount').textContent = String(audit.length);
      $('#organizationAuditList').innerHTML = audit.length ? audit.map(item => auditCard(item, members)).join('') : emptyState('Изменений пока нет', 'Здесь появится история действий с командой.');
      applyWriteAvailability();
      people?.setOrganization(organization);
    }

    function emptyState(title, text) {
      return `<div class="provider-empty compact-empty"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></div>`;
    }

    function locationCard(location, canManage) {
      const state = location.active ? 'Активен' : 'Отключён';
      const timezone = location.timezone || 'Europe/Samara';
      const zoneLabel = timezone === 'Europe/Samara' ? 'Самара, UTC+4' : timezone;
      const zone = `<small class="organization-location-zone">Часовой пояс: ${escapeHtml(zoneLabel)}</small>`;
      if (!canManage) return `<article class="organization-row"><div class="organization-row-main"><strong>${escapeHtml(location.name)}</strong><small>${escapeHtml(location.address || 'Адрес не указан')}</small>${zone}</div><span class="organization-status ${location.active ? 'is-active' : ''}">${location.is_primary ? 'Основной' : escapeHtml(state)}</span></article>`;
      return `<details class="organization-row organization-editor" data-location-card="${escapeHtml(location.id)}"><summary><div class="organization-row-main"><strong>${escapeHtml(location.name)}</strong><small>${escapeHtml(location.address || 'Адрес не указан')}</small>${zone}</div><span class="organization-status ${location.active ? 'is-active' : ''}">${location.is_primary ? 'Основной' : escapeHtml(state)}</span></summary><form data-location-form="${escapeHtml(location.id)}"><label>Название<input name="name" maxlength="120" value="${escapeHtml(location.name)}" required></label><label>Адрес<input name="address" maxlength="500" value="${escapeHtml(location.address || '')}"></label><input name="timezone" type="hidden" value="${escapeHtml(timezone)}"><p class="settings-hint">Часовой пояс: ${escapeHtml(zoneLabel)}. Изменить его здесь нельзя.</p><div class="organization-checks"><label><input name="active" type="checkbox" ${location.active ? 'checked' : ''} ${location.is_primary ? 'disabled' : ''}><span>Филиал активен</span></label><label><input name="primary" type="checkbox" ${location.is_primary ? 'checked disabled' : ''}><span>Сделать основным</span></label></div><p class="form-error" data-location-error hidden></p><button class="secondary-button" type="submit" data-organization-write>Сохранить филиал</button></form></details>`;
    }

    function memberCard(member, organization, canManage) {
      const role = roleLabels[member.role] || member.role;
      const subtitle = [member.email, !member.active ? 'доступ отключён' : member.is_bookable ? 'принимает клиентов' : 'не принимает клиентов'].filter(Boolean).join(' · ');
      const canEdit = canManage && !(organization.current_role === 'admin' && member.role !== 'specialist');
      if (!canEdit) return `<article class="organization-row ${member.active ? '' : 'is-muted'}"><span class="member-avatar">${escapeHtml(member.display_name.slice(0, 1).toUpperCase())}</span><div class="organization-row-main"><strong>${escapeHtml(member.display_name)}${member.is_current_user ? ' <em>это вы</em>' : ''}</strong><small>${escapeHtml(subtitle)}</small></div><span class="organization-role">${escapeHtml(role)}</span></article>`;
      const roleOptions = Object.entries(roleLabels).map(([value, label]) => `<option value="${value}" ${member.role === value ? 'selected' : ''} ${organization.current_role !== 'owner' && value !== 'specialist' ? 'disabled' : ''}>${escapeHtml(label)}</option>`).join('');
      return `<details class="organization-row organization-editor ${member.active ? '' : 'is-muted'}" data-member-card="${escapeHtml(member.user_id)}"><summary><span class="member-avatar">${escapeHtml(member.display_name.slice(0, 1).toUpperCase())}</span><div class="organization-row-main"><strong>${escapeHtml(member.display_name)}${member.is_current_user ? ' <em>это вы</em>' : ''}</strong><small>${escapeHtml(subtitle)}</small></div><span class="organization-role">${escapeHtml(role)}</span></summary><form data-member-form="${escapeHtml(member.user_id)}"><label>Роль<select name="role">${roleOptions}</select></label><div class="organization-checks"><label><input name="bookable" type="checkbox" ${member.is_bookable ? 'checked' : ''}><span>Принимает клиентов<small>Нужны доступ к организации, активная услуга и включённая онлайн-запись команды.</small></span></label><label><input name="active" type="checkbox" ${member.active ? 'checked' : ''}><span>Доступ к организации<small>Выключение закроет сотруднику эту организацию и онлайн-запись; аккаунт сохранится.</small></span></label></div><p class="form-error" data-member-error hidden></p><button class="secondary-button" type="submit" data-organization-write>Сохранить права</button></form></details>`;
    }

    function invitationCard(invitation) {
      const expires = new Date(invitation.expires_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
      return `<article class="organization-row"><div class="organization-row-main"><strong>${escapeHtml(invitation.email)}</strong><small>${escapeHtml(roleLabels[invitation.role] || invitation.role)} · до ${escapeHtml(expires)}</small></div><button class="organization-cancel" type="button" data-cancel-invitation="${escapeHtml(invitation.id)}" data-organization-write>Отменить</button></article>`;
    }

    function personalInvitationCard(invitation) {
      const expires = new Date(invitation.expires_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
      return `<article class="organization-row"><div class="organization-row-main"><strong>${escapeHtml(invitation.organization_name)}</strong><small>${escapeHtml(roleLabels[invitation.role] || invitation.role)} · до ${escapeHtml(expires)}</small></div><button class="primary compact-button" type="button" data-accept-invitation="${escapeHtml(invitation.id)}" data-organization-write>Принять</button></article>`;
    }

    function auditCard(item, members) {
      const actor = members.find(member => member.user_id === item.actor_id)?.display_name || 'Система';
      const time = new Date(item.created_at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      return `<article><span></span><div><strong>${escapeHtml(actionLabels[item.action] || 'Изменение')}</strong><small>${escapeHtml(actor)} · ${escapeHtml(time)}</small></div></article>`;
    }

    function showError(selector, message) {
      const holder = $(selector);
      if (!holder) return;
      holder.textContent = message;
      holder.hidden = false;
    }

    function clearError(selector) {
      const holder = $(selector);
      if (!holder) return;
      holder.textContent = '';
      holder.hidden = true;
    }

    function providerInviteLink() {
      try { return new URL('provider.html?invite=team', window.location.href).href; }
      catch { return 'provider.html?invite=team'; }
    }

    async function mutate(rpc, parameters, button, successMessage, errorSelector) {
      if (write) return false;
      if (writeUnconfirmed) {
        notify('Сначала обновите список: результат предыдущего сохранения ещё не подтверждён.');
        return false;
      }
      if (!requireWrites()) return false;
      const userId = getCurrentUser()?.id;
      const generation = getSessionGeneration();
      const interruptedRead = !$('#organizationLoading').hidden;
      ++requestRevision;
      if (!userId) return false;
      const text = button?.textContent;
      const done = write = () => {
        write = null;
        people?.setBusy(false);
        if (button) { button.disabled = false; button.textContent = text; }
      };
      people?.setBusy(true);
      const form = button?.closest?.('form');
      const submitted = people?.snapshot(form);
      if (errorSelector) clearError(errorSelector);
      if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
      let response;
      try { response = await db.rpc(rpc, parameters); }
      catch { response = { error: { code: 'UNCONFIRMED_WRITE' } }; }
      const { data, error: transportError } = response || {};
      const error = response?.status === 0 ? { code: 'UNCONFIRMED_WRITE' }
        : transportError || (!validWorkspace(data) ? { code: 'UNCONFIRMED_WRITE' } : null);
      if (write !== done) return false;
      done();
      if (!sessionIsCurrent(userId, generation)) return false;
      if (error) {
        writeUnconfirmed = error.code === 'UNCONFIRMED_WRITE' || /failed to fetch|network|abort|timeout|connection/i.test(error.message || '');
        const messages = {
          last_owner_must_remain: 'Нельзя отключить или понизить последнего владельца.',
          select_another_primary_first: 'Сначала назначьте другой основной филиал.',
          primary_location_must_be_active: 'Основной филиал должен оставаться активным.',
          admin_can_invite_specialist_only: 'Администратор может приглашать только специалистов.',
          admin_can_manage_specialists_only: 'Администратор не может изменять владельцев и других администраторов.'
        };
        const key = Object.keys(messages).find(item => `${error.message || ''} ${error.details || ''}`.includes(item));
        const message = messages[key] || (writeUnconfirmed
          ? 'Не удалось подтвердить сохранение. Обновите список перед повтором — изменение могло сохраниться.'
          : 'Изменение не сохранено. Проверьте данные и повторите.');
        if (errorSelector) showError(errorSelector, message); else notify(message);
        people?.announce(message);
        if (interruptedRead) {
          // The write invalidated the pending read.
          finishLoading();
          $('#organizationOverviewSection')?.dispatchEvent(new Event('minuta:workspace-read-interrupted'));
        }
        return false;
      }
      people?.saved(form, submitted);
      applyPayload(data);
      if (successMessage) notify(successMessage);
      people?.announce(successMessage || 'Изменение сохранено');
      return data;
    }

    async function handleSubmit(event) {
      const organization = activeOrganization();
      if (!organization) return;
      if (event.target.id === 'organizationForm') {
        event.preventDefault();
        await mutate('update_minuta_organization', { p_organization: organization.id, p_name: $('#organizationName').value.trim() }, event.submitter, 'Название сохранено', '#organizationError');
      }
      if (event.target.id === 'locationForm') {
        event.preventDefault();
        const saved = await mutate('create_minuta_location', { p_organization: organization.id, p_name: $('#locationName').value.trim(), p_address: $('#locationAddress').value.trim(), p_timezone: $('#locationTimezone').value }, event.submitter, 'Филиал добавлен', '#locationError');
        if (saved && !people?.hasDraft(event.target)) { event.target.reset(); $('#locationTimezone').value = 'Europe/Samara'; $('#locationCreator').open = false; }
      }
      if (event.target.id === 'memberInviteForm') {
        event.preventDefault();
        const result = await mutate('invite_minuta_member', { p_organization: organization.id, p_email: $('#memberEmail').value.trim(), p_role: $('#memberRole').value, p_is_bookable: $('#memberBookable').checked }, event.submitter, '', '#memberInviteError');
        if (result) {
          notify(result.status === 'already_member' ? 'Этот сотрудник уже числится в организации' : 'Приглашение действует 14 дней');
          const share = $('#memberInviteShare');
          if (share) share.hidden = result.status !== 'pending';
          if (!people?.hasDraft(event.target)) { event.target.reset(); $('#memberBookable').checked = true; $('#memberCreator').open = false; }
        }
      }
      const locationForm = event.target.closest('[data-location-form]');
      if (locationForm) {
        event.preventDefault();
        const id = locationForm.dataset.locationForm;
        await mutate('update_minuta_location', { p_location: id, p_name: locationForm.elements.name.value.trim(), p_address: locationForm.elements.address.value.trim(), p_timezone: locationForm.elements.timezone.value, p_active: locationForm.elements.active.checked || locationForm.elements.active.disabled, p_is_primary: locationForm.elements.primary.checked }, event.submitter, 'Филиал сохранён', `[data-location-card="${id}"] [data-location-error]`);
      }
      const memberForm = event.target.closest('[data-member-form]');
      if (memberForm) {
        event.preventDefault();
        const id = memberForm.dataset.memberForm;
        await mutate('update_minuta_member', { p_organization: organization.id, p_user: id, p_role: memberForm.elements.role.value, p_is_bookable: memberForm.elements.bookable.checked, p_active: memberForm.elements.active.checked }, event.submitter, 'Права сотрудника сохранены', `[data-member-card="${id}"] [data-member-error]`);
      }
    }

    async function handleClick(event) {
      const retry = event.target.closest('#reloadOrganization');
      if (retry) await load();
      if (event.target.closest('[data-people-reload]')) await load();
      const cancel = event.target.closest('[data-cancel-invitation]');
      if (cancel) await mutate('cancel_minuta_invitation', { p_invitation: cancel.dataset.cancelInvitation }, cancel, 'Приглашение отменено');
      const accept = event.target.closest('[data-accept-invitation]');
      if (accept) await mutate('accept_minuta_invitation', { p_invitation: accept.dataset.acceptInvitation }, accept, 'Вы присоединились к команде');
      const copyInvite = event.target.closest('#copyMemberInviteLink');
      if (copyInvite) {
        try {
          await navigator.clipboard.writeText(providerInviteLink());
          notify('Ссылка для сотрудника скопирована');
        } catch {
          notify('Не удалось скопировать ссылку. Откройте кабинет и передайте его адрес сотруднику.');
        }
      }
    }

    function handleChange(event) {
      if (event.target.id !== 'organizationSwitcher') return;
      if (write) { event.target.value = activeOrganizationId; return; }
      const next = workingOrganizations().find(item => item.id === event.target.value);
      if (!next) return;
      people?.capture();
      requestRevision += 1;
      activeOrganizationId = next.id;
      render();
      emitActiveOrganization();
    }

    function bind() {
      people?.bind();
      $('#organizationOverviewSection')?.addEventListener('minuta:refresh-organization', event => {
        if (write || availability !== 'ready') return;
        event.preventDefault();
        if (window.navigator?.onLine !== false) void load(true);
      });
      document.addEventListener('submit', handleSubmit);
      document.addEventListener('click', handleClick);
      document.addEventListener('change', handleChange);
    }

    function getAuditSnapshot(orgId) {
      const org = activeOrganization();
      if (!org || org.id !== orgId || !['owner','admin'].includes(org.current_role)
          || org.can_manage === false || !Array.isArray(org.audit)) return null;
      return org.audit.slice(0,20).map(({id,action,actor_id,subject_id,created_at}) =>
        ({id,action,actor_id,subject_id,created_at}));
    }
    // Render only. Cached roles must never become authority for live controllers.
    function showCopy(org) {
      const prior=[organizations,pendingInvitations,activeOrganizationId,availability];
      try {
        organizations=[org];pendingInvitations=[];activeOrganizationId=org.id;availability='copy';
        render();
      } finally { [organizations,pendingInvitations,activeOrganizationId,availability]=prior; }
    }
    return { bind, load, render, reset, showCopy, getActiveOrganization, getOrganizations, getAuditSnapshot, get availability() { return availability; } };
  }

  window.MinutaOrganization = { createController };
})();
