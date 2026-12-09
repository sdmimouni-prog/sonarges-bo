-- Preserve monthly and overlapping platform snapshots as separate reporting sets.
begin;
alter table public.portal_campaigns add column if not exists report_metadata jsonb not null default '{}'::jsonb;
create or replace function portal_private.campaign_json(c public.portal_campaigns)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'revision', c.revision, 'channel', c.channel, 'name', c.name,
    'start', to_char(c.start_date, 'YYYY-MM-DD'), 'end', to_char(c.end_date, 'YYYY-MM-DD'),
    'budget', c.budget, 'spend', c.spend, 'impressions', c.impressions,
    'clicks', c.clicks, 'views', c.views, 'trueviews', c.trueviews,
    'interactions', c.interactions, 'leads', c.leads, 'ctr', c.ctr, 'status', c.status,
    'reportMetadata', c.report_metadata, 'source', c.source, 'createdAt', c.created_at, 'updatedAt', c.updated_at
  );
$$;
commit;
