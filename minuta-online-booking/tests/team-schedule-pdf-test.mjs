import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const pages = [];
const runtime = {
  window: {}, document: { readyState:'loading', addEventListener() {} },
  reportPdfPage(title, subtitle) {
    const canvas = { title, subtitle, text:[] };
    const ctx = {
      fillRect() {},
      measureText: text => ({ width:Array.from(text).length * 13 }),
      fillText(text, x, y) {
        const right = [265,685,1085,1340,1545].find(edge => edge > x);
        assert.ok(y <= 1080 && x >= 55 && x + this.measureText(text).width <= (y === 188 ? 1545 : right),
          JSON.stringify({text,x,y}));
        canvas.text.push({text,x,y});
      }
    };
    pages.push(canvas);
    return { canvas, ctx };
  },
  reportPdfImageBytes: () => [1],
  reportPdfBlob: images => images.length
};
vm.runInNewContext(readFileSync(new URL('../team-schedule-ui.js', import.meta.url), 'utf8'), runtime);
const { schedulePdf } = runtime.window.MinutaTeamSchedule;
const scope = { start:'2026-12-21', end:'2027-02-20', person:'p', location:'l' };
const name = 'Александра ' + 'Д'.repeat(65) + ' Петровна';
const shift = { performer_id:'p', active:true, location_id:'l', start_time:'09:15:00', end_time:'17:45:00',
  break_start:'12:00:00', break_end:'12:30:00', note:'PRIVATE' };
const absence = { performer_id:'p', active:true, starts_on:'2026-12-01', ends_on:'2026-12-23', kind:'vacation', note:'PRIVATE' };
const days = Array.from({length:62}, (_, i) => new Date(Date.parse(scope.start) + i * 86400000).toISOString().slice(0,10));
const data = {
  performers:[{ id:'p', display_name:name }, { id:'other', display_name:'HIDDEN' }],
  locations:[{ id:'l', name:'Центральный' }, { id:'else', name:'HIDDEN' }],
  shifts:days.slice(3,61).map(shift_date => ({ ...shift, shift_date })),
  absences:[absence, { ...absence, starts_on:scope.end, ends_on:'2027-03-01', kind:'sick' },
    { ...absence, active:false, kind:'unavailable' }, { ...absence, performer_id:'other' }],
  bookings:[{ client_name:'PRIVATE' }]
};
for (const override of [{active:false},{performer_id:'other'},{location_id:'else'},{performer_id:'missing'},
  {shift_date:'2026-12-20'},{shift_date:'2027-02-21'}]) {
  data.shifts.push({ ...shift, shift_date:scope.start, start_time:'HIDE', ...override });
}
const count = schedulePdf(data,scope);
assert.ok(count > 3 && count === pages.length);
const text = pages.flatMap(p => p.text.map(t => t.text));
assert.equal(text.filter(t => t === '09:15–17:45').length,58);
assert.equal(text.filter(t => t === '12:00–12:30').length,58);
assert.deepEqual(text.filter(t => /^\d\d\./.test(t)),days.filter((_,i) => i !== 1 && i !== 2).map(d => d.split('-').reverse().join('.')));
assert.ok(text.includes('по 23.12.2026') && text.includes('Отпуск') && text.includes('Больничный'));
assert.doesNotMatch(text.join(''),/HIDE|HIDDEN|PRIVATE|Недоступен|…/);
assert.equal(pages.flatMap(p => p.text.filter(t => t.x === 280 && t.text !== 'Специалист').map(t => t.text))
  .join('').replaceAll(' ',''),name.replaceAll(' ','').repeat(60));
pages.forEach((p,i) => {
  assert.ok(p.subtitle.includes('21.12.2026 — 20.02.2027') && p.subtitle.endsWith('Стр. '+(i+1)));
  assert.equal(p.title,'График команды');
  assert.ok(p.text.some(t => t.text === 'Центральный'));
});
assert.equal(schedulePdf({ ...data, shifts:[], absences:[] },scope),null);
console.log('Schedule PDF: 62 days, all rows, wrapped names, pagination, scope, clipped absences, no notes or bookings, empty range PASS');
