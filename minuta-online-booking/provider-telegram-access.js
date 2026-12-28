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
  styles.textContent += `
    #telegramAccess label{display:block;font-size:14px;font-weight:600}
    #telegramAccess input{display:block;box-sizing:border-box;width:100%;margin:6px 0 12px;min-height:48px;border-radius:12px;padding:8px 12px;background:inherit;color:inherit;font-size:16px;border:1px solid var(--theme-line,#cbded6)}
    #telegramAccess button:disabled{opacity:.55}
  `;
  dialog.addEventListener('close',()=>{ if (!dialog.open) dialog.replaceChildren(); });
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
    if (auth.flow()?.mode==='provider-login') auth.clearFlow();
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
        const before = await db.auth.getSession();
        if (!active()) return;
        const session = before.data?.session;
        if (before.error || session?.user?.id!==id || !session.access_token) throw Error();
        await auth.start(db,'telegram','provider-link','provider.html?view=settings',id,async (result,owns)=>{
          if (!owns()) return;
          if (!active()) throw Error();
          const after = await db.auth.getSession();
          if (!owns()) return;
          if (!active() || after.error || after.data?.session?.user?.id!==id ||
              after.data.session.access_token!==session.access_token || !result?.url) throw Error();
          location.assign(result.url);
        });
      } catch (e) {
        if (active()) error.textContent = e.code==='manual_linking_disabled' ? 'Привязка пока недоступна на сервере.' : auth.message(e);
      } finally { if (active()) submit.disabled = false; }
    },'tgAction');
    dialog.append(error);
    show();
  }
  // No credential, authorization decision or unlink intent survives this dialog.
  async function manage(id, generation) {
    if (!sessionIsCurrent(id,generation) || dialog.open) return;
    const valid = ()=>sessionIsCurrent(id,generation) && providerSessionTrust==='verified' && navigator.onLine;
    const url = new URL('provider.html?view=settings',location.href).href;
    const telegram = user=>user.identities?.find(i=>i.provider==='custom:telegram');
    const confirmed = user=>user.email && user.email_confirmed_at && !user.new_email &&
      user.identities?.some(i=>i.provider==='email' && i.identity_data?.email_verified!==false &&
        i.identity_data?.email?.toLowerCase()===user.email.toLowerCase());
    const queued = 'Сначала синхронизируйте записи с этого устройства, чтобы сохранить их при смене входа.';
    const changed = 'Не удалось подтвердить кабинет. Обновите страницу и проверьте способ входа.';
    function finish(title, text) {
      panel(title,text);
      button('Готово',()=>dialog.close(),'tgAction').focus();
    }
    function field(type,label) {
      const row = document.createElement('label');
      row.textContent = label;
      const input = document.createElement('input');
      input.type = type;
      input.autocomplete = type==='email' ? 'email' : 'current-password';
      input.required = true;
      row.append(input);
      dialog.append(row);
      return input;
    }
    function action(label,run,style='tgAction') {
      const error = document.createElement('p');
      error.setAttribute('role','alert');
      const el = button(label,async()=>{
        const active = ()=>dialog.open && dialog.contains(el) && valid();
        if (!active()) {error.textContent=changed;return;}
        const controls = [...dialog.querySelectorAll('button')];
        controls.forEach(b=>b.disabled=true);
        error.textContent='';
        try {
          const result = await db.auth.getUser();
          if (!active()) return;
          const user = result.data?.user;
          if (result.error || user?.id!==id || !telegram(user)) throw Error();
          await run(user,active,error);
        } catch {
          if (dialog.contains(el)) error.textContent=changed;
        } finally {
          controls.forEach(b=>b.disabled=false);
          if (dialog.contains(el) && !valid()) error.textContent=changed;
        }
      },style);
      dialog.append(error);
    }
    function emailStep() {
      panel('Добавить почту','Введите свободный адрес. Подтвердите его по ссылке из письма. Telegram останется привязанным.');
      const input = field('email','Запасная почта');
      action('Отправить письмо',async(user,active,error)=>{
        if (!input.reportValidity()) return;
        if (user.email || user.new_email) throw Error();
        const result = await db.auth.updateUser({email:input.value.trim()},{emailRedirectTo:url});
        if (!active()) return;
        if (result.error) {
          error.textContent = 'Не удалось отправить письмо. Проверьте адрес и убедитесь, что он свободен.';
          return;
        }
        finish('Проверьте почту','Откройте ссылку из письма. Затем вернитесь сюда и задайте пароль по ссылке на почту. Вход через Telegram сохранён.');
      });
    }
    function passwordStep(email) {
      panel('Проверить вход по почте','Введите пароль от кабинета '+email+'. Это проверка входа. Для отвязки понадобится ещё одно подтверждение.');
      const input = field('password','Пароль от Eldion');
      action('Проверить вход',async(user,active,error)=>{
        if (!input.reportValidity()) return;
        if (!confirmed(user) || user.email!==email) throw Error();
        const attempt = db.auth.signInWithPassword({email,password:input.value});
        input.value='';
        const result = await attempt;
        if (!active()) return;
        const proof = result.data?.user;
        if (result.error || proof?.id!==id || !confirmed(proof) || proof.email!==email || !result.data.session) {
          error.textContent = 'Вход по паролю не подтверждён. Telegram остаётся привязанным.';
          return;
        }
        const identity = telegram(proof)?.identity_id;
        if (!identity || identity!==telegram(user).identity_id) throw Error();
        confirmStep(email,identity,result.data.session);
      });
      action('Задать пароль по письму',async(user,active,error)=>{
        if (!confirmed(user) || user.email!==email) throw Error();
        if (offlineBookingQueue.length) {error.textContent=queued;return;}
        input.value='';
        const result = await db.auth.resetPasswordForEmail(email,{redirectTo:new URL('provider.html',location.href).href});
        if (!active()) return;
        if (result.error) {error.textContent='Не удалось отправить письмо. Попробуйте позже.';return;}
        finish('Проверьте почту','Задайте пароль по ссылке из письма. После этого снова откройте управление Telegram и проверьте вход по паролю.');
      },'');
    }
    function confirmStep(email,identity,session) {
      const until = Date.now()+120000;
      panel('Отвязать Telegram?', 'Вход через '+email+' проверен. Для этого кабинета останется вход по почте. Записи и услуги останутся здесь. Для переноса войдите в другой кабинет и привяжите Telegram там.');
      action('Отвязать Telegram',async(user,active,error)=>{
        const {data} = await db.auth.getSession();
        if (!active()) return;
        const target = telegram(user);
        if (!confirmed(user) || user.email!==email || target.identity_id!==identity ||
            data?.session?.access_token!==session.access_token || Date.now()>until) throw Error();
        if (offlineBookingQueue.length) {error.textContent=queued;return;}
        const result = await db.auth.unlinkIdentity(target);
        if (!active()) return;
        if (result.error) {
          error.textContent = 'Отвязка не подтверждена. Обновите кабинет и проверьте способы входа.';
          return;
        }
        await db.auth.refreshSession();
        if (!active()) return;
        const check = await db.auth.getUser();
        if (!active()) return;
        const fresh = check.data?.user;
        if (check.error || fresh?.id!==id || telegram(fresh) || !confirmed(fresh) || fresh.email!==email) throw Error();
        currentUser = fresh;
        renderProviderSocialState();
        finish('Telegram отвязан','Для входа в этот кабинет используйте '+email+'. Чтобы привязать Telegram к основному кабинету, выйдите и выберите «У меня уже есть аккаунт» при входе через Telegram.');
      });
      button('Оставить привязку',()=>dialog.close()).focus();
    }
    if (!valid()) return notify('Для управления входом подключитесь к интернету');
    let account;
    try { account = (await db.auth.getUser()).data?.user; } catch {}
    if (!valid() || dialog.open) return;
    if (account?.id!==id || !telegram(account)) return notify(changed);
    if (!account.email && !account.new_email) emailStep();
    else if (confirmed(account)) passwordStep(account.email);
    else panel('Подтвердите почту','Откройте ссылку из письма и обновите кабинет. До подтверждения почты Telegram останется привязанным.');
    show();
    dialog.querySelector('input')?.focus();
  }
  window.MinutaTelegramAccess = Object.freeze({choose,signedIn,manage});
})();
