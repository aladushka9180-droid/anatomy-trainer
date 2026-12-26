import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite');
const pg=new PGlite('memory://');
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r','');
const piece=(v,a,b)=>read('supabase-migration-v'+v+'.sql').split('\n').slice(a-1,b).join('\n');
const id=n=>"'00000000-0000-0000-0000-"+String(n).padStart(12,'0')+"'";
const [org,owner,loc,wh,svc,a,b,book,staff,second]=Array.from({length:10},(_,i)=>id(i+1));
const apply=read('scripts/visit-materials-candidate.sql'),undo=read('scripts/visit-materials-rollback.sql');
const run=s=>pg.exec(s);
const val=async s=>Object.values((await pg.query('select '+s)).rows[0])[0];
const state=()=>val('visit_material_state('+book+')');
const balances=()=>val("jsonb_agg(quantity order by inventory_item_id) from inventory_stock_balances");
const layers=()=>val("jsonb_agg(remaining_quantity order by id) from inventory_cost_layers");
const complete=()=>run(`insert into booking_outcomes values(${book},'completed') on conflict(booking_id) do update set visit_status='completed'`);
const edit=(x,y,v='0',req=id(22))=>val(`correct_visit_materials(${book},${req},'${v}',jsonb_build_object(${a},${x},${b},${y}),'Уточнение расхода')`);
const receipt=(item,q,cost)=>run(`
  insert into inventory_stock_balances(organization_id,warehouse_id,inventory_item_id,quantity) values(${org},${wh},${item},${q})
    on conflict(organization_id,warehouse_id,inventory_item_id) do update set quantity=inventory_stock_balances.quantity+excluded.quantity;
  insert into inventory_movements(organization_id,warehouse_id,inventory_item_id,movement_type,quantity_delta,quantity_after,request_id,purchase_total_cost_kopecks)
    values(${org},${wh},${item},'receipt',${q},(select quantity from inventory_stock_balances where inventory_item_id=${item}),gen_random_uuid(),${cost});
`);
try{
  await run(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create schema extensions;
    create function extensions.digest(bytea,text) returns bytea language sql as $$select sha256($1)$$;
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
    set test.actor=${owner};
    create table auth.users(id uuid primary key);
    create table organizations(id uuid primary key,status text);
    create table organization_memberships(organization_id uuid,user_id uuid,role text,active boolean,is_bookable boolean);
    create table locations(id uuid,organization_id uuid,unique(id,organization_id));
    create table services(id uuid primary key,performer_id uuid,active boolean,name text,price_rub int);
    create table bookings(id uuid primary key,organization_id uuid,location_id uuid,service_id uuid,performer_id uuid,status text,
      booking_policy_snapshot jsonb,client_phone text,client_name text,duration_minutes int,total_price_rub int,original_price_rub int,provider_note text);
    create table booking_outcomes(booking_id uuid primary key,visit_status text);
    create table booking_session_items(booking_id uuid,id uuid,position int,item_kind text,service_id uuid,title text,duration_minutes int,price_rub int,extends_duration boolean);
    ${piece(82,19,145)}
    ${piece(82,186,215)}
    ${piece(130,35,47)}
    ${piece(130,71,75)}
    ${piece(130,119,182)}
    ${piece(130,236,332)}
    ${piece(130,382,432)}
    ${piece(164,18,98)}
    ${piece(164,234,284)}
    ${piece(82,377,386)}
    insert into auth.users values(${owner}),(${staff});
    insert into organizations values(${org},'active');
    insert into organization_memberships values(${org},${owner},'owner',true,true),(${org},${staff},'specialist',true,true);
    insert into locations values(${loc},${org});
    insert into services values(${svc},${owner},true,'Test',500);
    insert into bookings(id,organization_id,location_id,service_id,performer_id,status,booking_policy_snapshot,client_phone,duration_minutes)
      values(${book},${org},${loc},${svc},${owner},'confirmed','{}','1234567',30);
    insert into organization_inventory_settings(organization_id,enabled) values(${org},true);
    insert into organization_inventory_transfer_settings(organization_id,initialized_at) values(${org},now());
    insert into inventory_items(id,organization_id,name,unit) values(${a},${org},'Alpha','ml'),(${b},${org},'Beta','g');
    insert into inventory_warehouses(id,organization_id,location_id,name) values(${wh},${org},${loc},'Test');
    insert into inventory_service_usage(organization_id,service_id,inventory_item_id,quantity) values(${org},${svc},${a},4),(${org},${svc},${b},2);
  `);
  const defs=()=>val("jsonb_agg(jsonb_build_array(oid,prosrc,proacl) order by oid) from pg_proc where pronamespace='public'::regnamespace");
  const baseline=await defs();
  await run('alter table inventory_movements disable trigger inventory_movement_cost_v130');
  await assert.rejects(run(apply),/visit_material_schema_mismatch/);
  await run('rollback;alter table inventory_movements enable trigger inventory_movement_cost_v130');
  await run(apply);await run(undo);assert.deepEqual(await defs(),baseline);
  if(process.argv.includes('--history')){
    await run('delete from organization_inventory_transfer_settings');
    await receipt(a,8,800);await receipt(b,5,500);await complete();
    await run(apply);
    assert.equal(await val('count(*)::int from visit_material_before_fifo'),2);
    await run(undo);
    await run('select public.enable_minuta_inventory_transfers_v130('+org+')');
    await assert.rejects(run(apply),/visit_material_history_unverified/);
    await run('rollback');
    assert.deepEqual(await defs(),baseline);
    assert.deepEqual(await balances(),[4,3]);
    assert.equal(await val("to_regclass('public.visit_material_before_fifo') is null"),true);
    console.log('PASS certified uninitialized backfill; unproven initialized history rejected before installation');
  }else if(process.argv.includes('--damaged')){
    await receipt(a,8,800);await receipt(b,5,500);await complete();
    await run(apply);await run(undo);
    await run('delete from inventory_cost_allocations where id=(select max(id) from inventory_cost_allocations)');
    await assert.rejects(run(apply),/visit_material_history_unverified/);
    await run('rollback');
    assert.deepEqual(await defs(),baseline);
    assert.deepEqual(await balances(),[4,3]);
    console.log('PASS costed history and rollback; corrupted costed history blocked at installation');
  }else{
  await run(apply);
  if(process.argv.includes('--zero-stock')){
    const {testZeroStock}=await import('./visit-stock-shortage-test.mjs');
    await testZeroStock({run,val,read,org,wh,a,b,book,owner});
  }else if(process.argv.includes('--recover-stock')){
    const {testRecovery}=await import('./visit-stock-recovery-test.mjs');
    await testRecovery({run,val,read,org,loc,owner,svc,book});
  }else if(process.argv.includes('--defer-stock')){
    await run("alter table booking_outcomes add column completion_source text default 'manual'");
    const install=read('scripts/visit-stock-defer.sql'),restore=read('scripts/visit-stock-rollback.sql');
    await run(install);await run(restore);await run(install);
    const pending=()=>val("booking_policy_snapshot->>'stock_pending' from bookings");
    const retry=()=>val('retry_visit_stock('+book+')');
    await receipt(a,8,800);await receipt(b,1,50);
    await complete();await complete();
    assert.equal(await pending(),'consume');
    assert.equal(await val("count(*)::int from booking_outcomes where visit_status='completed'"),1);
    assert.deepEqual(await balances(),[8,1]);assert.deepEqual(await layers(),[8,1]);
    assert.equal(await retry(),false);
    assert.equal(await val("count(*)::int from inventory_audit_log where action='visit_stock_pending'"),1);
    await assert.rejects(run(restore),/visit_stock_resolve_pending/);
    await run("update booking_outcomes set completion_source='auto',visit_status='no_show'");
    assert.equal(await val('visit_status from booking_outcomes'),'completed');
    await run(`set test.actor=${staff};set role authenticated`);
    await assert.rejects(retry(),/inventory_management_denied/);
    await run(`reset role;set test.actor=${owner}`);
    await run("update inventory_service_usage set quantity=quantity+1");
    await assert.rejects(retry(),/visit_stock_plan_changed/);
    await run("update inventory_service_usage set quantity=quantity-1");
    await run("update bookings set status='cancelled'");
    assert.equal(await pending(),null);
    await run("update bookings set status='confirmed'");
    assert.equal(await pending(),'consume');
    await receipt(b,4,200);
    assert.equal(await retry(),true);assert.equal(await retry(),false);
    await complete();
    assert.deepEqual(await balances(),[4,3]);assert.equal(await pending(),null);
    assert.equal(await val("count(*)::int from inventory_movements where movement_type='service_use'"),2);
    await run(restore);
    console.log('PASS deferred stock, atomic FIFO, cancellation, no duplicate, role, drift, replay and rollback');
  }else if(process.argv.includes('--legacy')){
    await run('begin; delete from organization_inventory_transfer_settings');
    await receipt(a,8,800);await receipt(b,5,500);
    await complete();
    assert.deepEqual(await balances(),[4,3]);
    assert.deepEqual(await layers(),null);
    // Pre-initialization correction decreases the outstanding legacy portion.
    await edit(3,2,'0',id(51));
    assert.equal(await val('count(*)::int from visit_material_before_fifo'),3);
    await run('select public.enable_minuta_inventory_transfers_v130('+org+')');
    await run('commit');
    assert.equal(await val("bool_and(m.created_at=f.initialized_at) from inventory_movements m join organization_inventory_transfer_settings f using(organization_id) where m.movement_type='service_use'"),true);
    const layerTotals=()=>val("jsonb_agg(q order by inventory_item_id) from (select inventory_item_id,sum(remaining_quantity) q from inventory_cost_layers group by inventory_item_id) t");
    assert.deepEqual(await layerTotals(),[5,3]);
    const cancel=()=>run("update booking_outcomes set visit_status='scheduled'");
    const unknown=()=>val("count(*)::int from inventory_cost_layers where source_movement_id is not null and unit_cost_kopecks is null");
    await run('begin');
    await run("update organization_inventory_transfer_settings set initialized_at=initialized_at-interval '2 hours'");
    await cancel();
    assert.deepEqual(await balances(),[8,5]);
    await run('rollback;begin;truncate visit_material_before_fifo');
    await assert.rejects(cancel(),/visit_allocation_missing/);
    await run('rollback');
    await run('begin');
    await cancel();await cancel();
    assert.deepEqual(await balances(),[8,5]);
    assert.deepEqual(await layerTotals(),[8,5]);
    assert.equal(await unknown(),2);
    assert.equal(await val('count(*)::int from visit_material_returns'),0);
    assert.equal(await val('count(*)::int from inventory_movement_cost_snapshots where not cost_complete and total_cost_kopecks is null'),2);
    await complete();await complete();
    assert.deepEqual(await balances(),[5,3]);
    await cancel();
    assert.deepEqual(await layerTotals(),[8,5]);
    assert.equal(await unknown(),2);
    await run('rollback');

    // Exhaust the opening layer and issue two additional units at a known cost.
    await receipt(a,4,800);
    await edit(10,2,(await state()).version,id(52));
    assert.deepEqual(await balances(),[2,3]);
    await run('begin');
    await run("delete from inventory_cost_allocations where id=(select max(id) from inventory_cost_allocations)");
    await assert.rejects(cancel(),/visit_allocation_missing/);
    await run('rollback');
    assert.deepEqual(await balances(),[2,3]);
    await edit(9,2,(await state()).version,id(53));
    assert.equal(await val('total_cost_kopecks::int from inventory_movement_cost_snapshots order by movement_id desc limit 1'),200);
    assert.equal(await unknown(),0);
    await edit(2,2,(await state()).version,id(54));
    assert.equal(await val('original_quantity::int from inventory_cost_layers where source_movement_id is not null and unit_cost_kopecks is null'),1);
    assert.equal(await val('sum(quantity)::int from visit_material_returns'),7);
    assert.equal(await val('not cost_complete and total_cost_kopecks is null from inventory_movement_cost_snapshots order by movement_id desc limit 1'),true);
    await cancel();await cancel();
    assert.deepEqual(await balances(),[12,5]);
    assert.deepEqual(await layerTotals(),[12,5]);
    assert.equal(await unknown(),3);
    await complete();
    assert.deepEqual(await balances(),[10,3]);
    await cancel();
    assert.deepEqual(await layerTotals(),[12,5]);
    assert.equal(await unknown(),3);
    assert.equal(await val("count(*)::int from inventory_movements where movement_type='receipt'"),3);
    console.log('PASS real v130 initialization, legacy returns, replay, re-completion, mixed layers, corruption rejected');
  }else{
  await receipt(a,3,300);await receipt(a,5,1000);await receipt(b,1,50);
  await assert.rejects(complete(),/insufficient_inventory_stock/);
  assert.deepEqual(await balances(),[8,1]);assert.deepEqual(await layers(),[3,5,1]);
  assert.equal(await val('count(*)::int from booking_outcomes'),0);
  await receipt(b,4,200);
  assert.deepEqual((await state()).items.map(x=>x.norm),[4,2]);
  await complete();await complete();
  assert.deepEqual(await balances(),[4,3]);assert.deepEqual(await layers(),[0,4,0,3]);
  await run(`set test.actor=${staff};set role authenticated`);
  await assert.rejects(state(),/inventory_management_denied/);
  await assert.rejects(edit(2,3),/inventory_management_denied/);
  await assert.rejects(run("select * from visit_material_events"),/permission denied/);
  await run(`reset role;set test.actor=${owner};set role authenticated`);
  await assert.rejects(edit(2,9),/insufficient_inventory_stock/);
  assert.deepEqual((await state()).items.map(x=>x.actual),[4,2]);
  const changed=await edit(2,3);
  assert.deepEqual((await edit(2,3)).items,changed.items);
  await assert.rejects(edit(3,3),/visit_request_conflict/);
  await assert.rejects(edit(3,3,'0',id(23)),/visit_materials_changed/);
  await run('reset role');
  assert.deepEqual(await balances(),[6,2]);assert.deepEqual(await layers(),[1,5,0,2]);
  assert.equal(await val("total_cost_kopecks::int from inventory_movement_cost_snapshots s join inventory_movements m on s.movement_id=m.id where m.visit_origin is not null and quantity_delta>0"),300);
  const preview=()=>val(`minuta_provider_repeat_visit_payload_v164(${book},${owner})->'materials'`);
  const materials=await preview();
  assert.deepEqual(materials.map(r=>r.quantity),[2,3]);
  await run(`insert into bookings select ${second},organization_id,location_id,service_id,performer_id,status,
    jsonb_build_object('repeat_materials',minuta_provider_repeat_visit_payload_v164(id,performer_id)->'materials'),client_phone,client_name,duration_minutes,total_price_rub,original_price_rub,provider_note from bookings where id=${book};
    update inventory_service_usage set quantity=99;
    update bookings set duration_minutes=60 where id=${book};`);
  assert.deepEqual(await balances(),[6,2]);
  await run("update booking_outcomes set visit_status='scheduled'");
  assert.deepEqual(await balances(),[8,5]);assert.deepEqual(await layers(),[3,5,1,4]);
  await complete();assert.deepEqual(await balances(),[6,2]);
  await run(`update bookings set status='cancelled' where id=${book}`);
  assert.deepEqual(await balances(),[8,5]);
  await run(`update bookings set status='confirmed' where id=${book}`);
  assert.deepEqual(await balances(),[6,2]);
  await run(`delete from booking_outcomes where booking_id=${book}`);
  assert.deepEqual(await balances(),[8,5]);
  await run(`insert into booking_outcomes values(${second},'completed')`);
  assert.deepEqual(await balances(),[6,2]);
  assert.equal(await val("count(*)::int from inventory_cost_layers"),4);
  await run("update booking_outcomes set visit_status='scheduled'");
  await complete();
  const version=(await state()).version;
  await edit(0,0,version,id(24));
  assert.deepEqual(await balances(),[8,5]);
  assert.deepEqual(await preview(),[]);
  await run("update booking_outcomes set visit_status='scheduled'");
  await complete();
  assert.deepEqual(await balances(),[8,5]);
  await assert.rejects(run("update bookings set service_id=gen_random_uuid() where id="+book),/visit_reconcile_before_move/);
  await run('begin');
  await edit(1,1,(await state()).version,id(25));
  await run("delete from inventory_movement_cost_snapshots where movement_id=(select max(id) from inventory_movements)");
  await assert.rejects(run("update booking_outcomes set visit_status='scheduled'"),/visit_allocation_missing/);
  await run('rollback');
  assert.deepEqual(await balances(),[8,5]);
  await run('begin');
  // 3 * .100000 + 1.001 * .199800 = .4999998, rounded by v130 to .500000.
  await run("update inventory_cost_layers set unit_cost_kopecks=case when original_quantity=3 then 0.100000 else 0.199800 end where inventory_item_id="+a);
  await edit(4.001,0,(await state()).version,id(29));
  assert.equal(await val("total_cost_kopecks::int from inventory_movement_cost_snapshots order by movement_id desc limit 1"),1);
  await edit(3.501,0,(await state()).version,id(30));
  await edit(0,0,(await state()).version,id(31));
  assert.equal(await val("sum(total_cost_kopecks)::int from (select total_cost_kopecks from inventory_movement_cost_snapshots order by movement_id desc limit 2) x"),1);
  await run('rollback');
  await run('begin; update inventory_cost_layers set unit_cost_kopecks=0.5 where inventory_item_id='+a);
  await edit(2,0,(await state()).version,id(26));
  await edit(1,0,(await state()).version,id(27));
  await edit(0,0,(await state()).version,id(28));
  assert.equal(await val("sum(total_cost_kopecks)::int from (select total_cost_kopecks from inventory_movement_cost_snapshots order by movement_id desc limit 2) x"),1);
  await run('rollback');
  await assert.rejects(run(undo),/visit_material_history_exists/);await run('rollback');
  console.log('PASS v82/130/164, two items, shortage, replay, manager gate, FIFO cost/quantities, restore, repeat, rollback');
  }
  }
}catch(e){console.error(e.message,e.position,e.where?.slice(0,320),e.stack?.split('\n').find(x=>x.includes('test.mjs')));process.exitCode=1}
finally{await pg.close()}
