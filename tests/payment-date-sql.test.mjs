import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();await db.exec("create table invoices(id integer primary key,status text); insert into invoices values(1,'入金済'),(2,'発行済');");
const sql=await fs.readFile(new URL('../supabase_migration_payment_date_20261217.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
assert.equal((await db.query('select payment_date from invoices where id=1')).rows[0].payment_date,null);
await assert.rejects(()=>db.exec("update invoices set status='入金済' where id=2"),/入金日/);
await db.exec("update invoices set status='入金済',payment_date='2026-12-09' where id=2");
assert.ok((await db.query('select payment_date from invoices where id=2')).rows[0].payment_date);
await db.exec("update invoices set status='発行済' where id=2");assert.equal((await db.query('select payment_date from invoices where id=2')).rows[0].payment_date,null);
await assert.rejects(()=>db.exec("insert into invoices(id,status) values(3,'入金済')"),/入金日/);
await db.exec("update invoices set status='入金済' where id=1");
await db.exec(await fs.readFile(new URL('../supabase_rollback_payment_date_20261217.sql',import.meta.url),'utf8'));
await db.exec("update invoices set status='入金済' where id=2");
assert.equal((await db.query('select payment_date from invoices where id=2')).rows[0].payment_date,null);
await db.exec(sql); // forward migration restores date protection after rollback.
await db.exec("update invoices set status='発行済' where id=2");
await assert.rejects(()=>db.exec("update invoices set status='入金済' where id=2"),/入金日/);
await db.close();console.log('PASS: additive payment-date SQL reapplies, preserves legacy unknown, requires date on new reconciliation, clears stale date on every unpaid status change');
