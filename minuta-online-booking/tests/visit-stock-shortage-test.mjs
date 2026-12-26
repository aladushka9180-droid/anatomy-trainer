import assert from 'node:assert/strict';

// Runs exclusively inside the fresh in-memory fixture owned by visit-materials-sql-test.
export async function testZeroStock({run,val,read,org,wh,a,b,book,owner}) {
  const install=read('scripts/visit-stock-defer.sql');
  for (const [balanceExists,source] of [[true,'auto'],[false,'manual']]) {
    await run('begin');
    await run("alter table booking_outcomes add column completion_source text default 'manual'");
    await run(`delete from inventory_service_usage where inventory_item_id=${a};
      update inventory_service_usage set quantity=0.015 where inventory_item_id=${b}`);
    if(balanceExists) await run(`insert into inventory_stock_balances(
      organization_id,warehouse_id,inventory_item_id,quantity) values(${org},${wh},${b},0)`);
    const balance=expected=>val(`coalesce((select quantity from inventory_stock_balances where
      warehouse_id=${wh} and inventory_item_id=${b}),0)=${expected}::numeric`);
    const complete=()=>run(`insert into booking_outcomes(booking_id,visit_status,completion_source)
      values(${book},'completed','${source}')
      on conflict(booking_id) do update set visit_status='completed'`);
    await run('savepoint original');
    await assert.rejects(complete(),error=>error.code==='55000'
      && error.message==='insufficient_inventory_stock_for_completed_visit');
    await run('rollback to savepoint original');
    assert.equal(await val('count(*)::int from booking_outcomes'),0);
    assert.equal(await val('status from bookings'),'confirmed');

    await run(install);
    await complete();
    await complete();
    assert.equal(await val('count(*)::int from booking_outcomes'),1);
    assert.equal(await val('visit_status from booking_outcomes'),'completed');
    assert.equal(await val('completion_source from booking_outcomes'),source);
    assert.equal(await val('status from bookings'),'confirmed');
    assert.equal(await val("booking_policy_snapshot->>'stock_pending' from bookings"),'consume');
    assert.equal(await val("booking_policy_snapshot->'stock_skipped' from bookings"),true);
    assert.equal(await balance('0'),true);
    assert.equal(await val('count(*)::int from inventory_stock_balances'),balanceExists?1:0);
    assert.equal(await val('count(*)::int from inventory_movements'),0);
    assert.equal(await val('count(*)::int from inventory_cost_layers'),0);
    assert.equal(await val("count(*)::int from inventory_audit_log where action='visit_stock_pending'"),1);
    assert.equal(await val(`count(*)::int from inventory_audit_log where subject_id=${book}
      and actor_id=${owner} and details->'plan'->'materials'=
        jsonb_build_array(jsonb_build_object('item',${b},'quantity',0.015))`),1);
    assert.equal(await val('retry_visit_stock('+book+')'),false);
    assert.equal(await val("count(*)::int from inventory_audit_log where action='visit_stock_pending'"),1);

    // Only this synthetic fixture receives stock. The visit's outcome already exists.
    await run(`insert into inventory_stock_balances(organization_id,warehouse_id,inventory_item_id,quantity)
      values(${org},${wh},${b},0.030) on conflict(organization_id,warehouse_id,inventory_item_id)
      do update set quantity=excluded.quantity;
      insert into inventory_movements(organization_id,warehouse_id,inventory_item_id,movement_type,
        quantity_delta,quantity_after,request_id,purchase_total_cost_kopecks)
      values(${org},${wh},${b},'receipt',0.030,0.030,gen_random_uuid(),30)`);
    assert.equal(await val('retry_visit_stock('+book+')'),true);
    assert.equal(await val('retry_visit_stock('+book+')'),false);
    await complete();
    assert.equal(await balance('0.015'),true);
    assert.equal(await val("booking_policy_snapshot->>'stock_pending' from bookings"),null);
    assert.equal(await val("count(*)::int from inventory_movements where movement_type='service_use'"),1);
    assert.equal(await val('count(*)::int from booking_outcomes'),1);
    await run('rollback');
  }
  console.log('PASS zero/missing stock, 0.015 norm, original failure, auto/manual completion, deferred warning, exact retry without duplicates');
}
