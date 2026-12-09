import { REPORT_SETS, selectReportSet, PLATFORMS, CAMPAIGNS, PERIODS, getSummary, getAudience, loadReportingData, getReportingState, clearReportingData } from './reporting-data.js';
import { renderTrend, renderAudience } from './dashboard-charts.js';
import { getPortalMode, signOut, onSessionChange, requireAccess } from './portal-service.js';
import { REPORTING_CURRENCY, formatMoney } from './reporting-format.js';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('fr-FR', { notation:'compact', maximumFractionDigits:2 });
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const icons = {meta:'∞',google_ads:'G',youtube:'▶',tiktok:'♪',display:'▣',linkedin:'in'};
const channelLabels={meta:'Meta · total du canal',facebook:'Facebook',instagram:'Instagram',google_ads:'Google Ads',youtube:'YouTube',tiktok:'TikTok',display:'Display',linkedin:'LinkedIn'};
const channelNames = {meta:'Meta',google_ads:'Google Ads',youtube:'YouTube',tiktok:'TikTok',influence:'Influence',display:'Display',linkedin:'LinkedIn',sms:'SMS',whatsapp:'WhatsApp',email:'Emailing'};
const metricNames = {impressions:'Impressions',clicks:'Clics',spend:'Dépenses'};
const state = {view:'overview',period:'oct',platform:'all',campaign:'all',trend:'impressions',audience:'impressions'};
let summary, audience, resizeTimer, exportUrl, loading=null, initialized=false;
let accessGeneration=0, loggingOut=false;
const manual = () => getReportingState().mode==='manual';
const inactive = () => ['influence','sms','whatsapp','email'].includes(state.view)||(state.view==='display'&&!manual());
const query = () => ({period:state.period,platform:state.platform,campaign:state.campaign});
const pct = (part,total) => total ? `${percent.format(part/total*100)} %` : '—';
const ctrValue = (clicks,impressions) => Number.isFinite(clicks)&&clicks>=0&&Number.isFinite(impressions)&&impressions>0 ? clicks/impressions*100 : null;
const ctr = (clicks,impressions) => {const value=ctrValue(clicks,impressions);return value==null?'—':`${percent.format(value)} %`;};
const value = (amount,format=number) => amount==null?'—':format.format(amount);
const money = formatMoney;
const costPerLead = (spend,leads) => Number.isFinite(spend)&&spend>=0&&Number.isFinite(leads)&&leads>0?spend/leads:null;
const date = input => new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'short',year:'numeric'}).format(new Date(`${input}T12:00:00`));
const reportingPeriod = campaign => campaign.start?.slice(0,7)===campaign.end?.slice(0,7)?new Intl.DateTimeFormat('fr-FR',{month:'short',year:'numeric'}).format(new Date(`${campaign.start}T12:00:00`)):`${date(campaign.start)} – ${date(campaign.end)}`;
const arrow = '<svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg>';

function openDialog(title,content) {
  $('dialog-title').textContent=title;
  $('dialog-content').innerHTML=content;
  $('dashboard-dialog').showModal();
}
function closeNav() {
  $('sidebar').classList.remove('open');
  $('nav-backdrop').hidden=true;
  $('open-nav').setAttribute('aria-expanded','false');
  if(innerWidth<=760) $('sidebar').inert=true;
}
function updateNavAccessibility() {
  $('sidebar').inert=innerWidth<=760&&!$('sidebar').classList.contains('open');
}
function setView(view) {
  state.view=['overview','campaigns',...Object.keys(channelNames)].includes(view)?view:'overview';
  state.platform=channelNames[state.view]?state.view:'all';
  state.campaign='all';
  closeNav();
  render();
  window.scrollTo({top:0,behavior:'instant'});
}

function renderFilters() {
  $('report-set-wrap').hidden=!manual()||REPORT_SETS.length<2;
  $('report-set-filter').innerHTML=REPORT_SETS.map(set=>`<option value="${esc(set.id)}">${esc(set.name)}</option>`).join('');
  $('report-set-filter').value=getReportingState().reportingSet||'';
  const selectedPlatform=state.platform;
  const choices=[{id:'all',name:'Toutes les plateformes'},...PLATFORMS];
  if(inactive()&&!choices.some(p=>p.id===state.view)) choices.push({id:state.view,name:channelNames[state.view]});
  $('platform-filter').innerHTML=choices.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
  $('platform-filter').value=selectedPlatform;
  $('platform-filter').disabled=Boolean(channelNames[state.view]);
  const campaigns=CAMPAIGNS.filter(c=>state.platform==='all'||c.platform===state.platform);
  const optionLabels=campaigns.map(c=>manual()?`${c.name} · ${channelLabels[c.channel]||channelNames[c.platform]} · ${reportingPeriod(c)}`:c.name);
  $('campaign-filter').innerHTML='<option value="all">Toutes les campagnes</option>'+campaigns.map((c,i)=>{
    const label=optionLabels[i];
    const distinctLabel=optionLabels.filter(other=>other===label).length>1?`${label} · ${c.id}`:label;
    return `<option value="${esc(c.id)}">${esc(distinctLabel)}</option>`;
  }).join('');
  $('campaign-filter').value=state.campaign;
  $('campaign-filter').disabled=inactive();
  $('period-filter').innerHTML=PERIODS.map(p=>`<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
  $('period-filter').value=state.period;
}
function renderKpis() {
  const t=summary.totals;
  const showLeads=manual()&&(t.leads!=null||summary.leadReports?.length||summary.leadAllocationUnavailable);
  $('primary-kpi-label').textContent=showLeads?'Leads rapportés':'Impressions';
  $('kpi-impressions').textContent=value(showLeads?t.leads:t.impressions);
  $('primary-kpi-caption').textContent=showLeads?(summary.leadAllocationUnavailable?'Répartition par canal non fournie':summary.leadReports?.length?'Totaux des rapports sélectionnés':'Totaux renseignés par canal'):'Diffusions sur vos canaux';
  $('secondary-kpi-label').textContent=showLeads?'Coût par lead rapporté':'Clics';
  $('kpi-clicks').textContent=value(showLeads?costPerLead(t.spend,t.leads):t.clicks,showLeads?decimal:number);
  $('secondary-kpi-caption').hidden=Boolean(showLeads);
  $('secondary-cpl-caption').hidden=!showLeads;
  $('secondary-cpl-caption').textContent=summary.leadAllocationUnavailable?'Leads par canal non fournis':summary.leadReports?.length?'Dépenses ÷ leads du rapport':'Dépenses ÷ leads du canal';
  $('secondary-kpi-tag').textContent=showLeads?REPORTING_CURRENCY:'Engagement';
  $('secondary-kpi-tag').classList.toggle('currency-unit', Boolean(showLeads));
  $('kpi-spend').textContent=value(t.spend,decimal);
  $('kpi-ctr').textContent=summary.rows.length?ctr(t.clicks,t.impressions):'—';
  $('kpi-budget').textContent=manual()?(summary.budget==null?'Budget prévu non renseigné':`${money(summary.budget)} de budget prévu`):`${money(summary.budget)} prévus au trimestre`;
  $('kpi-active-label').textContent=manual()?'Lignes de reporting':'Campagnes actives · démo';
  $('kpi-active').textContent=number.format(t.activeCampaigns).padStart(2,'0');
  $('kpi-active-caption').textContent=`Sur ${summary.byPlatform.length} plateforme${summary.byPlatform.length>1?'s':''}`;
  // This miniature follows the same selected data as the full chart.
  const timeline=showLeads||summary.timeline.some(row=>row.impressions==null)?[]:summary.timeline;
  const points=timeline.map((r,i,rows)=>`${i/(Math.max(1,rows.length-1))*76+1},${22-r.impressions/Math.max(1,...rows.map(x=>x.impressions))*20}`).join(' ');
  document.querySelector('.sparkline').innerHTML=`<polyline points="${points}"/>`;
}
function renderBudget() {
  const colors=['#7635ef','#a776ef','#ddc8fc','#9975b2'];
  const useSpend=manual()&&summary.budget==null&&summary.totals.spend!=null;
  const metric=useSpend?'spend':'budget';
  const total=useSpend?summary.totals.spend:summary.budget;
  document.querySelector('.budget-panel h2').textContent=useSpend?'Répartition des dépenses':'Répartition du budget prévu';
  $('total-budget').textContent=value(total,decimal);
  $('budget-stacked').innerHTML=summary.byPlatform.map((p,i)=>`<span style="width:${total>0&&p[metric]!=null?p[metric]/total*100:0}%;background:${colors[i%colors.length]}"></span>`).join('');
  $('budget-legend').innerHTML=summary.byPlatform.map((p,i)=>`<div class="budget-legend"><span><i style="background:${colors[i%colors.length]}"></i>${esc(p.shortName)}</span><strong>${money(p[metric])}<small>${total>0&&p[metric]!=null?number.format(p[metric]/total*100)+' %':'—'}</small></strong></div>`).join('');
  $('budget-spend').textContent=money(summary.totals.spend);
  document.querySelector('.budget-panel .panel-heading p').textContent=manual()?(useSpend?'Dépenses réelles sur les périodes sélectionnées':'Budgets prévus des campagnes sélectionnées'):'Enveloppe média · Oct.–Déc. 2026';
  document.querySelector('.budget-total>span').textContent=`${REPORTING_CURRENCY} ${useSpend?'dépensés':manual()?'prévus':'HT prévus'}`;
  document.querySelector('.budget-note').textContent=manual()?(useSpend?'Les budgets prévus ne sont pas renseignés. Les montants affichés sont les dépenses réelles.':'« — » : montant non renseigné. Les budgets prévus sont distincts des dépenses réelles.'):'Hors influence et frais de gestion.';
}
function renderCharts() {
  const range=PERIODS.find(p=>p.id===state.period);
  $('trend-subtitle').textContent=`${range.label} · ${manual()?'résultats renseignés':'résultats simulés'}`;
  $('trend-total').textContent=state.trend==='spend'?money(summary.totals.spend):value(summary.totals[state.trend]);
  $('trend-measure').textContent=metricNames[state.trend];
  document.querySelectorAll('[data-trend]').forEach(b=>{
    b.classList.toggle('selected',b.dataset.trend===state.trend);
    b.setAttribute('aria-pressed',String(b.dataset.trend===state.trend));
  });
  const missingMetric=summary.timeline.some(row=>row[state.trend]==null);
  renderTrend($('trend-chart'),missingMetric?[]:summary.timeline,state.trend);
  if(manual()&&(summary.timelineUnavailable||missingMetric)) {
    $('trend-chart').innerHTML=`<div class="chart-empty"><span class="chart-empty-symbol" aria-hidden="true"><i></i><i></i><i></i><i></i></span><strong>${summary.timelineUnavailable?'Détail quotidien non renseigné':`${metricNames[state.trend]} non renseignés`}</strong><p>${summary.timelineUnavailable?'Les chiffres fournis sont des totaux sur une période. Une courbe nécessite les résultats jour par jour.':'Renseignez cette mesure pour afficher son évolution.'}</p></div>`;
  }
  renderAudience($('audience-charts'),audience,{metric:state.audience});
  document.querySelector('.audience-footnote').textContent=manual()?'Les répartitions par ville, sexe et âge ne sont pas disponibles dans les totaux saisis. Elles apparaîtront lorsqu’une source fournira ces informations.':'Répartitions simulées de la mesure sélectionnée, pas de visiteurs uniques. Chaque dimension comprend les données non renseignées.';
}
function platformCell(platform,name,subtitle='') {
  return `<div class="platform-cell"><span class="platform-badge ${platform}">${icons[platform]||'·'}</span><span>${esc(name)}${subtitle?`<small class="platform-sub">${esc(subtitle)}</small>`:''}</span></div>`;
}
function renderTable() {
  const isCampaigns=state.view!=='overview';
  const empty=inactive()||!summary.rows.length;
  $('empty-state').hidden=!empty;
  $('table-note').hidden=empty;
  $('show-campaigns').hidden=isCampaigns;
  $('results-title').textContent=state.view==='influence'?'Liste des influenceurs':state.view==='campaigns'?'Toutes les campagnes':channelNames[state.view]?`Campagnes ${channelNames[state.view]}`:'Performances par plateforme';
  $('results-description').textContent=empty?'Aucun résultat sur la sélection actuelle.':manual()?'Résultats cumulés sur les périodes renseignées. « — » : donnée non renseignée.':'Le détail de vos résultats sur la période sélectionnée.';
  $('results-table').querySelector('caption').textContent=state.view==='influence'?'Liste des influenceurs SONARGES':`Résultats ${manual()?'renseignés':'de démonstration'} pour les filtres sélectionnés`;
  $('empty-state').querySelector('h3').textContent=state.view==='influence'?'Aucun influenceur pour le moment':'Aucune campagne renseignée';
  if(empty) {
    const headers=state.view==='influence'?['Influenceur','Plateforme','Campagne','Contenus','Statut']:['sms','whatsapp','email'].includes(state.view)?['Campagne','Période','Statut','Envois','Délivrés',...(state.view==='email'?['Ouvertures']:[]),'Clics']:['Campagne','Période',`Budget prévu ${REPORTING_CURRENCY}`,'Dépenses réelles','Leads par canal','Impressions','Clics','CTR','Vues vidéo','TrueViews','Interactions'];
    $('results-head').innerHTML=`<tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr>`;
    $('results-body').innerHTML='';
    $('empty-description').textContent=state.view==='influence'?'Les influenceurs et leurs collaborations avec SONARGES apparaîtront ici lorsqu’ils seront ajoutés.':summary.excludedPartialCount?'Sélectionnez « Toutes les périodes » pour consulter les totaux des campagnes qui couvrent plusieurs mois.':`Vos campagnes ${channelNames[state.view]||''} apparaîtront ici lorsqu’elles seront ajoutées et comprises dans la période sélectionnée.`;
    return;
  }
  const headers=[isCampaigns?'Campagne':'Plateforme','Statut',manual()?`Budget prévu ${REPORTING_CURRENCY}`:'Budget trimestre','Dépenses',...(manual()?['Leads par canal']:[]),'Impressions','Vues vidéo','Clics','CTR',...(manual()?['TrueViews','Interactions']:[]),''];
  $('results-head').innerHTML=`<tr>${headers.map((h,i)=>`<th scope="col"${i>1&&i<headers.length-1?' class="numeric"':''}>${h||'<span class="sr-only">Détails</span>'}</th>`).join('')}</tr>`;
  const selectedIds=new Set(summary.rows.map(r=>r.campaignId));
  const records=isCampaigns?CAMPAIGNS.filter(c=>selectedIds.has(c.id)).map(c=>({...getSummary({...query(),campaign:c.id}).byPlatform[0],campaign:c})):summary.byPlatform;
  $('results-body').innerHTML=records.map(p=>`<tr><td>${platformCell(p.id,p.campaign?p.campaign.name:p.shortName,p.campaign?`${channelLabels[p.campaign.channel]||p.shortName} · ${date(p.campaign.start)} – ${date(p.campaign.end)}`:p.id==='meta'?'Total du canal Meta':p.name)}</td><td><span class="status-pill"><i></i>${manual()?'Renseignée':'Active · démo'}</span></td><td class="numeric">${money(p.budget)}</td><td class="numeric">${money(p.spend)}</td>${manual()?`<td class="numeric">${value(p.leads)}</td>`:''}<td class="numeric">${value(p.impressions)}</td><td class="numeric">${value(p.views)}</td><td class="numeric">${value(p.clicks)}</td><td class="numeric">${ctr(p.clicks,p.impressions)}</td>${manual()?`<td class="numeric">${value(p.trueviews)}</td><td class="numeric">${value(p.interactions)}</td>`:''}<td><button class="row-button" data-detail="${p.campaign?p.campaign.id:p.id}" aria-label="Voir les détails de ${esc(p.campaign?p.campaign.name:p.shortName)}">${arrow}</button></td></tr>`).join('');
}
function leadBasis(report) {
  const channels=[...new Set((report.campaignIds||[]).map(id=>CAMPAIGNS.find(c=>c.id===id)?.platform).filter(Boolean))];
  return channels.map(id=>channelNames[id]||id).join(' + ')||'Tous canaux du rapport';
}
function leadReportSpend(report) {
  const ids=new Set(report.campaignIds||[]);
  const rows=summary.rows.filter(row=>ids.has(row.campaignId));
  if(!ids.size||![...ids].every(id=>rows.some(row=>row.campaignId===id))||rows.some(row=>!Number.isFinite(row.spend)||row.spend<0))return null;
  return rows.reduce((total,row)=>total+row.spend,0);
}
function renderLeads() {
  const reports=summary.leadReports||[];
  const unavailable=summary.leadAllocationUnavailable;
  $('lead-reports-panel').hidden=!manual()||inactive()||(!reports.length&&!unavailable);
  $('lead-reports-description').textContent=unavailable?'Les rapports donnent un total Meta + Google Ads. La répartition par canal n’est pas fournie. Sélectionnez tous les canaux pour consulter ces totaux.':'Totaux des rapports, comptés une seule fois pour chaque programme et période.';
  $('lead-reports-table').hidden=!reports.length;
  $('lead-reports-body').innerHTML=reports.map(report=>{
    const spend=leadReportSpend(report);
    return `<tr><td>${esc(report.name)}</td><td>${date(report.start)}<small>au ${date(report.end)}</small></td><td class="numeric">${value(report.leads)}</td><td class="numeric">${money(spend)}</td><td class="numeric">${money(costPerLead(spend,report.leads))}</td><td>${esc(leadBasis(report))}<small>Total combiné · sans répartition par canal</small></td></tr>`;
  }).join('');
}
function renderInsight() {
  const firstCity=[...audience.cities].sort((a,b)=>b.value-a.value)[0];
  const topChannel=[...summary.byPlatform].sort((a,b)=>b.impressions-a.impressions)[0];
  document.querySelector('.insight-heading>div>span').textContent=manual()?'LECTURE DES RÉSULTATS RENSEIGNÉS':'LECTURE DES DONNÉES DE DÉMONSTRATION';
  if(manual()) {
    const t=summary.totals;
    const parts=[];
    if(t.spend!=null)parts.push(`Les dépenses réelles atteignent <strong>${money(t.spend)}</strong> sur les périodes sélectionnées.`);
    if(t.leads!=null)parts.push(`<strong>${value(t.leads)} leads</strong> sont rapportés.${summary.leadReports?.length?' Les rapports combinés sont détaillés ci-dessous, sans attribution par canal.':''}`);
    if(summary.leadAllocationUnavailable)parts.push('Les leads sont fournis pour Meta et Google Ads combinés ; leur répartition par canal n’est pas disponible.');
    if(t.impressions!=null)parts.push(`<strong>${value(t.impressions)} impressions</strong> sont renseignées. Le CTR global est de <strong>${ctr(t.clicks,t.impressions)}</strong>.`);
    else if(summary.rows.length)parts.push(t.clicks==null?'Les impressions et les clics ne sont pas renseignés ; le CTR reste indisponible.':'Les impressions ne sont pas renseignées ; le CTR reste indisponible.');
    $('insight-text').innerHTML=parts.length?parts.join(' '):'Aucun résultat renseigné sur cette sélection.';
    return;
  }
  if(!firstCity||!topChannel)return;
  $('insight-text').innerHTML=`Dans cet exemple, <strong>${esc(topChannel.shortName)}</strong> génère le plus d’impressions sur la sélection. <strong>${esc(firstCity.label)}</strong> représente ${pct(firstCity.value,audience.total)} des ${state.audience==='clicks'?'clics':'impressions'}. Les analyses de votre équipe accompagneront vos résultats réels.`;
}
function render() {
  summary=getSummary(query());
  audience=getAudience({...query(),metric:state.audience});
  renderFilters();
  document.querySelector('.nav-count').textContent=CAMPAIGNS.length;
  document.querySelector('.demo-pill').innerHTML=`<i></i>${manual()?'Données renseignées':'Démonstration'}`;
  document.querySelector('.source-indicator').innerHTML=`<i></i>Source : ${manual()?'résultats renseignés':'démonstration'}`;
  document.querySelector('.live-label').innerHTML=`<i></i>${manual()?'Renseignées':'Simulation'}`;
  $('period-notice').hidden=!summary.excludedPartialCount;
  $('period-notice').textContent=`${summary.excludedPartialCount} campagne${summary.excludedPartialCount>1?'s couvrent':' couvre'} une période plus large que ce mois. Pour consulter ${summary.excludedPartialCount>1?'leurs résultats':'ses résultats'}, choisissez « Toutes les périodes ».`;
  document.querySelectorAll('[data-view]').forEach(a=>{
    const selected=a.dataset.view===state.view;a.classList.toggle('active',selected);
    if(selected)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  const title=state.view==='overview'?'Vue d’ensemble':state.view==='campaigns'?'Toutes les campagnes':channelNames[state.view];
  $('page-title').innerHTML=`${esc(title)}<span class="title-dot">.</span>`;
  $('page-description').textContent=state.view==='influence'?'Le suivi de vos collaborations SONARGES.':state.view==='overview'?'Vos campagnes, en un coup d’œil.':state.view==='campaigns'?'Toutes vos activations SONARGES, au même endroit.':`Le suivi de vos campagnes SONARGES sur ${channelNames[state.view]}.`;
  document.title=`${title} · Richmedia × SONARGES`;
  $('overview-content').hidden=inactive()||state.view==='campaigns';
  $('kpi-grid').hidden=inactive();
  $('bottom-content').hidden=inactive()||state.view==='campaigns';
  const resultsPanel=$('results-table').closest('.results-panel');
  const resultsPosition=['meta','google_ads','tiktok','youtube'].includes(state.view)?$('kpi-grid'):$('bottom-content');
  if(resultsPanel.nextElementSibling!==resultsPosition)resultsPosition.before(resultsPanel);
  renderKpis();renderBudget();renderTable();renderLeads();
  if(!$('overview-content').hidden){renderCharts();renderInsight();}
  $('announcement').textContent=`${title}. ${PERIODS.find(p=>p.id===state.period).label}. ${inactive()?'Aucune campagne.':`${value(summary.totals.impressions)} impressions ${manual()?'renseignées':'de démonstration'}. ${summary.totals.leads!=null?`${value(summary.totals.leads)} leads rapportés.`:''}`}`;
}
function detailSourceMetrics(campaign) {
  const metrics=campaign?.reportMetadata?.metrics||{};
  return Object.entries({reach:'Couverture rapportée',linkClicks:'Clics sur un lien',allClicks:'Clics (tous)',landingPageViews:'Vues de page de destination',platformResults:'Résultats déclarés par la plateforme',conversions:'Conversions plateforme',frequency:'Répétition'}).filter(([key])=>Number.isFinite(metrics[key])).map(([key,label])=>[label,value(metrics[key],['frequency','conversions'].includes(key)?decimal:number)]);
}
function detailSourceNote(campaign) {
  const source=campaign?.reportMetadata;
  if(!source)return '';
  const breakdown=Array.isArray(source.breakdown)?`<h3>Détail des campagnes du compte</h3><div class="table-scroll"><table><thead><tr><th>Campagne</th><th>Impressions</th><th>Interactions</th><th>Nature</th></tr></thead><tbody>${source.breakdown.map(row=>`<tr><td>${esc(row.name)}</td><td>${value(row.impressions)}</td><td>${value(row.interactions)}</td><td>${esc(row.type)}</td></tr>`).join('')}</tbody></table></div>`:'';
  return `<p><strong>Source :</strong> ${esc(source.sourceName||'Rapport fourni')}${source.note?`<br>${esc(source.note)}`:''}</p>${breakdown}`;
}
function showDetail(id) {
  const campaign=CAMPAIGNS.find(c=>c.id===id);
  const p=PLATFORMS.find(p=>p.id===(campaign?.platform||id));
  if(!p)return;
  const data=getSummary({...query(),platform:p.id,campaign:campaign?.id||state.campaign}).totals;
  const range=PERIODS.find(r=>r.id===state.period);
  if(manual()) {
    const selection=getSummary({...query(),platform:p.id,campaign:campaign?.id||state.campaign});
    openDialog(campaign?.name||p.name,`<p><strong>Résultats renseignés · ${esc(campaign?channelLabels[campaign.channel]:p.name)}</strong><br>${campaign?`${date(campaign.start)} – ${date(campaign.end)}`:esc(range.label)}</p><div class="detail-grid">${[['Leads par canal',value(data.leads)],['Impressions',value(data.impressions)],['Clics',value(data.clicks)],['CTR',ctr(data.clicks,data.impressions)],['Budget prévu',money(selection.budget)],['Dépenses réelles',money(data.spend)],['Vues de vidéos',value(data.views)],['TrueViews',value(data.trueviews)],['Interactions',value(data.interactions)],['CPC (clics renseignés)',data.spend!=null&&data.clicks>0?money(data.spend/data.clicks):'—'],['CPM',data.spend!=null&&data.impressions>0?money(data.spend/data.impressions*1000):'—'],...detailSourceMetrics(campaign)].map(([label,amount])=>`<div><small>${label}</small><strong>${amount}</strong></div>`).join('')}</div>${detailSourceNote(campaign)}<p>Totaux cumulés sur les périodes renseignées. « — » signifie que la donnée n’a pas été renseignée.${selection.leadAllocationUnavailable?' Les leads du rapport sont un total Meta + Google Ads, sans répartition par canal.':''}</p>`);
    return;
  }
  openDialog(campaign?.name||p.name,`<p><strong>Données de démonstration · ${esc(range.label)}</strong><br>Les résultats ci-dessous sont fictifs.</p><div class="detail-grid"><div><small>Impressions</small><strong>${value(data.impressions,compact)}</strong></div><div><small>Vues vidéo · ${esc(p.shortName)}</small><strong>${value(data.views,compact)}</strong></div><div><small>Dépenses simulées</small><strong>${money(data.spend)}</strong></div><div><small>Clics</small><strong>${value(data.clicks)}</strong></div></div><p>Budget prévu au plan média pour ce canal : <strong>${money(p.budget)} HT</strong> sur octobre–décembre 2026.<br>CPM simulé : ${data.impressions?money(data.spend/data.impressions*1000):'—'} · CTR : ${ctr(data.clicks,data.impressions)}.</p><p>La portée unique et les placements Facebook / Instagram seront affichés lorsqu’une source permettra de les mesurer séparément.</p>`);
}
function exportReport() {
  const range=PERIODS.find(p=>p.id===state.period);
  const records=[['Type','Période','Plateforme','Campagne','Date','Dimension','Catégorie','Mesure','Valeur','Unité','Source']];
  summary.rows.forEach(r=>{
    const campaign=CAMPAIGNS.find(c=>c.id===r.campaignId);
    for(const metric of ['impressions','clicks','views','spend',...(manual()?['trueviews','interactions','leads','ctr']:[])])records.push(['Résultat',manual()?`${r.start} / ${r.end}`:range.label,channelLabels[r.channel]||channelNames[r.platform],campaign.name,manual()?'':r.date,'','',metric==='leads'?'leads_par_canal':metric,(metric==='ctr'?ctrValue(r.clicks,r.impressions):r[metric])??'—',metric==='spend'?REPORTING_CURRENCY:metric==='ctr'?'%':'nombre',manual()?(r.reportMetadata?.sourceName||'Résultats renseignés — cumul sur la période'):'DÉMONSTRATION — fictif']);
    if(manual()){
      for(const [key,amount] of Object.entries(r.reportMetadata?.metrics||{}))if(Number.isFinite(amount))records.push(['Résultat',`${r.start} / ${r.end}`,channelLabels[r.channel],campaign.name,'','','',key,amount,key==='frequency'?'ratio':'nombre',r.reportMetadata?.sourceName||'Rapport fourni']);
      for(const [key,amount] of [['cpc',r.spend!=null&&r.clicks>0?r.spend/r.clicks:null],['cpm',r.spend!=null&&r.impressions>0?r.spend/r.impressions*1000:null]])records.push(['Résultat',`${r.start} / ${r.end}`,channelLabels[r.channel],campaign.name,'','','',key,amount??'—',REPORTING_CURRENCY,'Calculé à partir des résultats du rapport']);
    }
  });
  if(manual()) {
    summary.rows.forEach(r=>records.push(['Budget prévu',`${r.start} / ${r.end}`,channelLabels[r.channel],CAMPAIGNS.find(c=>c.id===r.campaignId).name,'','','','Budget prévu',r.budget??'—',REPORTING_CURRENCY,'Résultats renseignés']));
    (summary.leadReports||[]).forEach(report=>{
      const spend=leadReportSpend(report), basis=leadBasis(report), period=`${report.start} / ${report.end}`;
      records.push(['Leads combinés',period,basis,report.name,'','','','leads_total_combine',report.leads??'—','nombre',report.sourceName||'Rapport fourni — total sans répartition par canal']);
      records.push(['Dépenses combinées',period,basis,report.name,'','','','depenses_combinees',spend??'—',REPORTING_CURRENCY,'Somme des dépenses des canaux du rapport']);
      records.push(['Coût par lead rapporté',period,basis,report.name,'','','','cout_par_lead_rapporte',costPerLead(spend,report.leads)??'—',REPORTING_CURRENCY,'Dépenses combinées ÷ leads rapportés']);
    });
  }
  else summary.byPlatform.forEach(p=>records.push(['Budget prévu','Octobre–Décembre 2026',p.name,'','','','','Budget trimestre',p.budget,`${REPORTING_CURRENCY} HT`,'Plan média fourni']));
  const effectiveCampaign=CAMPAIGNS.find(c=>c.id===state.campaign);
  const audiencePlatform=summary.byPlatform.length===1?summary.byPlatform[0].name:'Tous les canaux';
  if(summary.rows.length)for(const [key,label]of [['cities','Ville'],['gender','Sexe'],['ages','Âge']])audience[key].forEach(r=>records.push(['Audience',range.label,audiencePlatform,effectiveCampaign?.name||'Toutes les campagnes','',label,r.label,state.audience,r.value,'nombre','DÉMONSTRATION — fictif']));
  if(!summary.rows.length)records.push(['Aucune campagne',range.label,channelNames[state.view]||'','','','','','','','','Aucun résultat renseigné']);
  const csv='\uFEFF'+records.map(r=>r.map(v=>`"${(typeof v==='string'&&/^[\s]*[=+@-]/.test(v)?"'"+v:String(v??'')).replace(/"/g,'""')}"`).join(';')).join('\r\n');
  if(exportUrl)URL.revokeObjectURL(exportUrl);
  exportUrl=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const filename=`Richmedia-SONARGES-${manual()?'SAISIE':'DEMONSTRATION'}-${state.view}-${state.period}.csv`;
  openDialog('Votre rapport est prêt.',`<p><strong>${esc(range.label)} · ${esc(audiencePlatform)}</strong></p><p>${manual()?'Le fichier reprend les totaux cumulés, les périodes, les budgets prévus et les dépenses réelles. « — » indique une donnée non renseignée. Les leads combinés figurent sur des lignes distinctes et ne sont pas attribués à un canal.':'Le fichier reprend les résultats quotidiens, le budget prévu et les répartitions d’audience. Les résultats fictifs sont identifiés.'}</p><a class="download-link" href="${exportUrl}" download="${filename}">Télécharger le rapport CSV ${arrow}</a>`);
  $('announcement').textContent='Rapport CSV préparé pour les filtres sélectionnés.';
}

$('report-set-filter').addEventListener('change',e=>{selectReportSet(e.target.value);state.period='all';state.campaign='all';render();});
$('period-filter').addEventListener('change',e=>{state.period=e.target.value;render();});
$('platform-filter').addEventListener('change',e=>{state.platform=e.target.value;state.campaign='all';render();});
$('campaign-filter').addEventListener('change',e=>{state.campaign=e.target.value;render();});
$('audience-metric').addEventListener('change',e=>{state.audience=e.target.value;render();});
document.querySelectorAll('[data-trend]').forEach(button=>button.addEventListener('click',()=>{state.trend=button.dataset.trend;renderCharts();}));
$('results-body').addEventListener('click',e=>{const button=e.target.closest('[data-detail]');if(button)showDetail(button.dataset.detail);});
$('show-campaigns').addEventListener('click',()=>{location.hash='campaigns';});
$('back-overview').addEventListener('click',()=>{location.hash='overview';});
$('export-report').addEventListener('click',exportReport);
const about=()=>openDialog('Vos données de campagne.',manual()?`<p>Les résultats affichés proviennent des <strong>rapports fournis et des saisies de l’équipe Richmedia</strong>.</p><ul><li>Chaque campagne contient un total cumulé sur la période indiquée. Une mise à jour remplace le total précédent.</li><li>Un filtre mensuel retient seulement les campagnes dont toute la période de saisie est comprise dans ce mois.</li><li>Les champs inconnus apparaissent avec « — ». Un total incomplet reste non renseigné.</li><li>Les montants sont en MAD. Le budget prévu est distinct des dépenses réelles.</li><li>Les leads combinés des rapports sont comptés une seule fois, sans attribution par canal ni mesure de personnes uniques.</li><li>Les courbes quotidiennes et profils d’audience nécessitent des données détaillées.</li></ul><p>Les connexions aux plateformes publicitaires ne sont pas encore actives.</p>`:`<p>Cet espace présente le suivi de campagne <strong>Richmedia pour SONARGES</strong>.</p><ul><li>Les résultats et profils actuels sont simulés.</li><li>Les budgets et résultats sont des exemples de démonstration, à remplacer par les données SONARGES.</li><li>La première campagne enregistrée par l’équipe remplacera ce jeu de démonstration.</li></ul><p>Les connexions aux plateformes publicitaires ne sont pas encore actives.</p>`);
$('help-button').addEventListener('click',about);
$('contact-agency').addEventListener('click',()=>openDialog('Votre équipe Richmedia.',`<p>Pour échanger sur votre campagne ou votre accès, contactez votre interlocuteur Richmedia.</p><p><a href="mailto:contact@richmedia.ma">contact@richmedia.ma</a></p><p>Ce lien ouvre votre messagerie. Aucun message n’est envoyé automatiquement.</p>`));
$('view-creative').addEventListener('click',()=>openDialog('L’identité SONARGES.',`<p>Logo fourni pour votre espace de suivi de campagnes.</p><img src="assets/sonarges-logo.png" alt="Logo SONARGES">`));
$('close-dialog').addEventListener('click',()=>$('dashboard-dialog').close());$('dialog-done').addEventListener('click',()=>$('dashboard-dialog').close());
$('dashboard-dialog').addEventListener('click',e=>{const r=$('dashboard-dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('dashboard-dialog').close();});
$('open-nav').addEventListener('click',()=>{$('sidebar').inert=false;$('sidebar').classList.add('open');$('nav-backdrop').hidden=false;$('open-nav').setAttribute('aria-expanded','true');$('close-nav').focus();});
$('close-nav').addEventListener('click',()=>{closeNav();$('open-nav').focus();});$('nav-backdrop').addEventListener('click',closeNav);
document.addEventListener('keydown',e=>{
  if(!$('sidebar').classList.contains('open'))return;
  if(e.key==='Escape'){closeNav();$('open-nav').focus();}
  if(e.key==='Tab'){
    const focusable=[...$('sidebar').querySelectorAll('a,button')].filter(el=>el.getClientRects().length);
    const first=focusable[0],last=focusable.at(-1);
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
});
window.addEventListener('hashchange',()=>{if(initialized&&location.hash!=='#main')setView(location.hash.slice(1));});
window.addEventListener('resize',()=>{updateNavAccessibility();clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(initialized&&!$('overview-content').hidden)renderCharts();},150);});

async function refreshData() {
  if(loggingOut)return;
  if(loading)return loading;
  const generation=accessGeneration;
  const isCurrent=()=>generation===accessGeneration&&!loggingOut;
  const task=(async()=>{
    const oldMode=getReportingState().mode;
    try {
      const access = await requireAccess();
      await loadReportingData(undefined,{isCurrent});
      if(!isCurrent())return;
      $('manage-campaigns').hidden=access.role!=='admin';
      if(manual()&&oldMode!=='manual')state.period='all';
      if(!PERIODS.some(p=>p.id===state.period))state.period=PERIODS[0].id;
      if(!CAMPAIGNS.some(c=>c.id===state.campaign&&(state.platform==='all'||c.platform===state.platform)))state.campaign='all';
      $('main').classList.remove('data-loading');$('data-status').hidden=true;$('retry-data').hidden=true;
      document.querySelectorAll('.filters select,#export-report').forEach(el=>el.disabled=false);
      if(!initialized){initialized=true;setView(location.hash.slice(1)||'overview');}else render();
    } catch(error) {
      if(!isCurrent()||error.code==='STALE_REPORTING_LOAD')return;
      if(error.status===401||error.status===403)clearProtectedData();
      $('data-status').hidden=false;$('retry-data').hidden=false;
      $('data-status-text').textContent=error.status===403?'Votre compte n’a pas accès à cet espace client. Contactez Richmedia.':error.status===401?'Votre session a expiré. Reconnectez-vous pour continuer.':initialized?'Actualisation impossible. Les derniers chiffres chargés restent affichés.':'Impossible de charger les campagnes. Vérifiez votre connexion ou contactez Richmedia.';
      $('data-status').classList.add('error');
    } finally {if(loading===task)loading=null;}
  })();
  loading=task;
  return loading;
}
function clearProtectedData() {
  accessGeneration+=1;loading=null;
  initialized=false;summary=null;audience=null;
  $('manage-campaigns').hidden=true;
  clearReportingData();
  $('main').classList.add('data-loading');
  for(const id of ['results-body','lead-reports-body','budget-legend','budget-stacked','audience-charts','trend-chart','insight-text','dialog-content'])$(id).replaceChildren();
  $('lead-reports-panel').hidden=true;
  for(const id of ['kpi-impressions','kpi-clicks','kpi-spend','kpi-active','kpi-budget','kpi-ctr','total-budget','budget-spend'])$(id).textContent='—';
  $('campaign-filter').innerHTML='<option value="all">Toutes les campagnes</option>';
  $('dashboard-dialog').close();
  if(exportUrl){URL.revokeObjectURL(exportUrl);exportUrl=null;}
  document.querySelectorAll('.filters select,#export-report').forEach(el=>el.disabled=true);
}
document.querySelectorAll('.filters select,#export-report').forEach(el=>el.disabled=true);
$('retry-data').addEventListener('click',refreshData);
window.addEventListener('focus',refreshData);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshData();});
if(typeof BroadcastChannel==='function') {
  const updates=new BroadcastChannel('richmedia-sonarges-campaigns');
  updates.addEventListener('message',event=>{if(event.data?.type==='updated')refreshData();});
}
updateNavAccessibility();
if(getPortalMode()==='supabase') {
  const logout=document.querySelector('.return-login');
  logout.innerHTML='<svg class="icon"><use href="#i-logout"/></svg>Se déconnecter';
  logout.addEventListener('click',async event=>{
    event.preventDefault();if(loggingOut)return;
    loggingOut=true;logout.setAttribute('aria-disabled','true');clearProtectedData();
    try{await signOut();}catch{/* Local session is cleared even when the server is unavailable. */}finally{location.replace('index.html');}
  });
  onSessionChange(event=>{
    if(event==='SIGNED_OUT'){loggingOut=true;logout.setAttribute('aria-disabled','true');clearProtectedData();location.replace('index.html');}
    else if(['SIGNED_IN','TOKEN_REFRESHED','USER_UPDATED'].includes(event))setTimeout(refreshData,0);
  });
  window.addEventListener('pageshow',event=>{if(event.persisted){clearProtectedData();if(loggingOut)location.replace('index.html');else refreshData();}});
}
refreshData();
