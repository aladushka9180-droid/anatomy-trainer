import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const card = read('new-booking-card.js');
const window = {};
vm.runInNewContext(read('client-relationship.js'), {window});
const helpers = card.slice(card.indexOf('  const visitDate ='), card.indexOf('  function render(options)'));
const summary = vm.runInNewContext(helpers + '\nvisitSummary', {window});

test('selected client uses completed visit plurals and an optional calendar date', () => {
  for (const [n, unit] of [[1,'визит'], [2,'визита'], [10,'визитов'], [11,'визитов'], [21,'визит'], [114,'визитов']]) {
    assert.equal(summary(n,'2026-12-12'), n + ' ' + unit + ' · Последний 12 дек. 2026');
    for (const date of ['', undefined, '2026-02-29', '2026-99-12', '12.02.2026']) {
      assert.equal(summary(n, date), n + ' ' + unit);
    }
  }
  for (const n of [0,null,undefined,-1,1.1,'2']) assert.equal(summary(n,'2026-12-12'), '');
  assert.equal(vm.runInNewContext(helpers + '\nvisitSummary(5,"")',{window:{}}),'Визитов: 5');
});

test('changing selection clears stale dates, preserves the avatar and restores legacy fallback', () => {
  const attrs = new Map(), nodes = new Map();
  const selected = {
    querySelector(s) {
      if (!nodes.has(s)) nodes.set(s, {
        setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)
      });
      return nodes.get(s);
    },
    toggleAttribute:(k,v)=>attrs.set(k,v)
  };
  const entry = {};
  const code = card.slice(card.indexOf('    selected.hidden = !options.selected;'), card.indexOf('    const serviceMeta ='));
  const render = vm.runInNewContext('(options=>{' + code + '})', {
    selected,visitSummary:summary,$:()=>entry,text:(node,value)=>node.textContent=value
  });
  const check = (visitCount,lastVisit,expected,selectedNow=true) => {
    render({selected:selectedNow,visitCount,lastVisit,avatar:'photo'});
    assert.equal(nodes.get('.new-booking-visit-history').textContent,expected);
    assert.equal(nodes.get('.new-booking-selected-avatar').innerHTML,'photo');
    assert.equal(attrs.get('data-visit-count'),selectedNow && visitCount !== null);
    if(selectedNow)assert.equal(attrs.has('aria-hidden'),visitCount !== null);
  };
  check(10,'2026-12-12','10 визитов · Последний 12 дек. 2026');
  check(1,'','1 визит');
  check(0,'','');
  check(null,'','');
  check(3,'','3 визита');
  check(3,'','',false);
});
