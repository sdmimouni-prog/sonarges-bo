import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as reporting from './reporting-data.js';

const record = (id, changes = {}) => ({
  id, name: `Campagne ${id}`, channel: 'facebook', status: 'active',
  start: '2026-10-01', end: '2026-10-31', budget: 1000.25, spend: 120.2,
  impressions: 1000, clicks: 10, views: 500, trueviews: null, interactions: 20,
  revision: 1, source: 'manual', ...changes,
});
const install = (campaigns, leadReports = []) => reporting.setReportingData({ mode: 'manual', campaigns, leadReports, updatedAt: '2026-10-04T12:00:00Z' });
const importedRecord = (id, changes = {}) => record(id, {
  channel: 'meta', budget: null, spend: 50.75, impressions: null, clicks: null,
  views: null, trueviews: null, interactions: null, leads: null, ...changes,
});
const combinedReport = (id, campaignIds, changes = {}) => ({
  id, name: `Programme ${id}`, start: '2026-10-01', end: '2026-10-31', leads: 17,
  campaignIds, sourceName: 'Rapport mensuel de test.xlsx', ...changes,
});

test('manual source replaces all demo campaigns and groups Facebook + Instagram as Meta', () => {
  reporting.setReportingData({ mode: 'demo', campaigns: [], updatedAt: null });
  assert.equal(reporting.getSummary().totals.activeCampaigns, 3);
  install([record('fb'), record('ig', { channel: 'instagram', impressions: 3000, clicks: 90, budget: 3000.55, spend: 240.35 }), record('display', { channel: 'display', budget: 200 })]);
  const meta = reporting.getSummary({ platform: 'meta' });
  assert.equal(meta.rows.length, 2);
  assert.deepEqual(meta.rows.map(item => item.channel), ['facebook', 'instagram']);
  assert.equal(meta.byPlatform.length, 1);
  assert.equal(meta.byPlatform[0].campaignCount, 2);
  assert.equal(meta.budget, 4000.8);
  assert.equal(meta.totals.spend, 360.55);
  assert.equal(meta.totals.impressions, 4000);
  assert.equal(meta.totals.clicks, 100);
  assert.equal(meta.totals.clicks / meta.totals.impressions * 100, 2.5);
  assert.equal(reporting.getSummary().totals.activeCampaigns, 3);
  assert.equal(reporting.getSummary({ platform: 'display' }).totals.activeCampaigns, 1);
  assert.equal(reporting.CAMPAIGNS.some(item => item.id === 'sonarges-meta'), false);
});

test('cumulative records are counted once, wholly within their period; partial months are excluded', () => {
  install([
    record('october'),
    record('crossing', { start: '2026-10-20', end: '2026-11-05', impressions: 6000 }),
    record('november', { start: '2026-11-01', end: '2026-11-30' }),
  ]);
  assert.deepEqual(reporting.PERIODS.map(period => period.id), ['all', '2026-10', '2026-11']);
  const october = reporting.getSummary({ period: '2026-10' });
  assert.deepEqual(october.rows.map(row => row.campaignId), ['october']);
  assert.equal(october.excludedPartialCount, 1);
  assert.equal(october.totals.impressions, 1000);
  assert.equal(october.budget, 1000.25);
  assert.equal(reporting.getSummary({ period: 'all' }).totals.impressions, 8000);
  assert.equal(reporting.getSummary({ period: 'all' }).excludedPartialCount, 0);
  assert.equal(reporting.getSummary({ period: '2026-10', campaign: 'crossing' }).rows.length, 0);
  assert.equal(reporting.getSummary({ period: 'all', campaign: 'crossing' }).totals.impressions, 6000);
});

test('missing optional metrics remain unknown; a recorded zero remains zero', () => {
  install([record('known', { trueviews: 0 }), record('missing', { views: null, spend: null, trueviews: null, interactions: null })]);
  const mixed = reporting.getSummary();
  for (const key of ['spend', 'views', 'trueviews', 'interactions']) {
    assert.equal(mixed.totals[key], null);
    assert.equal(mixed.byPlatform[0][key], null);
  }
  assert.equal(reporting.getSummary({ campaign: 'known' }).totals.trueviews, 0);
  assert.equal(reporting.getSummary({ campaign: 'known' }).totals.views, 500);
  install([record('zero', { impressions: 0, clicks: 0, budget: 0, spend: 0, views: 0, trueviews: 0, interactions: 0 })]);
  const zero = reporting.getSummary();
  assert.equal(zero.rows[0].ctr, null);
  assert.equal(zero.totals.spend, 0);
  assert.equal(zero.budget, 0);
});

test('aggregate Meta and Google Ads imports preserve unknown measurements and actual spend', () => {
  install([importedRecord('meta'), importedRecord('google', { channel: 'google_ads', spend: 70.25 })]);
  const summary = reporting.getSummary();
  assert.deepEqual(summary.byPlatform.map(platform => [platform.id, platform.name]), [['meta', 'Meta'], ['google_ads', 'Google Ads']]);
  assert.equal(summary.totals.spend, 121);
  assert.equal(summary.budget, null);
  for (const metric of ['budget', 'impressions', 'clicks', 'views', 'trueviews', 'interactions', 'leads', 'ctr']) {
    assert.equal(summary.totals[metric], null, metric);
    assert.equal(summary.rows[0][metric], null, metric);
    assert.equal(summary.byPlatform[0][metric], null, metric);
  }
  assert.equal(summary.timelineUnavailable, true);
  assert.deepEqual(summary.timeline, []);
});

test('omitted campaign measurements normalize to unknown and supplied values are validated', () => {
  const minimal = { id: 'minimal', name: 'Mesures non fournies', channel: 'meta', status: 'active', start: '2026-10-01', end: '2026-10-31' };
  install([minimal]);
  const summary = reporting.getSummary();
  for (const metric of ['budget', 'spend', 'impressions', 'clicks', 'views', 'trueviews', 'interactions', 'leads', 'ctr']) {
    assert.equal(summary.rows[0][metric], null, metric);
    assert.equal(summary.totals[metric], null, metric);
  }
  for (const changes of [{ budget: -1 }, { spend: '50' }, { impressions: 1.5 }, { clicks: NaN }, { leads: 1.5 }, { leads: Infinity }]) {
    assert.throws(() => install([record('invalid', changes)]), /invalides/);
    assert.equal(reporting.CAMPAIGNS[0].id, 'minimal');
  }
});

test('CTR is unknown if either measurement is missing and aggregates cannot hide missing rows', () => {
  install([record('known'), record('missing-clicks', { clicks: null })]);
  assert.equal(reporting.getSummary().totals.ctr, null);
  assert.equal(reporting.getSummary().totals.clicks, null);
  assert.equal(reporting.getSummary().rows[1].ctr, null);
  assert.equal(reporting.getSummary({ campaign: 'known' }).totals.ctr, 1);
  install([record('missing-impressions', { impressions: null })]);
  assert.equal(reporting.getSummary().totals.ctr, null);
  install([record('known-zero', { clicks: 0 })]);
  assert.equal(reporting.getSummary().totals.ctr, 0);
});

test('combined monthly leads are counted once across channels and never attributed to a platform', () => {
  const leadReports = [combinedReport('programme-a', ['a-meta', 'a-google']), combinedReport('programme-b', ['b-meta', 'b-google'], { leads: 23 })];
  install([
    importedRecord('a-meta'), importedRecord('a-google', { channel: 'google_ads' }),
    importedRecord('b-meta'), importedRecord('b-google', { channel: 'google_ads' }),
  ], leadReports);
  const summary = reporting.getSummary();
  assert.equal(summary.rows.length, 4);
  assert.equal(summary.totals.leads, 40);
  assert.equal(summary.leadReports.length, 2);
  assert.equal(summary.leadReports[0].sourceName, 'Rapport mensuel de test.xlsx');
  assert.equal(summary.leadAllocationUnavailable, false);
  assert.deepEqual(summary.byPlatform.map(platform => platform.leads), [null, null]);
  assert.deepEqual(summary.rows.map(row => row.leads), [null, null, null, null]);
  for (const filter of [{ platform: 'meta' }, { platform: 'google_ads' }, { campaign: 'a-meta' }]) {
    const filtered = reporting.getSummary(filter);
    assert.equal(filtered.totals.leads, null);
    assert.equal(filtered.leadAllocationUnavailable, true);
    assert.deepEqual(filtered.leadReports, []);
  }
});

test('combined leads require all rows for the reporting period and month filters keep separate groups', () => {
  install([
    importedRecord('oct-meta'), importedRecord('oct-google', { channel: 'google_ads' }),
    importedRecord('nov-meta', { start: '2026-11-01', end: '2026-11-30' }),
    importedRecord('nov-google', { channel: 'google_ads', start: '2026-11-01', end: '2026-11-30' }),
  ], [
    combinedReport('october', ['oct-meta', 'oct-google'], { leads: 11 }),
    combinedReport('november', ['nov-meta', 'nov-google'], { start: '2026-11-01', end: '2026-11-30', leads: 29 }),
  ]);
  assert.equal(reporting.getSummary().totals.leads, 40);
  const october = reporting.getSummary({ period: '2026-10' });
  assert.equal(october.totals.leads, 11);
  assert.deepEqual(october.leadReports.map(report => report.id), ['october']);
  assert.equal(october.leadAllocationUnavailable, false);
  assert.equal(reporting.getSummary({ period: '2026-11' }).totals.leads, 29);
  const metaOctober = reporting.getSummary({ period: '2026-10', platform: 'meta' });
  assert.equal(metaOctober.totals.leads, null);
  assert.equal(metaOctober.leadAllocationUnavailable, true);
  assert.deepEqual(metaOctober.leadReports, []);
});

test('complete per-channel lead attribution overrides a combined total without double counting', () => {
  const group = combinedReport('programme', ['meta', 'google'], { leads: 90 });
  install([
    importedRecord('meta', { leads: 8 }), importedRecord('google', { channel: 'google_ads', leads: 12 }),
    record('other', { channel: 'youtube', leads: 3 }),
  ], [group]);
  assert.equal(reporting.getSummary().totals.leads, 23);
  assert.deepEqual(reporting.getSummary().byPlatform.map(platform => platform.leads), [8, 12, 3]);
  assert.deepEqual(reporting.getSummary().leadReports, []);
  assert.equal(reporting.getSummary({ platform: 'meta' }).totals.leads, 8);
  assert.equal(reporting.getSummary({ platform: 'meta' }).leadAllocationUnavailable, false);
  install([importedRecord('meta', { leads: 8 }), importedRecord('google', { channel: 'google_ads' })], [group]);
  assert.equal(reporting.getSummary().totals.leads, null);
  assert.deepEqual(reporting.getSummary().leadReports, []);
  assert.equal(reporting.getSummary().leadAllocationUnavailable, true);
  assert.equal(reporting.getSummary({ platform: 'meta' }).totals.leads, 8);
  assert.equal(reporting.getSummary({ platform: 'meta' }).leadAllocationUnavailable, false);
  assert.equal(reporting.getSummary({ platform: 'google_ads' }).totals.leads, null);
  assert.equal(reporting.getSummary({ platform: 'google_ads' }).leadAllocationUnavailable, true);
  install([importedRecord('meta'), importedRecord('google', { channel: 'google_ads' }), record('missing-unrelated', { channel: 'youtube' })], [group]);
  assert.equal(reporting.getSummary().totals.leads, null);
  install([importedRecord('meta', { leads: 0 }), importedRecord('google', { channel: 'google_ads', leads: 0 })], [group]);
  assert.equal(reporting.getSummary().totals.leads, 0);
  assert.deepEqual(reporting.getSummary().leadReports, []);
});

test('lead report validation rejects duplicate attribution and incompatible dates atomically', () => {
  const campaigns = [importedRecord('meta'), importedRecord('google', { channel: 'google_ads' })];
  const group = combinedReport('programme', ['meta', 'google']);
  install(campaigns, [group]);
  for (const report of [
    { ...group, start: '2026-10-02' }, { ...group, end: '2026-11-01' },
    { ...group, leads: -1 }, { ...group, leads: 2.5 },
    { ...group, campaignIds: ['meta', 'missing'] }, { ...group, campaignIds: ['meta', 'meta'] },
  ]) {
    assert.throws(() => install(campaigns, [report]), /invalides|périodes/);
    assert.equal(reporting.getSummary().totals.leads, 17);
  }
  assert.throws(() => install(campaigns, [group, { ...group, id: 'duplicate' }]), /double/);
  assert.equal(reporting.getSummary().leadReports.length, 1);
  const crossing = [
    importedRecord('cross-meta', { start: '2026-10-20', end: '2026-11-05' }),
    importedRecord('cross-google', { channel: 'google_ads', start: '2026-10-20', end: '2026-11-05' }),
  ];
  install(crossing, [combinedReport('crossing', ['cross-meta', 'cross-google'], { start: '2026-10-20', end: '2026-11-05' })]);
  assert.equal(reporting.getSummary().totals.leads, 17);
  assert.deepEqual(reporting.getSummary({ period: '2026-10' }).leadReports, []);
  assert.equal(reporting.getSummary({ period: '2026-10' }).totals.leads, null);
  assert.equal(reporting.getSummary({ period: '2026-10' }).excludedPartialCount, 2);
  install(campaigns, [{ ...group, sourceName: null }]);
  assert.equal(reporting.getSummary().totals.leads, 17);
});

test('manual totals do not produce invented daily or audience measurements', () => {
  install([record('total')]);
  assert.deepEqual(reporting.getSummary().timeline, []);
  assert.equal(reporting.getSummary().timelineUnavailable, true);
  assert.deepEqual(reporting.getAudience({ metric: 'clicks' }), { total: null, cities: [], gender: [], ages: [] });
  install([
    record('later', { start: '2026-10-04', end: '2026-10-04', impressions: 300 }),
    record('early1', { start: '2026-10-02', end: '2026-10-02', impressions: 100 }),
    record('early2', { channel: 'youtube', start: '2026-10-02', end: '2026-10-02', impressions: 200, spend: null }),
  ]);
  const daily = reporting.getSummary();
  assert.equal(daily.timelineUnavailable, false);
  assert.deepEqual(daily.timeline.map(item => [item.date, item.impressions]), [['2026-10-02', 300], ['2026-10-04', 300]]);
  assert.equal(daily.timeline[0].spend, null);
});

test('archived records are excluded without reverting an empty manual source to demo', () => {
  install([record('archived', { status: 'archived' })]);
  assert.equal(reporting.getReportingState().mode, 'manual');
  assert.equal(reporting.CAMPAIGNS.length, 0);
  assert.equal(reporting.PERIODS[0].id, 'all');
  const summary = reporting.getSummary();
  assert.deepEqual(summary.rows, []);
  assert.deepEqual(summary.byPlatform, []);
  assert.equal(summary.totals.impressions, 0);
  assert.equal(summary.totals.spend, null);
  assert.equal(summary.budget, 0);
});

test('period generation includes leap days and exact end boundaries', () => {
  install([record('leap', { start: '2028-02-01', end: '2028-02-29' })]);
  assert.equal(reporting.PERIODS.find(period => period.id === '2028-02').end, '2028-02-29');
  assert.equal(reporting.getSummary({ period: '2028-02' }).rows.length, 1);
});

test('period options omit gaps between reports but preserve months spanned by cumulative records', () => {
  install([
    record('july', { start: '2026-07-01', end: '2026-07-31' }),
    record('september', { start: '2026-09-01', end: '2026-09-30' }),
  ]);
  assert.deepEqual(reporting.PERIODS.map(period => period.id), ['all', '2026-07', '2026-09']);
  assert.equal(reporting.PERIODS[0].start, '2026-07-01');
  assert.equal(reporting.PERIODS[0].end, '2026-09-30');
  assert.equal(reporting.getSummary({ period: '2026-07' }).rows.length, 1);
  assert.equal(reporting.getSummary({ period: '2026-09' }).rows.length, 1);
  install([record('cumulative', { start: '2026-07-15', end: '2026-09-20' })]);
  assert.deepEqual(reporting.PERIODS.map(period => period.id), ['all', '2026-07', '2026-08', '2026-09']);
  for (const period of ['2026-07', '2026-08', '2026-09']) {
    const summary = reporting.getSummary({ period });
    assert.deepEqual(summary.rows, []);
    assert.equal(summary.excludedPartialCount, 1);
  }
  assert.equal(reporting.getSummary({ period: 'all' }).rows.length, 1);
});

test('invalid payload installation is atomic and cannot erase known data', () => {
  install([record('existing')]);
  assert.throws(() => install([record('bad', { impressions: -1 })]), /invalides/);
  assert.throws(() => install([record('a'), record('a')]), /double/);
  assert.throws(() => install([record('date', { start: '2026-02-30' })]), /invalides/);
  assert.equal(reporting.CAMPAIGNS[0].id, 'existing');
});

test('source failures reject without a fictional-data fallback', async () => {
  install([record('real')]);
  await assert.rejects(reporting.loadReportingData(async()=>{throw new Error('Offline');}), /Offline/);
  assert.equal(reporting.getReportingState().mode, 'manual');
  assert.equal(reporting.CAMPAIGNS[0].id, 'real');
  await assert.rejects(reporting.loadReportingData(async()=>{throw new Error('Accès refusé');}), /Accès refusé/);
  await reporting.loadReportingData(async()=>({mode:'manual',campaigns:[record('loaded')],updatedAt:'fresh'}));
  assert.equal(reporting.CAMPAIGNS[0].id, 'loaded');
  assert.equal(reporting.getReportingState().updatedAt, 'fresh');
});

test('combined lead groups leave no data behind when switching sources or clearing access', () => {
  const campaigns = [importedRecord('meta'), importedRecord('google', { channel: 'google_ads' })];
  const reports = [combinedReport('protected', ['meta', 'google'])];
  install(campaigns, reports);
  assert.equal(reporting.getSummary().totals.leads, 17);
  reporting.setReportingData({ mode: 'demo', campaigns: [] });
  assert.deepEqual(reporting.getSummary().leadReports, []);
  assert.equal(reporting.getSummary().totals.leads, null);
  install(campaigns);
  assert.equal(reporting.getSummary().totals.leads, null);
  assert.deepEqual(reporting.getSummary().leadReports, []);
  install(campaigns, reports);
  reporting.clearReportingData();
  assert.throws(() => reporting.getSummary(), /pas encore chargées/);
  install(campaigns);
  assert.equal(reporting.getSummary().totals.leads, null);
  assert.deepEqual(reporting.getSummary().leadReports, []);
});

test('sign-out invalidates a response already in flight before it can reinstall protected data', async () => {
  const campaigns = [importedRecord('meta'), importedRecord('google', { channel: 'google_ads' })];
  const leadReports = [combinedReport('protected', ['meta', 'google'])];
  install(campaigns, leadReports);
  let finish;
  const request = reporting.loadReportingData(() => new Promise(resolve => { finish = resolve; }));
  reporting.clearReportingData();
  finish({ mode: 'manual', campaigns, leadReports, updatedAt: 'late' });
  await assert.rejects(request, { code: 'STALE_REPORTING_LOAD' });
  assert.deepEqual(reporting.CAMPAIGNS, []);
  assert.deepEqual(reporting.PERIODS, []);
  assert.equal(reporting.getReportingState().mode, 'loading');
  assert.throws(() => reporting.getSummary(), /pas encore chargées/);
  install(campaigns);
  assert.deepEqual(reporting.getSummary().leadReports, []);
  assert.equal(reporting.getSummary().totals.leads, null);
});

test('a newer refresh wins and an invalidated page guard prevents installation', async () => {
  let finishOlder;
  const older = reporting.loadReportingData(() => new Promise(resolve => { finishOlder = resolve; }));
  await reporting.loadReportingData(async () => ({ mode: 'manual', campaigns: [record('latest')], updatedAt: 'latest' }));
  finishOlder({ mode: 'manual', campaigns: [record('old')], updatedAt: 'old' });
  await assert.rejects(older, { code: 'STALE_REPORTING_LOAD' });
  assert.equal(reporting.CAMPAIGNS[0].id, 'latest');
  await assert.rejects(reporting.loadReportingData(async () => ({ mode: 'manual', campaigns: [record('denied')] }), { isCurrent: () => false }), { code: 'STALE_REPORTING_LOAD' });
  assert.equal(reporting.CAMPAIGNS[0].id, 'latest');
});

test('LinkedIn is filtered independently and programmatic reporting belongs to Display', () => {
  install([record('li', {channel:'linkedin',spend:31}),record('prog', {channel:'programmatique',spend:45}),record('display', {channel:'display',spend:20})]);
  const linkedin=reporting.getSummary({platform:'linkedin'});
  assert.deepEqual(linkedin.rows.map(row=>row.id),['li']);
  assert.equal(linkedin.totals.spend,31);
  const display=reporting.getSummary({platform:'display'});
  assert.deepEqual(display.rows.map(row=>row.id),['prog','display']);
  assert.equal(display.totals.spend,65);
  assert.equal(reporting.getSummary().totals.spend,96);
});

test('overlapping detailed exports and monthly reports are never summed together', () => {
  reporting.clearReportingData();
  install([record('monthly', {spend:100}),record('detail', {spend:150,reportMetadata:{reportingSet:'detailed'}})]);
  assert.equal(reporting.getReportingState().reportingSet,'detailed');
  assert.equal(reporting.getSummary().totals.spend,150);
  reporting.selectReportSet('monthly');
  assert.equal(reporting.getSummary().totals.spend,100);
  reporting.selectReportSet('detailed');
  assert.equal(reporting.getSummary().rows.length,1);
  reporting.clearReportingData();
  assert.equal(reporting.REPORT_SETS.length,0);
  assert.throws(()=>reporting.selectReportSet('monthly'));
});
