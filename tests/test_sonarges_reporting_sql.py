"""Run both portal migrations against an isolated, disposable PostgreSQL cluster.

Uses only local PostgreSQL executables, a private temporary Unix socket, and
synthetic fixtures. No configured Supabase URL, password, or database is read.
"""

import os
import shlex
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BINARIES = {name: shutil.which(name) for name in ("initdb", "pg_ctl", "psql")}
ADMIN = "00000000-0000-4000-8000-000000000001"
VIEWER = "00000000-0000-4000-8000-000000000002"
NO_MEMBER = "00000000-0000-4000-8000-000000000003"
OTHER_ADMIN = "00000000-0000-4000-8000-000000000004"

BOOTSTRAP = """
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
grant usage on schema auth to anon, authenticated;
create function public.test_assert(ok boolean, message text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Test failed: %', message; end if;
end;
$$;
"""

BEFORE_MIGRATION = f"""
insert into auth.users(id) values ('{ADMIN}'), ('{VIEWER}'), ('{NO_MEMBER}'), ('{OTHER_ADMIN}');
insert into public.portal_clients(id, name) values ('other-client', 'Synthetic other client');
insert into public.portal_memberships(user_id, client_id, role)
values ('{ADMIN}', 'sonarges', 'admin'), ('{VIEWER}', 'sonarges', 'viewer'),
  ('{OTHER_ADMIN}', 'other-client', 'admin');
insert into public.portal_campaigns(id, client_id, channel, name, start_date, end_date, budget, impressions, clicks)
values ('10000000-0000-4000-8000-000000000006', 'sonarges', 'facebook', 'Legacy synthetic campaign',
  '2026-01-01', '2026-01-31', 100, 1000, 10);
"""

CHECKS = f"""
select public.test_assert((select count(*) = 3 from public.portal_memberships), 'memberships preserved');
select public.test_assert((select count(*) = 1 from public.portal_campaigns), 'legacy campaign preserved');
select public.test_assert((select count(*) = 1 from public.portal_campaign_history), 'legacy audit preserved');
select public.test_assert((select ctr = 1 and leads is null from public.portal_campaigns), 'legacy CTR and unknown leads');
select public.test_assert((select count(*) = 5 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname like 'portal_%' and c.relkind = 'r' and c.relrowsecurity), 'five RLS tables');
select public.test_assert(not has_table_privilege('anon', 'public.portal_lead_reports', 'SELECT'), 'no anonymous group reads');
select public.test_assert(has_table_privilege('authenticated', 'public.portal_lead_reports', 'SELECT'), 'authenticated group read grant');
select public.test_assert(not has_table_privilege('authenticated', 'public.portal_lead_reports', 'INSERT,UPDATE,DELETE'), 'no direct group writes');
select public.test_assert(not has_table_privilege('authenticated', 'public.portal_campaigns', 'INSERT,UPDATE,DELETE'), 'no direct campaign writes');
select public.test_assert(not has_schema_privilege('authenticated', 'portal_private', 'USAGE'), 'private schema remains inaccessible');
select public.test_assert(not has_function_privilege('anon', 'public.portal_list_campaigns(text)', 'EXECUTE'), 'no anonymous list RPC');
select public.test_assert(not has_function_privilege('anon', 'public.portal_save_campaign(text,jsonb,uuid,boolean)', 'EXECUTE'), 'no anonymous save RPC');
select public.test_assert(not has_function_privilege('authenticated', 'portal_private.validate_campaign(jsonb)', 'EXECUTE'), 'private validator inaccessible');

do $$
declare result jsonb; metric text; channel_name text;
begin
  foreach channel_name in array array['facebook','instagram','youtube','tiktok','display','meta','google_ads'] loop
    result := portal_private.validate_campaign(jsonb_build_object('channel', channel_name, 'name', 'Synthetic optional',
      'start', '2026-01-01', 'end', '2026-01-31'));
    perform public.test_assert(not result ? 'error', 'supported channel ' || channel_name);
    foreach metric in array array['budget','spend','impressions','clicks','views','trueviews','interactions','leads'] loop
      perform public.test_assert(result->'values'->metric = 'null'::jsonb, 'unknown stays NULL: ' || metric);
    end loop;
  end loop;
  foreach metric in array array['budget','spend','impressions','clicks','views','trueviews','interactions','leads'] loop
    result := portal_private.validate_campaign(jsonb_build_object('channel','meta','name','Synthetic zero',
      'start','2026-01-01','end','2026-01-31',metric,0));
    perform public.test_assert(result->'values'->metric = '0'::jsonb, 'zero preserved: ' || metric);
  end loop;
  result := portal_private.validate_campaign('{{"channel":"google_ads","name":"Bounds","start":"2026-01-01","end":"2026-01-31","leads":9000000000000}}'::jsonb);
  perform public.test_assert(not result ? 'error', 'maximum leads accepted');
  result := portal_private.validate_campaign('{{"channel":"meta","name":"Fraction","start":"2026-01-01","end":"2026-01-31","leads":0.5}}'::jsonb);
  perform public.test_assert(result->>'status' = '422' and result->'fields' ? 'leads', 'fractional leads rejected');
  result := portal_private.validate_campaign('{{"channel":"meta","name":"Overflow","start":"2026-01-01","end":"2026-01-31","leads":9000000000001}}'::jsonb);
  perform public.test_assert(result->>'status' = '422', 'leads overflow rejected');
  result := portal_private.validate_campaign('{{"channel":"meta","name":"Type","start":"2026-01-01","end":"2026-01-31","leads":true}}'::jsonb);
  perform public.test_assert(result->>'status' = '422', 'boolean leads rejected');
end;
$$;

insert into public.portal_campaigns(id, client_id, channel, name, start_date, end_date, spend, status) values
 ('10000000-0000-4000-8000-000000000001','sonarges','meta','Synthetic Meta','2026-01-01','2026-01-31',7.42,'active'),
 ('10000000-0000-4000-8000-000000000002','sonarges','google_ads','Synthetic Google','2026-01-01','2026-01-31',3.11,'active'),
 ('10000000-0000-4000-8000-000000000003','sonarges','google_ads','Synthetic archived','2026-01-01','2026-01-31',null,'archived'),
 ('10000000-0000-4000-8000-000000000004','other-client','meta','Synthetic foreign','2026-01-01','2026-01-31',null,'active'),
 ('10000000-0000-4000-8000-000000000007','sonarges','google_ads','Synthetic different period','2026-02-01','2026-02-28',null,'active'),
 ('10000000-0000-4000-8000-000000000008','other-client','google_ads','Synthetic other Google','2026-01-01','2026-01-31',null,'active');
insert into public.portal_lead_reports(id, client_id, name, start_date, end_date, leads, campaign_ids) values
 ('20000000-0000-4000-8000-000000000001','sonarges','Valid group','2026-01-01','2026-01-31',7,
  array['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002']::uuid[]),
 ('20000000-0000-4000-8000-000000000002','sonarges','Archived component','2026-01-01','2026-01-31',0,
  array['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003']::uuid[]),
 ('20000000-0000-4000-8000-000000000003','sonarges','Foreign component','2026-01-01','2026-01-31',8,
  array['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004']::uuid[]),
 ('20000000-0000-4000-8000-000000000004','sonarges','Missing component','2026-01-01','2026-01-31',9,
  array['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000005']::uuid[]),
 ('20000000-0000-4000-8000-000000000005','sonarges','Mismatched dates','2026-01-01','2026-01-31',10,
  array['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007']::uuid[]),
 ('20000000-0000-4000-8000-000000000006','other-client','Other client group','2026-01-01','2026-01-31',11,
  array['10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000008']::uuid[]);

do $$
declare bad_ids uuid[]; rejected boolean; case_index integer;
begin
  for case_index in 1..3 loop
    bad_ids := case when case_index = 1 then array[]::uuid[]
      when case_index = 2 then array[null::uuid]
      else array['10000000-0000-4000-8000-000000000001']::uuid[] end;
    rejected := false;
    begin
      insert into public.portal_lead_reports(client_id,name,start_date,end_date,leads,campaign_ids)
      values ('sonarges','Invalid IDs','2026-01-01','2026-01-31',0,bad_ids);
    exception when check_violation then rejected := true;
    end;
    perform public.test_assert(rejected, 'empty, NULL or single-component group rejected');
  end loop;
end;
$$;

set role authenticated;
set request.jwt.claim.sub = '{VIEWER}';
select public.test_assert((select count(*) = 1 from public.portal_memberships), 'viewer only reads own membership');
select public.test_assert((select count(*) = 1 from public.portal_lead_reports), 'viewer RLS requires all components active, same client and period');
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 1, 'viewer RPC mirrors group RLS');
select public.test_assert(public.portal_list_campaigns('sonarges')->'leadReports'->0->'sourceName' = 'null'::jsonb, 'nullable source name serialized');
select public.test_assert(not exists(select 1 from public.portal_campaigns where status = 'archived'), 'viewer cannot read archived campaigns');
do $$
declare denied boolean := false;
begin
  begin perform public.portal_save_campaign('sonarges', null);
  exception when insufficient_privilege then denied := true; end;
  perform public.test_assert(denied, 'viewer save denied before validation');
  denied := false;
  begin insert into public.portal_lead_reports(client_id,name,start_date,end_date,leads,campaign_ids)
    values ('sonarges','Forbidden','2026-01-01','2026-01-31',0,array['10000000-0000-4000-8000-000000000001']::uuid[]);
  exception when insufficient_privilege then denied := true; end;
  perform public.test_assert(denied, 'viewer direct group write denied');
  denied := false;
  begin perform public.portal_list_campaigns('other-client');
  exception when insufficient_privilege then denied := true; end;
  perform public.test_assert(denied, 'viewer cannot list another client');
end;
$$;

set request.jwt.claim.sub = '{ADMIN}';
select public.test_assert((select count(*) = 2 from public.portal_lead_reports), 'admin RLS includes archived but excludes inconsistent or foreign groups');
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 2, 'admin RPC mirrors group consistency');
do $$
declare saved jsonb; conflict jsonb; changed jsonb; new_campaign_id uuid;
begin
  saved := public.portal_save_campaign('sonarges','{{"channel":"meta","name":"Synthetic optional RPC","start":"2026-01-01","end":"2026-01-31","spend":7.42,"leads":0}}'::jsonb);
  new_campaign_id := (saved->'campaign'->>'id')::uuid;
  perform public.test_assert(saved->'campaign'->'budget' = 'null'::jsonb and saved->'campaign'->'clicks' = 'null'::jsonb, 'RPC nullable fields preserved');
  perform public.test_assert(saved->'campaign'->'ctr' = 'null'::jsonb and saved->'campaign'->'leads' = '0'::jsonb, 'RPC CTR and zero leads');
  perform public.test_assert((select count(*) = 1 from public.portal_campaign_history where portal_campaign_history.campaign_id = new_campaign_id and record->'leads' = '0'::jsonb), 'new lead value in atomic audit');
  changed := public.portal_save_campaign('sonarges','{{"channel":"google_ads","name":"Synthetic update RPC","start":"2026-01-01","end":"2026-01-31","revision":1,"impressions":100,"clicks":0}}'::jsonb,new_campaign_id);
  perform public.test_assert(changed->'campaign'->>'revision' = '2' and changed->'campaign'->'ctr' = '0.000000'::jsonb, 'RPC revision and known zero CTR');
  conflict := public.portal_save_campaign('sonarges','{{"channel":"meta","name":"Stale edit","start":"2026-01-01","end":"2026-01-31","revision":1}}'::jsonb,new_campaign_id);
  perform public.test_assert(conflict->>'status' = '409' and conflict->'current'->>'revision' = '2', 'optimistic conflict preserved');
  changed := public.portal_save_campaign('sonarges','{{"revision":2}}'::jsonb,new_campaign_id,true);
  perform public.test_assert(changed->'campaign'->>'status' = 'archived' and changed->'campaign'->>'revision' = '3', 'RPC archive revision preserved');
  perform public.test_assert((select count(*) = 3 from public.portal_campaign_history where portal_campaign_history.campaign_id = new_campaign_id), 'exactly three successful audited writes');
end;
$$;

-- A legitimate admin changing a component's dates must not return stale groups.
select public.portal_save_campaign('sonarges','{{"channel":"meta","name":"Synthetic Meta","start":"2026-02-01","end":"2026-02-28","revision":1}}'::jsonb,'10000000-0000-4000-8000-000000000001');
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 0, 'admin date edit hides stale groups in RPC');
select public.test_assert((select count(*) = 0 from public.portal_lead_reports), 'admin date edit hides stale groups under RLS');
set request.jwt.claim.sub = '{VIEWER}';
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 0, 'viewer also excludes stale-date groups');
set request.jwt.claim.sub = '{ADMIN}';
select public.portal_save_campaign('sonarges','{{"channel":"meta","name":"Synthetic Meta","start":"2026-01-01","end":"2026-01-31","revision":2}}'::jsonb,'10000000-0000-4000-8000-000000000001');
select public.portal_save_campaign('sonarges','{{"revision":1}}'::jsonb,'10000000-0000-4000-8000-000000000002',true);
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 2, 'admin can include archived components');
set request.jwt.claim.sub = '{VIEWER}';
select public.test_assert(jsonb_array_length(public.portal_list_campaigns('sonarges')->'leadReports') = 0, 'one archived component hides entire viewer group');
select public.test_assert((select count(*) = 0 from public.portal_lead_reports), 'partial archive hidden under viewer RLS');

set request.jwt.claim.sub = '{NO_MEMBER}';
do $$
declare denied boolean := false;
begin
  begin perform public.portal_list_campaigns('sonarges'); exception when insufficient_privilege then denied := true; end;
  perform public.test_assert(denied, 'authenticated nonmember denied');
end;
$$;
set request.jwt.claim.sub = '';
do $$
declare denied boolean := false;
begin
  begin perform public.portal_list_campaigns('sonarges'); exception when insufficient_privilege then denied := true; end;
  perform public.test_assert(denied, 'signed-out authenticated role denied');
end;
$$;
reset role;
select public.test_assert((select count(*) = 6 from public.portal_lead_reports), 'read checks and viewer denials did not mutate reports');
select 'reporting SQL checks passed';
"""


@unittest.skipUnless(all(BINARIES.values()), "local PostgreSQL executables unavailable")
class ReportingMigrationSQLTest(unittest.TestCase):
    def test_incremental_reporting_and_permissions(self):
        environment = {"PATH": "/opt/homebrew/bin:/usr/bin:/bin", "LANG": "C", "TZ": "UTC",
                       "PGPASSFILE": os.devnull, "PGSERVICEFILE": os.devnull}
        with tempfile.TemporaryDirectory(prefix="sonarges-sql-", dir="/private/tmp") as temp:
            base = Path(temp)
            data, sockets = base / "data", base / "sockets"
            sockets.mkdir()

            def run(arguments, source=None):
                result = subprocess.run(arguments, input=source, text=True, capture_output=True,
                                        env=environment, timeout=60)
                self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
                return result.stdout

            run([BINARIES["initdb"], "-D", str(data), "-U", "sonarges_test_owner", "--auth=trust", "--no-locale", "--encoding=UTF8"])
            options = shlex.join(["-F", "-h", "", "-k", str(sockets), "-p", "65432"])
            run([BINARIES["pg_ctl"], "-D", str(data), "-l", str(base / "postgres.log"), "-o", options, "-w", "start"])
            try:
                psql = [BINARIES["psql"], "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
                        "-h", str(sockets), "-p", "65432", "-U", "sonarges_test_owner", "-d", "postgres"]
                run(psql, BOOTSTRAP)
                run(psql, (ROOT / "supabase/migrations/202610040001_portal.sql").read_text())
                run(psql, BEFORE_MIGRATION)
                run(psql, (ROOT / "supabase/migrations/202610060001_sonarges_reporting.sql").read_text())
                run(psql, (ROOT / "supabase/migrations/202610070001_linkedin_channel.sql").read_text())
                run(psql, (ROOT / "supabase/migrations/202610070002_detailed_reports.sql").read_text())
                self.assertIn("reporting SQL checks passed", run(psql, CHECKS))
                self.assertIn("report_metadata", run(psql, "select column_name from information_schema.columns where table_schema='public' and table_name='portal_campaigns' and column_name='report_metadata';"))
            finally:
                run([BINARIES["pg_ctl"], "-D", str(data), "-m", "immediate", "-w", "stop"])


if __name__ == "__main__":
    unittest.main()
