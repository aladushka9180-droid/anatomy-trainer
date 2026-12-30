import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

test('a failed recheck must not leave Telegram marked linked', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent:'', addEventListener(){}, setAttribute(){},
      showModal(){this.open=true;}, close(){this.open=false;}
    });
    return elements.get(id);
  }
  const document={body:{append(){}},createElement:()=>element('tgPairDialog'),
    getElementById:element, addEventListener(){}};
  const window={isSecureContext:true,addEventListener(){}};
  vm.runInNewContext(readFileSync(new URL('../telegram-account-qr.js',import.meta.url),'utf8'), {
    window,document,navigator:{onLine:true},crypto:{subtle:{},randomUUID(){}},
    performance,setInterval:()=>1,clearInterval(){},clearTimeout(){}
  });
  const hint=element('tgPairHint');
  hint.textContent='Initial';
  let reply;
  const pairing=window.EldionTelegramQR.bind({
    context:()=>({scope:'synthetic',org:'test',user:'test'}),
    rpc:()=>new Promise(resolve=>{reply=resolve;})
  });
  const complete=async value=>{reply(value);await new Promise(resolve=>setImmediate(resolve));};
  for (const result of [{data:{}},{error:{code:'PGRST202'}},{data:{state:'expired'}}]) {
    pairing.start();
    await complete({data:{state:'linked',enabled:true}});
    assert.match(hint.textContent,/Аккаунт привязан/);
    pairing.start();
    assert.doesNotMatch(hint.textContent,/Аккаунт привязан/);
    await complete(result);
    assert.doesNotMatch(hint.textContent,/Аккаунт привязан/);
    assert.equal(element('tgPairRetry').hidden,false);
  }
  pairing.reset();
  assert.equal(hint.textContent,'Initial');
});
