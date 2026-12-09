/**
 * Reporting boundary between the illustrative dashboard and saved campaigns.
 * A saved total belongs to its complete reporting period: it is never prorated
 * into months or synthesized into daily or demographic observations.
 */
import * as demonstration from './dashboard-data.js';
import { getCampaigns } from './portal-service.js';

const PLATFORM_DEFINITIONS = Object.freeze([
  { id: 'meta', name: 'Meta', shortName: 'Meta', color: '#5C80F4' },
  { id: 'google_ads', name: 'Google Ads', shortName: 'Google Ads', color: '#E69D53' },
  { id: 'youtube', name: 'YouTube', shortName: 'YouTube', color: '#F06A7A' },
  { id: 'tiktok', name: 'TikTok', shortName: 'TikTok', color: '#58BCAA' },
  { id: 'linkedin', name: 'LinkedIn', shortName: 'LinkedIn', color: '#0A66C2' },
  { id: 'display', name: 'Display', shortName: 'Display', color: '#E69D53' },
]);
const CHANNEL_PLATFORMS = Object.freeze({ meta: 'meta', facebook: 'meta', instagram: 'meta', google_ads: 'google_ads', youtube: 'youtube', tiktok: 'tiktok', display: 'display', programmatic: 'display', programmatique: 'display', linkedin: 'linkedin' });
const METRICS = ['budget', 'impressions', 'clicks', 'spend', 'views', 'trueviews', 'interactions', 'leads'];
const MONEY_METRICS = new Set(['budget', 'spend']);
const MONTH_NAMES = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
let reportingState = { mode: 'loading', updatedAt: null };
let reportingGeneration = 0;
let savedPayload = null;
export let REPORT_SETS = Object.freeze([]);
let selectedReportSet = null;
let combinedLeadReports = Object.freeze([]);

export let PLATFORMS = Object.freeze([]);
export let CAMPAIGNS = Object.freeze([]);
export let PERIODS = Object.freeze([]);

const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;
const sumMetric = (rows, metric) => {
  if (rows.some(row => row[metric] === null)) return null;
  return MONEY_METRICS.has(metric)
    ? roundMoney(rows.reduce((sum, row) => sum + Math.round(row[metric] * 100), 0) / 100)
    : rows.reduce((sum, row) => sum + row[metric], 0);
};
const sumMoney = rows => sumMetric(rows, 'budget');
const clickThroughRate = metrics => metrics.impressions !== null && metrics.clicks !== null && metrics.impressions > 0
  ? metrics.clicks / metrics.impressions * 100 : null;
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validNumber = (value, integer = false) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 9e12 && (!integer || Number.isInteger(value));

function normalizeCampaign(record) {
  if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !record.id ||
      typeof record.name !== 'string' || !record.name.trim() || record.name.length > 160 ||
      !Object.hasOwn(CHANNEL_PLATFORMS, record.channel) || !['active', 'archived'].includes(record.status) ||
      !validDate(record.start) || !validDate(record.end) || record.start > record.end) {
    throw new Error('Une campagne enregistrée contient des données invalides.');
  }
  const normalized = { ...record, platform: CHANNEL_PLATFORMS[record.channel], source: 'manual' };
  for (const metric of METRICS) {
    const value = record[metric] ?? null;
    if (value !== null && !validNumber(value, !MONEY_METRICS.has(metric))) {
      throw new Error('Une campagne enregistrée contient des mesures invalides.');
    }
    normalized[metric] = value;
  }
  normalized.ctr = clickThroughRate(normalized);
  return Object.freeze(normalized);
}

function normalizeLeadReports(records, campaigns) {
  if (!Array.isArray(records)) throw new Error('La source des leads a renvoyé une réponse invalide.');
  const campaignsById = new Map(campaigns.map(campaign => [campaign.id, campaign]));
  const reportIds = new Set();
  const groupedCampaignIds = new Set();
  return Object.freeze(records.map(record => {
    if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !record.id ||
        typeof record.name !== 'string' || !record.name.trim() || record.name.length > 160 ||
        !validDate(record.start) || !validDate(record.end) || record.start > record.end ||
        !validNumber(record.leads, true) || !Array.isArray(record.campaignIds) || record.campaignIds.length < 2 ||
        record.campaignIds.some(id => typeof id !== 'string' || !id) ||
        new Set(record.campaignIds).size !== record.campaignIds.length ||
        (record.sourceName != null && (typeof record.sourceName !== 'string' || record.sourceName.length > 255))) {
      throw new Error('Un rapport de leads contient des données invalides.');
    }
    if (reportIds.has(record.id) || record.campaignIds.some(id => groupedCampaignIds.has(id))) {
      throw new Error('La source des leads contient des groupes en double.');
    }
    for (const id of record.campaignIds) {
      const campaign = campaignsById.get(id);
      if (!campaign || campaign.start !== record.start || campaign.end !== record.end) {
        throw new Error('Un rapport de leads ne correspond pas aux périodes de ses campagnes.');
      }
      groupedCampaignIds.add(id);
    }
    reportIds.add(record.id);
    return Object.freeze({ ...record, campaignIds: Object.freeze([...record.campaignIds]) });
  }));
}

function makePeriods(campaigns) {
  if (!campaigns.length) return Object.freeze([Object.freeze({ id: 'all', label: 'Toutes les périodes', start: null, end: null })]);
  const start = campaigns.reduce((date, campaign) => campaign.start < date ? campaign.start : date, campaigns[0].start);
  const end = campaigns.reduce((date, campaign) => campaign.end > date ? campaign.end : date, campaigns[0].end);
  const periods = [{ id: 'all', label: 'Toutes les périodes', start, end }];
  const reportedMonths = new Set();
  for (const campaign of campaigns) {
    const firstMonth = Number(campaign.start.slice(0, 4)) * 12 + Number(campaign.start.slice(5, 7)) - 1;
    const lastMonth = Number(campaign.end.slice(0, 4)) * 12 + Number(campaign.end.slice(5, 7)) - 1;
    for (let index = firstMonth; index <= lastMonth; index += 1) reportedMonths.add(index);
  }
  for (const index of [...reportedMonths].sort((a, b) => a - b)) {
    const year = Math.floor(index / 12);
    const monthIndex = index % 12;
    const id = `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}`;
    const monthEnd = new Date(`${id}-01T00:00:00Z`);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
    monthEnd.setUTCDate(0);
    periods.push({ id, label: `${MONTH_NAMES[monthIndex]} ${year}`, start: `${id}-01`, end: monthEnd.toISOString().slice(0, 10) });
  }
  return Object.freeze(periods.map(period => Object.freeze(period)));
}

/** Install an entire source atomically. Demonstration and manual data never mix. */
export function setReportingData(payload, { reportingSet = selectedReportSet } = {}) {
  if (!payload || !['demo', 'manual'].includes(payload.mode) || !Array.isArray(payload.campaigns)) {
    throw new Error('La source des campagnes a renvoyé une réponse invalide.');
  }
  if (payload.mode === 'demo') {
    PLATFORMS = demonstration.PLATFORMS;
    CAMPAIGNS = demonstration.CAMPAIGNS;
    PERIODS = demonstration.PERIODS;
    combinedLeadReports = Object.freeze([]);
  } else {
    const normalized = payload.campaigns.map(normalizeCampaign);
    if (new Set(normalized.map(campaign => campaign.id)).size !== normalized.length) {
      throw new Error('La source des campagnes contient des identifiants en double.');
    }
    const leadReports = normalizeLeadReports(payload.leadReports ?? [], normalized);
    const active = normalized.filter(campaign => campaign.status === 'active');
    const sets = [...new Set(active.map(campaign => campaign.reportMetadata?.reportingSet || 'monthly'))];
    const selected = sets.includes(reportingSet) ? reportingSet : sets.includes('detailed') ? 'detailed' : 'monthly';
    const campaigns = Object.freeze(active.filter(campaign => (campaign.reportMetadata?.reportingSet || 'monthly') === selected));
    selectedReportSet = selected;
    REPORT_SETS = Object.freeze(sets.map(id => Object.freeze({id, name:id === 'detailed' ? 'Résultats détaillés des plateformes' : 'Rapports mensuels'})));
    const periods = makePeriods(campaigns);
    const platforms = Object.freeze(PLATFORM_DEFINITIONS.map(platform => Object.freeze({
      ...platform,
      budget: sumMoney(campaigns.filter(campaign => campaign.platform === platform.id)),
    })));
    CAMPAIGNS = campaigns;
    PERIODS = periods;
    PLATFORMS = platforms;
    const selectedIds = new Set(campaigns.map(campaign => campaign.id));
    combinedLeadReports = Object.freeze(leadReports.filter(report => report.campaignIds.every(id => selectedIds.has(id))));
  }
  savedPayload = payload;
  if (payload.mode === 'demo') { REPORT_SETS = Object.freeze([]); selectedReportSet = null; }
  reportingGeneration += 1;
  reportingState = Object.freeze({ mode: payload.mode, updatedAt: payload.updatedAt ?? null, reportingSet:selectedReportSet });
  return getReportingState();
}

/** A failed refresh rejects; it never installs demonstration data as a fallback. */
export async function loadReportingData(loader = getCampaigns, { isCurrent = () => true } = {}) {
  const generation = ++reportingGeneration;
  const payload = await loader();
  if (generation !== reportingGeneration || !isCurrent()) {
    throw Object.assign(new Error('Cette actualisation a été annulée.'), { code: 'STALE_REPORTING_LOAD' });
  }
  return setReportingData(payload);
}

/** Remove protected data and invalidate every request started before this call. */
export function clearReportingData() {
  reportingGeneration += 1;
  savedPayload = null; selectedReportSet = null; REPORT_SETS = Object.freeze([]);
  PLATFORMS = Object.freeze([]);
  CAMPAIGNS = Object.freeze([]);
  PERIODS = Object.freeze([]);
  combinedLeadReports = Object.freeze([]);
  reportingState = Object.freeze({ mode: 'loading', updatedAt: null });
}

export function selectReportSet(id) {
  if (!savedPayload || !REPORT_SETS.some(set => set.id === id)) throw new Error('Rapport indisponible.');
  return setReportingData(savedPayload, {reportingSet:id});
}

export function getReportingState() {
  return { ...reportingState };
}

function aggregateMetrics(rows) {
  const metrics = {};
  for (const metric of METRICS) {
    // Missing values are unknown, not zero. Incomplete aggregates stay unknown.
    metrics[metric] = !rows.length && !['budget', 'impressions', 'clicks'].includes(metric)
      ? null : sumMetric(rows, metric);
  }
  metrics.ctr = clickThroughRate(metrics);
  return metrics;
}

function aggregateLeads(rows, leadReports) {
  if (!rows.length) return null;
  const coveredIds = new Set();
  let total = 0;
  for (const report of leadReports) {
    total += report.leads;
    report.campaignIds.forEach(id => coveredIds.add(id));
  }
  for (const row of rows) {
    if (coveredIds.has(row.id)) continue;
    if (row.leads === null) return null;
    total += row.leads;
  }
  return total;
}

export function getSummary({ period, platform = 'all', campaign = 'all' } = {}) {
  if (reportingState.mode === 'loading') throw new Error('Les campagnes ne sont pas encore chargées.');
  if (reportingState.mode === 'demo') {
    const result = demonstration.getSummary({ period, platform, campaign });
    return {
      ...result,
      totals: { ...result.totals, trueviews: null, interactions: null, leads: null, ctr: clickThroughRate(result.totals) },
      byPlatform: result.byPlatform.map(item => ({ ...item, trueviews: null, interactions: null, leads: null, ctr: clickThroughRate(item) })),
      leadReports: [],
      leadAllocationUnavailable: false,
      excludedPartialCount: 0,
      timelineUnavailable: false,
    };
  }
  const range = PERIODS.find(item => item.id === period) || PERIODS[0];
  const selected = CAMPAIGNS.filter(item =>
    (platform === 'all' || item.platform === platform) && (campaign === 'all' || item.id === campaign));
  const included = selected.filter(item => item.start >= range.start && item.end <= range.end);
  const excludedPartialCount = selected.filter(item =>
    item.start <= range.end && item.end >= range.start && (item.start < range.start || item.end > range.end)).length;
  const rows = included.map(item => ({ ...item, campaignId: item.id, date: item.end }));
  const includedIds = new Set(rows.map(row => row.id));
  const rowsById = new Map(rows.map(row => [row.id, row]));
  const leadReports = combinedLeadReports.filter(report =>
    report.start >= range.start && report.end <= range.end &&
    report.campaignIds.every(id => includedIds.has(id) && rowsById.get(id).leads === null));
  const usableReportIds = new Set(leadReports.map(report => report.id));
  const leadAllocationUnavailable = combinedLeadReports.some(report =>
    !usableReportIds.has(report.id) && report.campaignIds.some(id => rowsById.has(id) && rowsById.get(id).leads === null));
  const totals = { ...aggregateMetrics(rows), activeCampaigns: rows.length };
  // The combined fallback is eligible only when every component is present and
  // none has attributed leads. Explicit channel values always remain usable.
  totals.leads = aggregateLeads(rows, leadReports);
  const byPlatform = PLATFORMS.filter(item => rows.some(row => row.platform === item.id)).map(item => {
    const platformRows = rows.filter(row => row.platform === item.id);
    return { ...item, ...aggregateMetrics(platformRows), budget: sumMoney(platformRows), campaignCount: platformRows.length };
  });
  const timelineUnavailable = rows.some(row => row.start !== row.end);
  const dailyRows = new Map();
  if (!timelineUnavailable) {
    for (const row of rows) {
      if (!dailyRows.has(row.date)) dailyRows.set(row.date, []);
      dailyRows.get(row.date).push(row);
    }
  }
  const timeline = [...dailyRows].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => ({ date, ...aggregateMetrics(day) }));
  return { rows, totals, byPlatform, timeline, budget: sumMoney(rows), leadReports, leadAllocationUnavailable, excludedPartialCount, timelineUnavailable };
}

export function getAudience(options = {}) {
  if (reportingState.mode === 'loading') throw new Error('Les campagnes ne sont pas encore chargées.');
  if (reportingState.mode === 'demo') return demonstration.getAudience(options);
  return { total: null, cities: [], gender: [], ages: [] };
}
