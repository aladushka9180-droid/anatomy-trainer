# Вход через Telegram и Gmail

Видимость кнопок задаёт `config.js` → `socialAuthProviders`. Секреты провайдеров и сервисная роль Supabase не хранятся в репозитории и не попадают в `config.js` или GitHub Pages. Пока флаг провайдера равен `false`, кнопка на странице клиента скрыта.

## Telegram

- Провайдер Supabase Auth `custom:telegram` (OIDC, issuer `https://oauth.telegram.org`), кнопка доступна и клиентам, и исполнителям.
- Разрешённые возвраты в Supabase URL Configuration:
  - `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html`;
  - `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/my-bookings.html`.
- Исполнитель привязывает Telegram во входе или в «Настройки → Способы входа». Клиент входит через Telegram на `my-bookings.html`; профиль связывается серверной функцией `bootstrap_client_identity_session_from_booking` (миграции v91 и v231).

## Gmail (Google)

- Провайдер Supabase Auth `google`, кнопка «Gmail» показывается только на `my-bookings.html` (`CLIENT_ONLY` в `social-auth.js`). В кабинете исполнителя Google не предлагается.
- В Google Cloud Console создаётся OAuth 2.0 Client ID типа «Веб-приложение» с разрешённым Redirect URI `https://cawexmmrqjvothcbgjxr.supabase.co/auth/v1/callback`.
- В Supabase Dashboard → Authentication → Providers → Google включается провайдер и сохраняются Client ID и Client Secret. Допустимые возвраты страницы уже перечислены в URL Configuration (`my-bookings.html`).
- По нажатию «Gmail» `social-auth.js` вызывает `signInWithOAuth({ provider: 'google', options: { redirectTo: '…/my-bookings.html?social_auth=1&link=…' } })`, сохраняя режим `client-login` в `sessionStorage`. Supabase возвращает браузер на `my-bookings.html?social_auth=1`; `my-bookings.js` определяет сессию Supabase Auth и вызывает `bootstrap_client_identity_session_from_booking` (если открыта личная ссылка на запись) или `bootstrap_client_identity_session` (для уже привязанного профиля). Первый вход без привязки показывает подсказку открыть личную ссылку на запись; повторный вход открывает записи сразу.
- После проверки провайдера в Supabase флаг `google:true` включается в `config.js`, версия `config.js?v=` поднимается во всех HTML-страницах и в `sw.js`, статические ресурсы публикуются.
- Edge-функция и отдельный серверный обмен для Google не нужны: код, PKCE и сессию обрабатывает Supabase Auth.

## VK ID (не используется)

Код VK ID остался в репозитории как выключенный резерв: флаг `vk:false`, кнопки VK на страницах убраны, миграция `supabase-migration-v232.sql` не применялась, выпускной workflow удалён. Не применять v232 и не разворачивать `vk-client-session` без отдельного решения.

## Связывание без дублей

- Один профиль `client_accounts` связан с одним внешним аккаунтом (`auth_user_id`); серверные функции возвращают `client_identity_conflict` и ничего не перепривязывают.
- Клиентский вход на `my-bookings.html` — кнопки Telegram и Gmail (Яндекс ID выключен). Формы входа по личному коду и SMS из клиентской зоны убраны; вход исполнителя по email/паролю не менялся.
- Яндекс ID (`yandex`) не подключён, флаг в `config.js` — `false`.

## Порядок выпуска

1. Применить миграцию `v231` (требует `v91`) после подтверждённой резервной копии; выпускной workflow `minuta-client-login-release.yml`, стадия `migrate`.
2. Настроить Google в Supabase Auth (Client ID и Client Secret из Google Cloud Console).
3. После проверки провайдера включить `google:true` в `config.js` и выпустить статические ресурсы.
