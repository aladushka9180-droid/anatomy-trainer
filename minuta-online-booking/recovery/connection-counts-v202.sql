-- Only configuration counts and scheduler health, no destinations or credentials.
begin read only;
set local statement_timeout='10s';
select concat('external=',count(*),
 ',webhooks=',(select count(*) from public.integration_webhook_subscriptions_v142 h
 join public.integration_connections_v142 c on c.id=h.connection_id where h.enabled and c.enabled and c.environment='production'),
 ',yandex=',(select count(*) from public.yandex_booking_connections_v140 where environment='production' and enabled),
 ',payment=',(select count(*) from public.organization_payment_provider_settings where environment='production' and enabled),
 ',telegram=',(select count(*) from public.organization_notification_channels where channel='telegram' and enabled),
 ',other_channels=',(select count(*) from public.organization_notification_channels where channel<>'telegram' and enabled),
 ',jobs=',(select count(*) from cron.job j where j.active and j.jobname in ('minuta-notification-dispatcher','minuta-process-notifications','telegram-client-reminders-hourly')),
 ',successful=',(select count(*) from cron.job j where j.active and j.jobname in ('minuta-notification-dispatcher','minuta-process-notifications','telegram-client-reminders-hourly')
 and 'succeeded'=(select r.status from cron.job_run_details r where r.jobid=j.jobid order by r.start_time desc limit 1)))
from public.integration_connections_v142 where environment='production' and enabled;
rollback;
