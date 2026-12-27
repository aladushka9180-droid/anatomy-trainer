// Loaded only on demand. A login choice is local to this page, never a credential.
(() => {
  const auth = window.MinutaSocialAuth;
  const dialog = document.createElement('dialog');
  dialog.id = 'telegramAccess';
  dialog.setAttribute('aria-labelledby','tgTitle');
  const styles = document.createElement('style');
  styles.textContent = `
    #telegramAccess{width:min(410px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);margin:auto;padding:clamp(16px,5vw,26px);border:0;border-radius:22px;background:var(--theme-surface,#fff);color:var(--theme-ink,#182b25);box-shadow:0 12px 54px #102f252b;overflow:auto;overscroll-behavior:contain}
    #telegramAccess::backdrop{background:rgba(16,30,35,.48)}
    #telegramAccess h2{margin:0 0 12px;font-size:22px;line-height:1.2;color:inherit}
    #telegramAccess p,#telegramIntent{margin:0 0 12px;font-size:14px;line-height:1.45;overflow-wrap:anywhere}
    #telegramAccess button,#telegramIntent button{display:block;width:100%;margin-top:8px;min-height:46px;padding:10px;border:1px solid var(--theme-line,#cbded6);border-radius:13px;font-size:14px;font-weight:650;line-height:1.35;white-space:normal;color:inherit;background:transparent}
    #telegramAccess .tgAction{color:white;background:#096c9c;border-color:transparent}
    #telegramAccess .tgBack,#telegramIntent button{border:0;margin-top:3px}
    #telegramAccess button:focus-visible,#telegramIntent button:focus-visible{outline:2px solid currentColor;outline-offset:-4px}
    #telegramAccess button:hover,#telegramIntent button:hover{box-shadow:inset 0 0 0 2px currentColor}
    #telegramAccess [role=alert]:not(:empty){margin-top:12px;color:#ac2840}
    #telegramIntent{padding:12px 14px 0;background:#eef8ff;color:#185471;border-radius:14px;margin:0}
  `;
  document.head.append(styles);
  document.body.append(dialog);

  function panel(title, message) {
    const heading = document.createElement('h2');
    heading.id = 'tgTitle';
    heading.textContent = title;
    const body = document.createElement('p');
    body.textContent = message;
    dialog.replaceChildren(heading,body);
  }
  function button(label, action, className='', parent=dialog) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.className = className;
    el.onclick = action;
    parent.append(el);
    return el;
  }
  function show() {
    button('Отмена',()=>dialog.close(),'tgBack');
    dialog.showModal();
  }
  let pending = null;
  function cancel() {
    pending = null;
    $('#telegramIntent')?.remove();
  }
  function existing() {
    dialog.close();
    const hint = document.createElement('div');
    hint.id = 'telegramIntent';
    hint.setAttribute('role','status');
    hint.textContent = 'Войдите в свой кабинет. Затем подтвердите привязку Telegram.';
    button('Отменить привязку',cancel,'',hint);
    $('#loginForm').prepend(hint);
    pending = {until:Date.now()+10*60*1000};
    setTimeout(()=>{ if (hint.isConnected) cancel(); },10*60*1000);
    $('#loginEmail').focus();
    hint.scrollIntoView({block:'nearest'});
  }
  $('#loginForm').addEventListener('submit',()=>{
    if (pending) pending.email = $('#loginEmail').value.trim().toLowerCase();
  });
  $('#providerPhoneLoginForm').addEventListener('submit',()=>{
    if (pending && providerLoginCodeRequested) pending.phone = providerLoginPhone;
  });
  $$('[data-auth-tab],#forgotPasswordButton').forEach(el=>el.addEventListener('click',cancel));
  window.addEventListener('minuta:provider-session-reset',()=>{
    dialog.close();
    if (currentUser) cancel();
  });
  function choose(login) {
    if (currentUser || $('#loginForm').hidden || !auth.enabled('telegram') || dialog.open) return;
    cancel();
    panel('Вход через Telegram','Если у вас уже есть записи или услуги, выберите свой кабинет. Первая авторизация через непривязанный Telegram создаст отдельный кабинет.');
    button('У меня уже есть аккаунт',existing,'tgAction');
    const proceed = ()=>{ dialog.close(); if (!currentUser) login(); };
    button('Я новый пользователь',proceed);
    button('Войти через привязанный Telegram',proceed);
    show();
  }
  function signedIn() {
    const intent = pending;
    cancel();
    const id = currentUser?.id, generation = sessionGeneration;
    if (!id || !intent || Date.now()>intent.until || providerSessionTrust!=='verified') return;
    if (!(intent.email && intent.email===currentUser.email?.toLowerCase()) &&
        !(intent.phone && intent.phone==='+'+currentUser.phone)) return;
    if (auth.isLinked(currentUser,'telegram')) return notify('Telegram уже привязан к этому кабинету');
    panel('Привязать Telegram?', 'Вы вошли в кабинет '+(currentUser.email || intent.phone)+'. Проверьте, что это нужный аккаунт. Привязка сохранит ваши записи и услуги в этом кабинете.');
    const error = document.createElement('p');
    error.setAttribute('role','alert');
    const submit = button('Привязать Telegram',async()=>{
      const active = ()=>dialog.open && dialog.contains(submit) && sessionIsCurrent(id,generation) && providerSessionTrust==='verified';
      submit.disabled = true;
      error.textContent = '';
      try {
        const {data,error:failed} = await db.auth.getUser();
        if (!active()) return;
        if (failed || data?.user?.id!==id) {
          error.textContent = 'Не удалось подтвердить кабинет. Проверьте вход и попробуйте снова.';
          return;
        }
        if (auth.isLinked(data.user,'telegram')) {
          dialog.close();
          return notify('Telegram уже привязан к этому кабинету');
        }
        await auth.start(db,'telegram','provider-link','provider.html?view=settings',id);
      } catch (e) {
        if (active()) error.textContent = e.code==='manual_linking_disabled' ? 'Привязка пока недоступна на сервере.' : auth.message(e);
      } finally { if (active()) submit.disabled = false; }
    },'tgAction');
    dialog.append(error);
    show();
  }
  window.MinutaTelegramAccess = Object.freeze({choose,signedIn});
})();
