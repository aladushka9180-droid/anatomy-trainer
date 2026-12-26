// Run against an in-memory PostgreSQL instance only. No production connection or inputs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';

const pkg = process.env.MINUTA_PGLITE_PACKAGE;
assert.ok(pkg, 'Set MINUTA_PGLITE_PACKAGE to the isolated @electric-sql/pglite directory');
const { PGlite } = createRequire(import.meta.url)(join(pkg, 'dist/index.cjs'));

test('schema evidence includes OLD/NEW conditions and never exports trigger arguments', async () => {
  const source = readFileSync(new URL('../workflows/minuta-v123-schema-audit.yml', import.meta.url), 'utf8');
  const guards = source.match(/guards\.sql" <<'SQL'\r?\n([\s\S]*?)\r?\n\s+SQL\s*\r?\n/);
  assert.ok(guards, 'the actual guards.sql query must be tested');
  const db = new PGlite();
  try {
    await db.exec(`
      create table bookings(id integer primary key, active boolean);
      create table services(id integer);
      create table provider_schedule(id integer);
      create table provider_days_off(id integer);
      create function fixture() returns trigger language plpgsql as $$begin return new; end$$;
      create trigger on_update before update on bookings for each row
        when (old.id is distinct from new.id and new.active)
        execute function fixture('private-argument', 'nested ) EXECUTE FUNCTION decoy()');
      create trigger on_insert after insert on bookings for each row
        when (new.active) execute function fixture('private-argument');
      create trigger unconditional after delete on bookings for each row
        execute function fixture('private-argument WHEN (decoy) EXECUTE FUNCTION other()');
    `);
    const [constraints, triggers, indexes] = await db.exec(guards[1]);
    assert.ok(constraints.rows.length && indexes.rows.length);
    const values = triggers.rows.map(row => Object.values(row)[0]);
    assert.equal(values.length, 3);
    const byName = name => values.find(line => line.startsWith('-- trigger bookings.' + name + '\n'));
    assert.match(byName('on_update'), /when=.*old\.id IS DISTINCT FROM new\.id.*new\.active/i);
    assert.match(byName('on_insert'), /when=.*new\.active/i);
    assert.match(byName('unconditional'), /when=$/);
    assert.doesNotMatch(values.join('\n'), /private-argument|decoy|EXECUTE FUNCTION/);
  } finally {
    await db.close();
  }
});
