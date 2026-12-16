// Local-only synthetic PostgreSQL fixture. Requires @electric-sql/pglite@0.6.3.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const ids = Array.from({ length: 8 }, (_, i) => '00000000-0000-0000-0000-' + String(i + 1).padStart(12, '0'));
const [owner, editor, viewer, outsider, team, nextTeam, receipt, personal] = ids;
const migration = new URL('../migrations/20261216000000_team_receipt_edit_history.sql', import.meta.url);
await db.exec(`
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE TYPE public.team_member_role AS ENUM ('owner','admin','member','viewer');
  CREATE TABLE public.team_members(team_id uuid, user_id uuid, role public.team_member_role, removal_scheduled_at timestamptz);
  ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
  GRANT SELECT ON public.team_members TO authenticated;
  CREATE FUNCTION public.is_team_member(_team_id uuid, _user_id uuid, _min_role public.team_member_role)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS
    $$ SELECT EXISTS(SELECT 1 FROM public.team_members WHERE team_id=_team_id AND user_id=_user_id AND role<=_min_role) $$;
  CREATE POLICY read_team_members ON public.team_members FOR SELECT TO authenticated
    USING (public.is_team_member(team_id, auth.uid(), 'viewer'));
  CREATE TABLE public.receipts(
    id uuid PRIMARY KEY, team_id uuid, user_id uuid NOT NULL, merchant text, date date,
    total numeric(10,2), tax numeric(10,2), currency text, payment_method text,
    predicted_category text, custom_category_id uuid, status text, updated_at timestamptz
  );
  ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, UPDATE ON public.receipts TO authenticated, service_role;
  CREATE POLICY read_receipts ON public.receipts FOR SELECT TO authenticated
    USING (auth.uid()=user_id OR public.is_team_member(team_id, auth.uid(), 'viewer'));
  CREATE POLICY edit_receipts ON public.receipts FOR UPDATE TO authenticated
    USING (auth.uid()=user_id OR public.is_team_member(team_id, auth.uid(), 'member'));
  INSERT INTO public.team_members(team_id,user_id,role) VALUES
    ('${team}', '${owner}', 'owner'), ('${team}', '${editor}', 'member'),
    ('${team}', '${viewer}', 'viewer'), ('${nextTeam}', '${editor}', 'member');
  INSERT INTO public.receipts(id,team_id,user_id,merchant,total,currency,status)
    VALUES ('${receipt}', '${team}', '${owner}', 'Fixture old', 12, 'MYR', 'unreviewed'),
           ('${personal}', NULL, '${editor}', 'Personal fixture', 2, 'MYR', 'reviewed');
`);
await db.exec(await readFile(migration, 'utf8'));
const as = async (id, role = 'authenticated') => {
  await db.exec(`RESET ROLE; SET ROLE ${role};`);
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
};
const count = async () => (await db.query('SELECT count(*)::integer AS n FROM public.receipt_edit_history')).rows[0].n;
const before = (await db.query('SELECT clock_timestamp() AS ts')).rows[0].ts;
await as(editor);
const edited = await db.query("UPDATE public.receipts SET merchant='Fixture new',tax=2,updated_at=now() WHERE id=$1", [receipt]);
assert.equal(edited.affectedRows, 1);
const after = (await db.query('SELECT clock_timestamp() AS ts')).rows[0].ts;
let rows = (await db.query('SELECT * FROM public.receipt_edit_history')).rows;
assert.equal(rows.length, 1);
assert.equal(rows[0].actor_id, editor);
assert.equal(rows[0].team_id, team);
assert.equal(rows[0].receipt_id, receipt);
assert.ok(rows[0].recorded_at >= before && rows[0].recorded_at <= after);
assert.deepEqual(rows[0].changes, { merchant: { before: 'Fixture old', after: 'Fixture new' }, tax: { before: null, after: 2 } });
console.log('PASS authenticated actor, database timestamp, exact before/after values');
await db.query('UPDATE public.receipts SET updated_at=clock_timestamp(),merchant=merchant WHERE id=$1', [receipt]);
await db.query("UPDATE public.receipts SET merchant='Personal updated' WHERE id=$1", [personal]);
assert.equal(await count(), 1);
console.log('PASS timestamp-only/no-op and personal edits do not create entries');
await db.exec('BEGIN; SAVEPOINT before_edit;');
await db.query("UPDATE public.receipts SET total=15 WHERE id=$1", [receipt]);
assert.equal(await count(), 2);
await db.exec('ROLLBACK TO SAVEPOINT before_edit; COMMIT;');
assert.equal(await count(), 1);
console.log('PASS audit event rolls back with edit');
await as(viewer);
assert.equal(await count(), 1);
assert.equal((await db.query("UPDATE public.receipts SET total=100 WHERE id=$1", [receipt])).affectedRows, 0);
await as(outsider);
assert.equal(await count(), 0);
await as(owner, 'anon');
await assert.rejects(count(), { code: '42501' });
await as(editor);
for (const sql of [
  'INSERT INTO public.receipt_edit_history (receipt_id,team_id,actor_id,changes) VALUES (NULL,NULL,NULL,NULL)',
  "UPDATE public.receipt_edit_history SET changes='{}'",
  'DELETE FROM public.receipt_edit_history',
]) {
  await assert.rejects(db.exec(sql), { code: '42501' });
}
console.log('PASS viewer reads without edit access; outsider/anon cannot read; client audit writes denied');
await db.exec('RESET ROLE');
await db.query('UPDATE public.team_members SET removal_scheduled_at = now() WHERE user_id = $1', [viewer]);
await as(viewer);
assert.equal(await count(), 0);
console.log('PASS scheduled member removal hides audit history');
await db.exec('RESET ROLE');
await db.query('DELETE FROM public.team_members WHERE user_id=$1', [owner]);
await as(owner);
assert.equal((await db.query('SELECT id FROM public.receipts WHERE id=$1', [receipt])).rows.length, 1);
assert.equal(await count(), 0);
console.log('PASS former member does not see history even if owner-visible receipt remains');
await as(editor, 'service_role');
await db.query("UPDATE public.receipts SET merchant='Service fixture' WHERE id=$1", [receipt]);
await as(editor);
assert.equal(await count(), 1);
console.log('PASS service-role event with stale actor claim is not attributed');
await db.query("UPDATE public.receipts SET team_id=$1,merchant='Transferred' WHERE id=$2", [nextTeam, receipt]);
assert.equal(await count(), 0);
await db.query('UPDATE public.receipts SET total=20 WHERE id=$1', [receipt]);
rows = (await db.query('SELECT team_id FROM public.receipt_edit_history')).rows;
assert.deepEqual(rows, [{ team_id: nextTeam }]);
await as(viewer);
assert.equal(await count(), 0);
await db.exec('RESET ROLE');
assert.equal(await count(), 2);
console.log('PASS cross-team transfer does not expose old history or duplicate events');
const lineMigration = new URL('../migrations/20261216000100_team_receipt_line_item_history.sql', import.meta.url);
await db.exec(`
  CREATE TABLE public.line_items(
    id uuid PRIMARY KEY, receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE CASCADE,
    description text NOT NULL, amount numeric(10,2) NOT NULL, updated_at timestamptz
  );
  ALTER TABLE public.line_items ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.line_items TO authenticated, service_role;
  CREATE POLICY own_line_items ON public.line_items TO authenticated
    USING (EXISTS (SELECT 1 FROM public.receipts r WHERE r.id = receipt_id AND r.user_id = auth.uid()))
    WITH CHECK (EXISTS (SELECT 1 FROM public.receipts r WHERE r.id = receipt_id AND r.user_id = auth.uid()));
`);
await db.exec(await readFile(lineMigration, 'utf8'));
const teamReceipt = '00000000-0000-0000-0000-000000000009';
const line = '00000000-0000-0000-0000-000000000010';
const otherLine = '00000000-0000-0000-0000-000000000011';
await db.query("INSERT INTO public.team_members(team_id,user_id,role) VALUES($1,$2,'owner')", [team, owner]);
await db.query('UPDATE public.team_members SET removal_scheduled_at=NULL WHERE user_id=$1', [viewer]);
await db.query("INSERT INTO public.receipts(id,team_id,user_id,merchant,total,currency,status) VALUES($1,$2,$3,'Line fixture',12,'MYR','unreviewed')", [teamReceipt, team, owner]);

const readLines = async () => (await db.query("SELECT actor_id,recorded_at,changes FROM public.receipt_edit_history WHERE receipt_id=$1 AND changes ? 'line_items' ORDER BY id", [teamReceipt])).rows;
await as(owner);
await db.query("INSERT INTO public.line_items(id,receipt_id,description,amount) VALUES($1,$2,'Coffee',4)", [line, teamReceipt]);
await db.query("UPDATE public.line_items SET description='Tea',amount=5 WHERE id=$1", [line]);
await db.query("UPDATE public.line_items SET updated_at=now() WHERE id=$1", [line]);
await db.query("DELETE FROM public.line_items WHERE id=$1", [line]);
const events = await readLines();
assert.deepEqual(events.map(row => row.changes.line_items), [
  { before: [], after: [{ description: 'Coffee', amount: 4 }] },
  { before: [{ description: 'Coffee', amount: 4 }], after: [{ description: 'Tea', amount: 5 }] },
  { before: [{ description: 'Tea', amount: 5 }], after: [] },
]);
assert.ok(events.every(row => row.actor_id === owner && row.recorded_at instanceof Date));
console.log('PASS line add/edit/delete capture owner, time and exact fields; no-op suppressed');
await db.exec("BEGIN");
await db.query("INSERT INTO public.line_items(id,receipt_id,description,amount) VALUES($1,$2,'Rollback',7)", [line, teamReceipt]);
assert.equal((await readLines()).length, 4);
await db.exec("ROLLBACK");
assert.equal((await readLines()).length, 3);
console.log('PASS line history rolls back with the underlying row');
await as(editor);
await db.query("UPDATE public.receipts SET total=15 WHERE id=$1", [teamReceipt]);
await assert.rejects(db.query("INSERT INTO public.line_items(id,receipt_id,description,amount) VALUES($1,$2,'Denied',7)", [line, teamReceipt]), { code: '42501' });
await as(viewer);
assert.equal((await readLines()).length, 0);
assert.equal((await db.query('SELECT id FROM public.receipt_edit_history WHERE receipt_id=$1', [teamReceipt])).rows.length, 1);
console.log('PASS existing write rules preserved; team viewer sees scalar but not line details');
await as(editor);
assert.equal((await readLines()).length, 0);
await db.exec('RESET ROLE');
await db.query('UPDATE public.receipts SET user_id=$1 WHERE id=$2', [editor, teamReceipt]);
await as(editor);
assert.equal((await readLines()).length, 0);
await db.query("INSERT INTO public.line_items(id,receipt_id,description,amount) VALUES($1,$2,'New owner item',3)", [line, teamReceipt]);
assert.equal((await readLines()).length, 1);
await db.query("INSERT INTO public.line_items(id,receipt_id,description,amount) VALUES($1,$2,'Personal item',2)", [otherLine, personal]);
assert.equal((await db.query('SELECT id FROM public.receipt_edit_history WHERE receipt_id=$1', [personal])).rows.length, 0);
console.log('PASS prior owner values remain private after ownership change and personal items are excluded');
await as(editor, 'service_role');
await db.query("UPDATE public.line_items SET amount=8 WHERE id=$1", [line]);
await as(editor);
assert.equal((await readLines()).length, 1);
await db.exec('RESET ROLE');
await db.query('UPDATE public.team_members SET removal_scheduled_at=now() WHERE user_id=$1 AND team_id=$2', [editor, team]);
await as(editor);
assert.equal((await readLines()).length, 0);
console.log('PASS service updates not misattributed and scheduled removal hides item history');
await db.close();
