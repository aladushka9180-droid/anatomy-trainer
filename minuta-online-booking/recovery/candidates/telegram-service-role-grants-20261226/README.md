# Права service_role на Telegram-таблицы · проект миграции без номера

Не применять к рабочей базе. Это исходный проект для координатора («КАРДИНАТОР для мастеров 2»), который единолично назначает номер выпуска, готовит изолированную копию и применяет production SQL. Номер миграции в именах файлов намеренно не назначен.

## Подтверждённый пробел

- Миграция `minuta-online-booking/supabase/migrations/20260901090000_client_telegram_notifications.sql` создаёт `public.client_telegram_subscriptions` и `public.telegram_notification_log`, включает RLS и делает только `revoke all ... from public, anon, authenticated`. Выдачи `service_role` в этой и других миграциях репозитория нет.
- В production 17.12.2026 права были выданы разово (run 50144560865, коммит `228e8a3da`, workflow `.github/workflows/reminder-live-grantfix.yml` затем удалён): `grant select, insert, update on table public.client_telegram_subscriptions to service_role; grant select on table public.telegram_notification_log to service_role;`. Воспроизводимого SQL в репозитории не осталось.
- Edge-функция `minuta-online-booking/supabase/functions/telegram-client-notify/index.ts` использует: подписки — `.select("id,chat_id")`, `.select("id")`, `.update({active:false,...})`, `.upsert(...)`; журнал — только `.select("id")` для проверки дубликата, запись идёт через definer-RPC. Минимум для service_role: `SELECT, INSERT, UPDATE` на `client_telegram_subscriptions` и только `SELECT` на `telegram_notification_log`. Права `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER` не выдаются.

## Что делает forward.sql

1. Guard в одной транзакции проверяет: обе таблицы существуют, роли `service_role`, `anon`, `authenticated` существуют, у `service_role` есть `BYPASSRLS` (иначе RLS без политик не даст доступ), RLS на обеих таблицах включён, PUBLIC/anon/authenticated не имеют никаких привилегий на таблицах (через `aclexplode`).
2. Создаёт закрытую метатаблицу `public.minuta_telegram_grant_install_state(installed, added_privileges)` с RLS и без доступа браузерных ролей и service_role. В ней хранятся только сведения о том, какие именно минимальные права добавил этот кандидат.
3. При первом применении выдаёт только отсутствующие из четырёх минимальных прав и записывает в `added_privileges` ровно добавленные. Если права уже были выданы ранее (как в production), ничего не выдаёт и записывает пустые списки — откат такие ранее выданные права не тронет. Частично выданные права сохраняются, добавляются только недостающие.
4. Повторное применение при наличии state-записи — no-op после проверки, что все четыре права на месте, state закрыт и ACL не изменился; при расхождении останавливается (`telegram_grant_install_state_drift`).
5. Проверяет итог: четыре права у service_role, отсутствие доступа у PUBLIC/anon/authenticated, закрытость state, затем `notify pgrst,'reload schema'`.

## Что делает rollback.sql

- Guard проверяет state-таблицу, её ACL, единственную запись `installed=true`, неизменность закрытости целевых таблиц и валидность `added_privileges` по белому списку (только указанные таблицы и привилегии; любые посторонние значения блокируют откат до изменений).
- Отзывает только те привилегии, которые записаны как добавленные кандидатом. Ранее выданные права (например, production grantfix) и любые независимые дополнительные права не отзываются.
- Удаляет только свою state-таблицу. Данные таблиц, подписки, журнал, cron и настройки не меняет.

## verify.sql

Только чтение (`begin read only`): матрица эффективных прав service_role/anon/authenticated, RLS, развёрнутый ACL с grantor/grantable, ACL state-таблицы. Строки Telegram-таблиц не читаются.

## Изолированная проверка

Сейчас выполнен только статический текстовый тест без запуска SQL:

```powershell
node minuta-online-booking/recovery/candidates/telegram-service-role-grants-20261226/static-test.mjs
```

Координатору для приёмки: применить на одноразовой изолированной копии с фактическими ролями/ACL, проверить:
- исходное состояние без грантов → forward выдаёт ровно четыре права, state содержит четыре добавленных, повторный forward — no-op, rollback отзывает четыре и удаляет state, reapplied снова работает;
- исходное состояние с ранее выданными правами (эмуляция production grantfix) → forward не выдаёт ничего (`added_privileges` пустые), rollback не отзывает ранее выданные права;
- частичное исходное состояние → добавляются только недостающие, rollback отзывает только добавленные, прежние остаются;
- `anon`/`authenticated`/PUBLIC по-прежнему без доступа; дрейф ACL или state блокирует применение/откат без частичных изменений (транзакция).

Не назначать номер выпуска и не применять к production в рамках этой подготовки.
