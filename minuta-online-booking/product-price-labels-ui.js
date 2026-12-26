(function () {
  'use strict';

  // Mounted by the commerce owner after a confirmed workspace read.
  function createController({ container, getCatalog, getScope, notify }) {
    const doc = container.ownerDocument;
    const node = (tag, content, attrs = {}) => {
      const item = doc.createElement(tag);
      if (content) item.textContent = content;
      for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, value);
      return item;
    };
    const panel = node('details', '', { class:'minuta-four-tool organization-create' });
    panel.append(node('summary','Ценники товаров'));
    const form = node('form');
    const field = (title, input) => { const label = node('label',title); label.append(input); form.append(label); return input; };
    const select = field('Товар', node('select','',{required:''}));
    const price = field('Цена, ₽', node('input','',{type:'number',min:'0',max:'1000000000',step:'0.01',required:'',inputmode:'decimal'}));
    const copies = field('Количество ценников', node('input','',{type:'number',min:'1',max:'500',step:'1',value:'1',required:''}));
    const width = field('Ширина, мм', node('input','',{type:'number',min:'25',max:'190',step:'1',value:'58',required:''}));
    const height = field('Высота, мм', node('input','',{type:'number',min:'15',max:'277',step:'1',value:'40',required:''}));
    const hint = node('p','Цена указывается для печати. Цена продажи и остатки не меняются.');
    const error = node('p','',{class:'form-error',role:'alert'}); error.hidden=true;
    const preview = node('button','Предпросмотр',{type:'submit',class:'primary'});
    const print = node('button','Печать',{type:'button',class:'secondary-button'}); print.disabled = true;
    const frames = node('div');
    form.append(hint,error,preview,print); panel.append(form,frames); container.append(panel);
    const scopeKey = () => {
      const scope = getScope();
      return scope?.organizationId && scope?.userId && Number.isInteger(scope.generation)
        ? JSON.stringify([scope.organizationId,scope.userId,scope.generation]) : null;
    };
    let activeScope = null, frame = null, frameScope = null, revision = 0, destroyed = false;
    const invalidate = () => { revision++; print.disabled = true; frameScope = null; frame?.remove(); frame = null; };
    function refresh() {
      invalidate(); error.textContent = ''; error.hidden=true; price.value = '';
      activeScope = scopeKey(); select.replaceChildren();
      if (!activeScope) { panel.hidden = true; return; }
      panel.hidden = false;
      const catalog = getCatalog();
      for (const product of Array.isArray(catalog) ? catalog : []) {
        if (!product || product.active === false) continue;
        const option = node('option', `${product.name}${product.sku ? ` · ${product.sku}` : ''}`);
        option.value = product.id; select.append(option);
      }
      preview.disabled = select.options.length === 0;
    }
    select.addEventListener('change', () => { price.value = ''; invalidate(); });
    form.addEventListener('input', invalidate);
    form.addEventListener('submit', event => {
      event.preventDefault(); invalidate(); error.textContent = ''; error.hidden=true;
      if (destroyed || !activeScope || activeScope !== scopeKey()) { refresh(); return; }
      try {
        // Decimal input is converted to minor units once, without silently rounding.
        if (!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(price.value)) throw new Error('price');
        const amount = price.value.replace(',','.').split('.');
        const priceMinor = Number(amount[0]) * 100 + Number((amount[1] || '').padEnd(2,'0'));
        const html = window.MinutaProductPriceLabels.documentHtml(getCatalog(),[{ id:select.value,priceMinor,copies:Number(copies.value) }],{widthMm:Number(width.value),heightMm:Number(height.value)});
        if (activeScope !== scopeKey()) { refresh(); return; }
        const current = revision, snapshot = activeScope;
        const next = node('iframe','',{title:'Предпросмотр ценников',sandbox:'allow-same-origin allow-modals'});
        next.style.width = '100%'; next.style.height = '420px'; next.style.border = '0';
        next.addEventListener('load', () => { if (!destroyed && frame === next && revision === current && scopeKey() === snapshot) { frameScope = snapshot; print.disabled = false; } });
        frame = next; frames.append(next); next.srcdoc = html;
      } catch (reason) { error.hidden=false;error.textContent = reason?.message==='labels_price_does_not_fit'?'Увеличьте ширину ценника, чтобы цена поместилась полностью.':'Проверьте товар, цену, количество и размеры ценника.'; }
    });
    print.addEventListener('click', () => {
      if (destroyed || print.disabled || !frame || !frameScope || frameScope !== scopeKey()) { invalidate(); return; }
      try { frame.contentWindow.print(); } catch { notify('Не удалось открыть печать. Повторите предпросмотр.'); }
    });
    refresh();
    return Object.freeze({ refresh, reset() { invalidate(); activeScope = null; price.value = ''; select.replaceChildren(); panel.hidden = true; }, destroy() { destroyed = true; invalidate(); panel.remove(); } });
  }

  window.MinutaProductPriceLabelsUI = Object.freeze({ createController });
})();
