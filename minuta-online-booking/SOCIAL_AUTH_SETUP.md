# Вход через Telegram и VK ID

Видимость кнопок задаёт `config.js` → `socialAuthProviders`. Секреты провайдеров и сервисная роль Supabase не хранятся в репозитории и не попадают в `config.js` или GitHub Pages.

## Telegram

- Провайдер Supabase Auth `custom:telegram` (OIDC, issuer `https://oauth.telegram.org`), кнопка доступна и клиентам, и исполнителям.
- Разрешённые возвраты в Supabase URL Configuration:
  - `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html`;
  - `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/my-bookings.html`.
- Исполнитель привязывает Telegram во входе или в «Настройки → Способы входа». Клиент входит через Telegram на `my-bookings.html`; профиль связывается серверной функцией `bootstrap_client_identity_session_from_booking` (миграции v91 и v231).

## VK ID

VK ID не проходит через Supabase Auth: вход целиком клиентский, с обменом кода на серверной Edge-функции.

1. Приложение VK ID («Онлайн запись», платформа Web), `client_id = 54976599`.
2. Доверенный Redirect URL в настройках приложения: `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/my-bookings.html`.
3. Кнопка VK ID показывается только на `my-bookings.html` (`CLIENT_ONLY` в `social-auth.js`). На странице исполнителя она остаётся «Не подключён».
4. По нажатию браузер генерирует PKCE `code_verifier` (S256) и `state`, сохраняет их в `sessionStorage` и уходит на `https://id.vk.ru/authorize?response_type=code&client_id=…&redirect_uri=…&state=…&code_challenge=…&code_challenge_method=S256`.
5. VK ID возвращает на `my-bookings.html` параметр `payload` (JSON с `code`, `state`, `device_id`, `type: "code_v2"`). Страница сверяет `state` с сохранённым, очищает адрес и отправляет `code`, `device_id`, `code_verifier`, `manage_token` (если открыта ссылка из сообщения) и `device_name` на `POST ${supabaseUrl}/functions/v1/vk-client-session`.
6. Edge-функция `supabase/functions/vk-client-session` (`verify_jwt = false` в `supabase/config.toml`) меняет код на `https://id.vk.ru/oauth2/auth`, читает `user_id` из `https://id.vk.ru/oauth2/user_info` и вызывает RPC `bootstrap_client_vk_session` с ключом `service_role`. Клиенту возвращается `session_token`, `session_expires_at` или `error_code`.

Миграция `supabase-migration-v232.sql` (требует применённой v231) добавляет `client_accounts.vk_user_id`, уникальный частичный индекс и функцию `bootstrap_client_vk_session(p_vk_user_id, p_manage_token, p_device_name)`, доступную только роли `service_role`. Первый вход через VK ID требует ссылку на запись (`manage_token`), чтобы привязать существующий клиентский профиль; последующие входы открывают записи сразу. Откаты: `recovery/rollback-client-vk-v232.sql`, `recovery/rollback-client-identity-booking-v231.sql`.

Ответы Edge-функции: `client_identity_not_linked` (нет привязки, нужна свежая ссылка из сообщения), `booking_unavailable` (ссылка не подходит), `client_identity_conflict` (профиль уже связан с другим Telegram или VK ID), `invalid_access`, `invalid_request`, `vk_auth_failed`, `server_error`.

## Связывание без дублей

- Один профиль `client_accounts` может быть связан либо с Telegram (`auth_user_id`), либо с VK ID (`vk_user_id`), но не с обоими сразу: серверные функции возвращают `client_identity_conflict` и ничего не перепривязывают.
- Клиентский вход на `my-bookings.html` — только кнопки Telegram и VK ID. Формы входа по личному коду и SMS из клиентской зоны убраны; вход исполнителя по email/паролю не менялся.
- Яндекс ID (`yandex`) не подключён, флаг в `config.js` — `false`.

## Порядок выпуска

1. Применить миграции `v91 → v231 → v232` после подтверждённой резервной копии.
2. Развернуть Edge-функцию `vk-client-session` с отключённой проверкой JWT.
3. Проверить, что `bootstrap_client_vk_session` недоступна ролям `anon`/`authenticated`.
4. После проверки провайдера в production включать его флаг в `config.js` и выпускать статические ресурсы.
