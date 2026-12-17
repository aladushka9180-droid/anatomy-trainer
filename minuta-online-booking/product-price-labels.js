(function () {
  'use strict';

  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
  const bounded = (value, min, max, name) => {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(name);
    return value;
  };

  // The commerce controller owns the current organization and catalogue snapshot.
  // Prices are explicit printing inputs. Stock cost is never used as retail price.
  function prepare(catalog, selections, options = {}) {
    if (!Array.isArray(catalog) || !Array.isArray(selections) || !selections.length) throw new Error('labels_selection_required');
    const width = bounded(options.widthMm ?? 58, 25, 190, 'labels_width_invalid');
    const height = bounded(options.heightMm ?? 40, 15, 277, 'labels_height_invalid');
    const gap = 3, margin = 8;
    const columns = Math.floor((210 - margin * 2 + gap) / (width + gap));
    const rows = Math.floor((297 - margin * 2 + gap) / (height + gap));
    const products = new Map();
    for (const product of catalog) {
      if (!product || typeof product.id !== 'string' || !product.id || products.has(product.id)) throw new Error('labels_catalog_invalid');
      products.set(product.id, product);
    }
    const labels = [];
    for (const selected of selections) {
      const product = products.get(selected?.id);
      if (!product || product.active === false || typeof product.name !== 'string' || !product.name.trim()) throw new Error('labels_product_unavailable');
      const copies = bounded(selected.copies ?? 1, 1, 500, 'labels_copies_invalid');
      const price = bounded(selected.priceMinor, 0, 100000000000, 'labels_price_required');
      if (labels.length + copies > 500) throw new Error('labels_limit_exceeded');
      const label = Object.freeze({ id:product.id, name:product.name.trim().slice(0, 500), sku:String(product.sku ?? '').slice(0, 100), priceMinor:price });
      for (let i = 0; i < copies; i++) labels.push(label);
    }
    return Object.freeze({ width, height, gap, margin, columns, rows, showSku:options.showSku !== false, labels:Object.freeze(labels) });
  }

  function documentHtml(catalog, selections, options = {}) {
    const model = prepare(catalog, selections, options);
    const format = window.PrimeTimePriceList?.formatPrice;
    if (typeof format !== 'function') throw new Error('labels_price_formatter_unavailable');
    const perPage = model.columns * model.rows, pages = [];
    for (let offset = 0; offset < model.labels.length; offset += perPage) {
      pages.push(`<section class="sheet">${model.labels.slice(offset, offset + perPage).map(item => {
        const price=format(item.priceMinor / 100),font=Math.min(model.height<25?12:16,Math.floor((model.width-4)*72/25.4/(price.length*.68)*10)/10);
        if(font<8)throw Error('labels_price_does_not_fit');
        return `<article class="label"><div class="name">${escape(item.name)}</div><strong class="price" style="font-size:${font}pt">${escape(price)}</strong>${model.showSku && item.sku ? `<small class="sku">${escape(item.sku)}</small>` : ''}</article>`;
      }).join('')}</section>`);
    }
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Ценники товаров</title><style>
      @page { size:A4; margin:${model.margin}mm; }
      * { box-sizing:border-box; } body { margin:0; color:#111; background:white; font-family:Arial,sans-serif; }
      .sheet { display:grid; grid-template-columns:repeat(${model.columns},${model.width}mm); grid-auto-rows:${model.height}mm; gap:${model.gap}mm; align-content:start; break-after:page; }
      .sheet:last-child { break-after:auto; }
      .label { width:${model.width}mm; height:${model.height}mm; border:.2mm solid #bbb; padding:2mm; display:flex; flex-direction:column; justify-content:space-between; overflow:hidden; break-inside:avoid; }
      .name { font-size:${model.height<25?8:10}pt; line-height:1.15; min-height:1.15em; overflow-wrap:anywhere; overflow:hidden; }
      .price { line-height:1.1; flex-shrink:0; white-space:nowrap; } .sku { font-size:${model.height<25?6:8}pt; min-height:1.15em; flex-shrink:0; overflow-wrap:anywhere; overflow:hidden; }
      @media screen { body { padding:8mm; } .sheet { margin-bottom:8mm; } }
      @media screen and (max-width:400px) { body { zoom:.35; } }
      @media screen and (min-width:401px) and (max-width:700px) { body { zoom:.65; } }
      </style></head><body>${pages.join('')}</body></html>`;
  }

  window.MinutaProductPriceLabels = Object.freeze({ prepare, documentHtml });
})();
