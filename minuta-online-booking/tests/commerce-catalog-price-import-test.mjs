import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guessColumns, parseDelimited, previewImport } from '../commerce-catalog-import.js';
import { evaluateCart, itemStock } from '../commerce-catalog-data.js';

const previous = Object.freeze({
  id: 'item-a', name: 'Масло', sku: 'A1', category: 'Уход', purpose: 'both',
  group_key: 'Масла', variant_label: 'Роза', unit: 'ml', sale_unit: 'piece',
  stock_per_sale_unit: 50, sale_price_minor: 50000, icon: 'bottle',
  photo_url: 'https://example.test/a.png', description: '50 мл', metadata_version: 4,
  active: true, catalog_ready: true,
});
const preview = (csv, mapping) => previewImport(parseDelimited(csv), mapping, [previous]);

test('price-only import retains the conversion and all omitted metadata', () => {
  const result = preview('Название;Артикул;Цена\nМасло;A1;550,37');
  assert.equal(result.valid, true);
  const { item } = result.rows[0];
  const { id, active, catalog_ready, ...metadata } = previous;
  assert.deepEqual(item, { ...metadata, inventory_item_id: id, sale_price_minor: 55037 });
  const product = { ...item, id, active, catalog_ready };
  const balances = [{ warehouse_id: 'w', inventory_item_id: id, quantity: 1000 }];
  assert.equal(itemStock(product, balances, 'w'), 20);
  const state = { items: [product], balances, warehouseId: 'w', warehouses: [{ id: 'w' }] };
  const cart = evaluateCart([{ lineId: 'line-1', itemId: id, quantity: '3' }], state);
  assert.equal(cart.valid, true);
  assert.equal(cart.totalMinor, 165111);
  assert.equal(1000 - cart.rows[0].item.stock_per_sale_unit * 3, 850);
});

test('ID match retains SKU and price when columns are excluded by the operator', () => {
  const matrix = [['inventory_item_id','name','sku','price','category'],['item-a','Обновлено','B','5','']];
  const mapping = { ...guessColumns(matrix[0]), sku: -1, price: -1 };
  const result = previewImport(matrix, mapping, [previous]);
  assert.equal(result.valid, true);
  const { item } = result.rows[0];
  assert.equal(item.name, 'Обновлено');
  assert.equal(item.sku, 'A1');
  assert.equal(item.sale_price_minor, 50000);
  assert.equal(item.category, '');
});

test('explicit fields still update, mapped blank price stays unknown, stock unit stays locked', () => {
  const result = preview('name;sku;sale_unit;stock_per_sale_unit;price;purpose\nМасло;A1;pack;250;;retail');
  assert.equal(result.valid, true);
  const { item } = result.rows[0];
  assert.equal(item.sale_unit, 'pack');
  assert.equal(item.stock_per_sale_unit, 250);
  assert.equal(item.sale_price_minor, null);
  assert.equal(item.purpose, 'retail');
  assert.equal(preview('name;sku;unit\nМасло;A1;g').valid, false);
  assert.equal(preview('name;sku;stock\nМасло;A1;9').valid, false);
});

test('new item defaults and duplicate detection are unchanged', () => {
  const result = preview('name;sku;price\nМасло;NEW;12.34');
  assert.equal(result.valid, true);
  const { item } = result.rows[0];
  assert.equal(item.inventory_item_id, null);
  assert.equal(item.sale_price_minor, 1234);
  assert.equal(item.sale_unit, 'piece');
  assert.equal(item.stock_per_sale_unit, 1);
  assert.equal(item.metadata_version, 0);
  assert.equal(preview('name;sku;price\nМасло;A1;10\nЕщё;a1;15').valid, false);
});
