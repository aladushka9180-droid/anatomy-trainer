import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const read = path => readFileSync(new URL('../help/' + path, import.meta.url), 'utf8');
const context = { window:{} };
vm.runInNewContext(read('help-data.js'), context);
vm.runInNewContext(read('help-visuals.js'), context);
const source = read('help.js');
const api = vm.runInNewContext(source.slice(source.indexOf('function normalize'), source.indexOf('function quickStartArticles'))
  + ';({ normalize, searchScore })', context);
const articles = context.window.MINUTA_HELP_ARTICLES;
for (const [audience, goal] of [['client','client-no-slots'], ['specialist','booking-visibility-diagnostics']]) {
  const list = articles.filter(a => a.audience === audience);
  for (const query of ['нет окошек', '  НЕТ  ОКОШЕК ', 'нет свободных окошек', 'нет свободных окон']) {
    const ranked = list.map(a => [a.slug, api.searchScore(a, api.normalize(query))])
      .filter(pair => pair[1] > 0).sort((a,b) => b[1] - a[1]);
    assert.equal(ranked[0]?.[0], goal, audience + ' / ' + query);
  }
}
const captures = JSON.parse(read('tools/native-article-visuals.json'))['add-service'][0];
const illustration = articles.find(a => a.slug === 'add-service').visuals[0];
for (const width of [390,760,1440]) {
  const variant = illustration.variants.find(v => v.minWidth <= width);
  assert.equal(variant.src, 'images/native-local/service-studio-' + width + '.webp');
  const data = readFileSync(new URL('../help/' + variant.src, import.meta.url));
  const proof = captures.variants.find(v => v.src === variant.src);
  assert.equal(createHash('sha256').update(data).digest('hex'), proof.sha256);
  assert.equal(variant.width, proof.width);
  assert.equal(variant.height, proof.height);
}
console.log('Help search and service captures PASS');
