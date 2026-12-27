import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../integration-management.js', import.meta.url), 'utf8');
for (const change of ['organization','reset','role','same scope refresh']) {
  test('Calendar retry belongs to its own request across ' + change, async () => {
    const window = {};
    runInNewContext(source, {window});
    const nodes = new Map(), reads = [], pending = [];
    const $ = id => {
      if (!nodes.has(id)) nodes.set(id, {
        disabled:false, addEventListener(type,fn){ this[type]=fn; }
      });
      return nodes.get(id);
    };
    const db = {rpc(name,args){
      assert.equal(name,'get_minuta_provider_connector_read_model_v144');
      reads.push(args.p_organization);
      const failure = {error:{code:'57014'}};
      if (reads.length % 2) return Promise.resolve(failure);
      return new Promise(resolve=>pending.push(()=>resolve(failure)));
    }};
    const controller = window.MinutaIntegrations.createController({db,$});
    controller.bind();
    const retry = $('#reloadProviderIntegrations');
    const click = () => { if (!retry.disabled) return retry.click(); };
    const next = change==='organization' ? 'B' : 'A';
    await controller.setOrganization({id:'A',current_role:'owner'});
    const first=click();click();click();
    assert.deepEqual(reads,['A','A']);
    if (change==='reset') controller.reset();
    await controller.setOrganization({id:next,current_role:change==='role'?'admin':'owner'});
    assert.equal(retry.disabled,false);
    assert.equal(retry.textContent,'Повторить');
    const second=click();click();click();
    assert.deepEqual(reads,['A','A',next,next]);
    pending[0]();await first;
    assert.equal(retry.disabled,true);
    assert.equal(retry.textContent,'Загружаем…');
    click();assert.equal(reads.length,4);
    pending[1]();await second;
    assert.equal(retry.disabled,false);
    assert.equal(retry.textContent,'Повторить');
  });
}
