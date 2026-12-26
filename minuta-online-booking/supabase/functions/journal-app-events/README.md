# События приложений журнала: доверенный приём use/error

`journal-app-events` — серверный приёмник событий `use` и `error` для приложений журнала и визита (`journal_apps_v209`, кандидат `journal-app-developer` v234). Сам по себе он не создаёт события: загрузка iframe, открытие слота и чтение списка приложений ничего не записывают.

## Путь события

1. Приложение в iframe (sandbox `allow-scripts`, без доступа к данным клиентов) явно сообщает хосту о действии пользователя или ошибке: `postMessage({ type: "minuta-journal-app-event", eventId: "<uuid>", kind: "use" | "error" })`. Других полей и типов нет.
2. `journal-app-frames.js` принимает сообщение только от `contentWindow` собственного iframe, только с тремя разрешёнными полями, только `use`/`error` и только с каноническим UUID; повторный `eventId` в рамках одного окна игнорируется, `appId` берётся из одобренной регистрации, а не из сообщения. Загрузка iframe и нажатие «Открыть приложение» событий не создают.
3. `journal-apps-ui.js` передаёт проверенное событие в `db.functions.invoke("journal-app-events", { body })` с JWT текущего пользователя. Ошибка вызова не показывается пользователю и не влияет на работу приложения.
4. Edge Function проверяет JWT через GoTrue (`/auth/v1/user`), строго разбирает тело (не более 2048 байт) и вызывает серверную функцию `record_minuta_journal_app_provider_event_v234(p_actor, p_app, p_event, p_kind)` только сервисным ключом. Клиентские роли её вызвать не могут.

Серверная функция принимает событие только для включённого приложения и активного участника его активной организации; дата дня всегда серверная. Повтор `eventId` возвращает `recorded:false` без новой строки, тот же `eventId` с другим типом — `409 event_conflict`. Отказы: `401 unauthorized`, `403 origin_denied`/`event_denied`, `400 invalid_request`, `503 not_available` (миграция ещё не применена), `502/504` при сбое GoTrue/БД. Идентификаторы и токены не возвращаются и не журналируются. `install` через этот путь не принимается.

## Настройка

Функция использует автоматические переменные Edge Runtime `SUPABASE_URL`, `SUPABASE_ANON_KEY` (или `SUPABASE_PUBLISHABLE_KEYS.default`) и `SUPABASE_SERVICE_ROLE_KEY` (или `SUPABASE_SECRET_KEYS.default`). Дополнительные origin для CORS можно перечислить в `JOURNAL_APP_EVENTS_ALLOWED_ORIGINS`; по умолчанию разрешён только `https://aladushka9180-droid.github.io`. В `supabase/config.toml` включён `verify_jwt = true`.

Порядок выпуска: сначала применяется миграция v234 (после защищённой копии и репетиции), затем публикуется функция. До применения миграции вызовы безопасно возвращают `503 not_available` и ничего не пишут.

## Тест

```bash
deno check minuta-online-booking/supabase/functions/journal-app-events/index.ts
deno test minuta-online-booking/supabase/functions/journal-app-events/handler_test.ts
```

Тесты используют внедрённые зависимости и не обращаются к production, GoTrue или реальной БД.
