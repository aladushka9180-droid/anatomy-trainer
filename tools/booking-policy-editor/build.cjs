// Reproduce the shipped editor from its readable source; no downloads.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--write'), 'Usage: node tools/booking-policy-editor/build.cjs [--write]');
const modulePath = name => process.env.RULES_DEPS ? path.resolve(process.env.RULES_DEPS, name) : name;
assert.equal(require(modulePath('terser/package.json')).version, '5.51.2', 'Use Terser 5.51.2');
const terser = require(modulePath('terser'));
const target = path.resolve(__dirname, '../../minuta-online-booking/booking-policy-management.js');
const source = fs.readFileSync(path.join(__dirname, 'editor.source.js'), 'utf8').replaceAll('\r\n', '\n');
async function main() {
  const result = await terser.minify(source, {ecma: 2022, compress: false, mangle: {properties: false}, format: {comments: false, max_line_len: 220}});
  assert.equal(typeof result.code, 'string');
  const output = result.code + '\n';
  if (args[0] === '--write') fs.writeFileSync(target, output);
  else assert.equal(fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n'), output, 'Shipped editor differs from the readable source');
  console.log(`Booking policy editor ${args.length ? 'written' : 'verified'}: ${Buffer.byteLength(output)} bytes`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
