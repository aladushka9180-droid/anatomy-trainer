import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../help/'+name,import.meta.url),'utf8');
const ctx = {window:{}};
vm.runInNewContext(read('help-data.js'),ctx);
const source = read('help.js');
const score = vm.runInNewContext(source.slice(source.indexOf('function normalize'),source.indexOf('function quickStartArticles'))+';searchScore',ctx);
const articles = ctx.window.MINUTA_HELP_ARTICLES;
const cases = {
  specialist:{
    'как начать':'first-booking','закрыть завтра':'schedule-date-exceptions','ушла в отпуск':'add-staff-absence',
    'клиент передумал':'confirm-or-delete-booking','отменить одну запись':'confirm-or-delete-booking',
    'где взять ссылку':'booking-widget','как удалить запись':'confirm-or-delete-booking','как добавить услугу':'add-service',
    'клиент не пришел':'record-visit-result-and-payment','нет свободных окон':'booking-visibility-diagnostics',
    'мои записи':'personal-calendar','чат с клиентом':'messages-inbox','обращения':'feedback-status','поддержка':'contact-support',
    'как написать клиенту':'message-booking','внешние календари':'external-calendars',
    'нет свободного времени':'booking-visibility-diagnostics','не видно услугу':'booking-visibility-diagnostics',
    'первый клиент':'first-booking','журнал обмена':'test-exchange','как сделать выходной':'schedule-date-exceptions'
  },
  client:{
    'потерял ссылку':'find-booking','забыл время записи':'find-booking','когда я записана':'find-booking',
    'деньги списались':'client-prepayment','оплата не прошла':'client-prepayment','не пришло напоминание':'client-reminder',
    'как перенести визит':'reschedule','нет интернета':'client-offline-request','как написать мастеру':'contact-specialist',
    'записаться на массаж':'book-online',
    'где моя запись':'find-booking','не могу войти':'client-login-help','нет мест':'client-no-slots',
    'не пришло уведомление':'client-reminder','хочу отменить запись':'reschedule','как записаться':'book-online',
    'расписание':'book-online','свободные окна':'book-online','как получить напоминание':'connect-telegram',
    'что делать если нет времени':'join-booking-waitlist','посмотреть свободное время':'client-free-time'
  }
};
for (const [audience, queries] of Object.entries(cases)) {
  const guides = articles.filter(article=>article.audience===audience);
  for (const guide of guides) {
    queries[guide.title.toLowerCase().replaceAll('ё','е')] = guide.slug;
    assert.ok(guide.steps.length && guide.outcome && guide.troubleshooting.length);
    for (const slug of guide.related) assert.ok(guides.some(item=>item.slug===slug),guide.slug+' → '+slug);
  }
  for (const [query, expected] of Object.entries(queries)) {
    const matches = guides.map(item=>[item.slug,score(item,query)]).filter(item=>item[1]>0).sort((a,b)=>b[1]-a[1]);
    assert.equal(matches[0]?.[0],expected,query);
  }
}
console.log('Search and guide links passed for both audiences');
