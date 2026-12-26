// Only the self-created native runner writes this config; no default connection exists.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
export async function connectNative(){
 const name=process.env.GROUP_NATIVE_CONFIG;assert.ok(name,'Explicit isolated native config required');
 const c=JSON.parse(fs.readFileSync(name,'utf8'));
 assert.equal(c.host,'127.0.0.1');assert.equal(c.database,'qa_groups_synthetic');
 const {Client}=require(process.env.GROUP_PG_MODULE);
 const db=new Client({host:c.host,port:c.port,user:'postgres',password:c.password,database:c.database,ssl:false,application_name:'group-synthetic',connectionTimeoutMillis:5000,statement_timeout:12000});
 await db.connect();
 const v=(await db.query("select current_database() db,current_setting('data_directory') folder,host(inet_server_addr()) addr")).rows[0];
 assert.equal(v.db,c.database);assert.equal(v.addr,c.host);assert.equal(fs.realpathSync(v.folder).toLowerCase(),fs.realpathSync(c.folder).toLowerCase());
 return {exec:sql=>db.query(sql),query:sql=>db.query(sql),close:()=>db.end(),connect:connectNative};
}
