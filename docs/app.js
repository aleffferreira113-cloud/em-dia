'use strict';
const $ = selector => document.querySelector(selector);
const storage = 'em-dia-v1';
const backup = 'em-dia-connection-v1';
const defaultCards = [
  {id:'nubank',name:'Nubank',day:'23'},
  {id:'banrisul',name:'Banrisul',day:'23'},
  {id:'itau',name:'Itaú',day:'20'}
];
const incomeTypes = {
  pix:'Pix recebido',
  salary:'Salário',
  advance:'Adiantamento',
  thirteenth:'13º salário',
  bonus:'Bônus ou comissão',
  reimbursement:'Reembolso',
  freelance:'Trabalho extra',
  other:'Outros'
};
const cardFor = id => [...defaultCards,...customCards].find(card => card.id===id);
let cardId = null;
let selectedCardId = null;
let selectedBankId = null;
const read = (key, fallback) => JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
let limits, customCards, investments, banks, transfers, incomeCredits, cardBrands;
let investmentId = null;
let data = read(storage, {rows: [], revision: 0});
let connection = read(backup, null);
let bankId = null;
let month = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Fortaleza',year:'numeric',month:'2-digit'}).format(new Date());
let calendarMonth = month;
let pickerYear = Number(month.slice(0,4));
const startPages=['inicio','agenda','cartoes','bancos'];
const preferencesKey='em-dia-preferences';
const defaultPreferences={launchPage:'inicio',animation:'lively'};
let preferences;
try { preferences={...defaultPreferences,...read(preferencesKey,{})}; }
catch { preferences={...defaultPreferences}; }
document.documentElement.dataset.motion=preferences.animation;
const avatarTones=['lilas','menta','azul','pessego'];
const avatarToneKey='em-dia-avatar-tone';
let avatarTone=localStorage.getItem(avatarToneKey) || 'lilas';
let period = '05';
let page = '';
const pagePositions = new Map();
let navigation = history.state?.emDia ?? {id:1,depth:0};
let nextNavigationId = navigation.id;
let navigationHash = location.hash;
history.replaceState({...history.state,emDia:navigation},'');
history.scrollRestoration='manual';
let homeMetric = 'due';
let hideHomeAmounts = localStorage.getItem('em-dia-hide-home-amounts')==='true';
const profileNameKey = 'em-dia-profile-name';
const profilePhotoKey = 'em-dia-profile-photo';
let profilePhoto = localStorage.getItem(profilePhotoKey) || '';
let profilePhotoDraft = '';
let profilePhotoRequest = 0;
let profileCrop = null;
let profileName = localStorage.getItem(profileNameKey) || '';
let edit = null;
let editingInstallments = [];
let editRevision;
let busy = false;
let syncState = connection ? 'Conectando…' : 'Neste aparelho';
// The deployed storage API preserves extra fields on records. Use reserved
// record IDs for metadata, outside the date range of ordinary transactions.
const detailsRecordId = 'em-dia-shared-details-v1';
const metadataIds = new Set([detailsRecordId,'em-dia-private-vault-v1']);
let metadata = [];

function applySyncedData(next) {
  metadata = next.rows.filter(row=>metadataIds.has(row.id));
  data = {...next,rows:next.rows.filter(row=>!metadataIds.has(row.id))};
  const details = metadata.find(row=>row.id===detailsRecordId)?.details;
  ({banks,transfers,investments,limits,customCards}=details ?? {
    banks:[],transfers:[],investments:[],limits:{},customCards:[]
  });
  incomeCredits = details?.incomeCredits ?? {};
  cardBrands = details?.cardBrands ?? {};
}
applySyncedData(data);

function detailsMetadata(changes) {
  const details = {banks,transfers,investments,limits,customCards,incomeCredits,cardBrands,...changes};
  const record = {id:detailsRecordId,type:'debt',name:'Configurações sincronizadas',
    date:'1900-01-01',amount:1,current:1,total:1,paid:true,details};
  return [...metadata.filter(row=>row.id!==detailsRecordId),record];
}
function creditFor(id) {
  return Object.hasOwn(incomeCredits,id) ? incomeCredits[id] : null;
}
function incomeBankChanges(rows,affectedIds,includeExisting) {
  const credits = new Map(Object.entries(incomeCredits));
  const differences = new Map();
  let changed = false;
  const adjust = (id,delta) => differences.set(id,(differences.get(id) ?? 0)+delta);

  for (const id of affectedIds) {
    const previous = data.rows.find(row=>row.id===id);
    const row = rows.find(row=>row.id===id);
    const credited = creditFor(id);
    if (!credited && !includeExisting && previous?.paid && row?.paid &&
        previous.destinationAccount===row.destinationAccount) continue;
    const account = row?.paid && row.type==='income' && banks.find(bank=>bank.id===row.destinationAccount);
    const next = account ? {account:account.id,amount:row.amount} : null;
    if (credited?.account===next?.account && credited?.amount===next?.amount) continue;
    changed = true;
    if (credited) adjust(credited.account,-credited.amount);
    if (next) {
      adjust(next.account,next.amount);
      credits.set(id,next);
    } else credits.delete(id);
  }

  if (!changed) return null;
  const updatedAt = new Date().toISOString();
  return {
    banks:banks.map(bank=>{
      const delta = differences.get(bank.id);
      return delta ? {...bank,amount:bank.amount+delta,updatedAt} : bank;
    }),
    incomeCredits:Object.fromEntries(credits)
  };
}
async function updateDetails(changes) {
  if (!connection) throw Error('Conecte com o link compartilhado para salvar e sincronizar.');
  if (busy) throw Error('Aguarde a sincronização e tente novamente.');
  busy = true;
  try {
    const rows = [...data.rows,...detailsMetadata(changes)];
    const result = await api(connection,{action:'save',revision:data.revision,rows});
    if (result.conflict) {
      await setData(result.data);
      throw Error('Outro aparelho fez uma alteração. Confira os dados e tente de novo.');
    }
    if (!result.ok) throw Error(result.error || 'Não foi possível sincronizar.');
    await setData(result.data);
    message('');
  } finally { busy = false; }
}
const money = cents => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const dateLabel = date => date.slice(8,10)+'/'+date.slice(5,7);
function debtPeriod(date) {
  const day = date.slice(-2);
  if (Number(day) <= 5) return '05';
  if (day === '20' || day === '23') return day;
  return 'other';
}
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Fortaleza'}).format(new Date());
const sum = rows => rows.reduce((total,row) => total+row.amount,0);
const escape = text => String(text).replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const uniqueId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-');
function shifted(date, offset) {
  const [year,month,day] = date.split('-').map(Number);
  const result = new Date(Date.UTC(year,month-1+offset,1));
  const last = new Date(Date.UTC(result.getUTCFullYear(),result.getUTCMonth()+1,0)).getUTCDate();
  result.setUTCDate(Math.min(day,last));
  return result.toISOString().slice(0,10);
}
function rowsOfMonth() {
  return data.rows.filter(row=>row.date.startsWith(month+'-')).sort((a,b)=>a.date.localeCompare(b.date));
}
function empty(message) {
  return '<p class="empty">'+message+'</p>';
}
function entryRow(row, statement=false) {
    const action = row.paid ? 'Desfazer baixa' : row.type==='income' ? 'Marcar recebido' : 'Marcar pago';
    const pix = row.type==='income' && row.incomeType==='pix';
    const status = row.paid && !pix ? row.type==='income' ? ' · Recebido' : ' · Pago' : '';
    const part = row.total>1 ? ' · Parcela '+row.current+'/'+row.total : '';
    const tags = row.type==='income' ? [
      pix && !row.paid ? 'Pix a receber' : Object.hasOwn(incomeTypes,row.incomeType) ? incomeTypes[row.incomeType] : '',
      banks.find(bank=>bank.id===row.destinationAccount)?.name ?? row.destinationName
    ] : [cardFor(row.cardId)?.name ?? row.cardName];
    const details = tags.filter(Boolean).map(value=>' · '+escape(value)).join('');
    return '<div class="row"><button class="state" data-toggle="'+row.id+'" aria-pressed="'+row.paid+'" aria-label="'+action+': '+escape(row.name)+'">'+(row.paid?'✓':'○')+'</button><button class="row-text" data-edit="'+row.id+'"><span>'+escape(row.name)+'</span><small>'+dateLabel(row.date)+details+part+status+'</small></button><b class="'+(statement&&row.paid?'bank-credit':'')+'">'+(statement&&row.paid?'+':'')+money(row.amount)+'</b></div>';
}
function list(rows) {
  return '<div class="panel">'+(rows.map(row=>entryRow(row)).join('') || empty('Nenhum lançamento aqui.'))+'</div>';
}
function alerts(rows, message) {
  return '<div class="panel">'+(rows.map(row=>'<div class="alert"><span aria-hidden="true">'+(row.current===row.total&&row.total>1?'✓':'◷')+'</span><div><b>'+escape(row.name)+'</b><small>'+message(row)+'</small></div></div>').join('') || empty('Nenhum aviso neste mês.'))+'</div>';
}
const homeMoney = amount => hideHomeAmounts ? '••••' : money(amount);
function installmentSummary(rows, label, description) {
  return '<div class="agenda-block"><h3>'+label+'</h3>'+alerts(rows,description)
    +'<p class="installment-total"><span>Libera no orçamento após a última parcela</span><strong>'+homeMoney(sum(rows))+'</strong></p></div>';
}
function syncCalendarMonth() {
  const next = today().slice(0,7);
  if (next===calendarMonth) return false;
  calendarMonth = month = next;
  return true;
}
const dashboardPaths = {
  orbit:'<path d="M5 12a7 7 0 1 1 14 0 7 7 0 0 1-14 0Z"/><path d="M2 15c3-4 7-6 14-6 3 0 5 1 6 2M20 3v4m-2-2h4"/>',
  debt:'<path d="M7 3h10l3 3v15H4V6a3 3 0 0 1 3-3Zm0 6h10M7 13h10m-10 4h7"/>',
  income:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
  transfer:'<path d="M3 8h16m-4-4 4 4-4 4m6 4H5m4-4-4 4 4 4"/>',
  statement:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6m-6 4h4"/>',
  card:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-14 5h4"/>',
  bank:'<path d="M3 9h18L12 4 3 9Zm1 11h16M7 10v7m5-7v7m5-7v7"/>',
  chart:'<path d="M4 5v15h16M7 15l4-4 3 2 6-7m-4 0h4v4"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3m2 0h3"/>',
  profile:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3-7 8-7s8 3 8 7"/>',
  settings:'<path d="M4 6h16M4 12h16M4 18h16M8 4v4m7 2v4m-5 2v4"/>',
  eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff:'<path d="m3 3 18 18M9.5 6.4A10 10 0 0 1 12 6c6 0 10 6 10 6a16 16 0 0 1-3.1 3.2M6.4 8a17 17 0 0 0-4.4 4s4 6 10 6a10 10 0 0 0 3-.5"/>'
};
function dashboardIcon(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+dashboardPaths[name]+'</svg>';
}
function rememberPage() {
  pagePositions.set(navigation.id,{
    scroll:window.scrollY,strip:$('.wallet-selector')?.scrollLeft ?? 0,
    month,calendarMonth,period,homeMetric,selectedCardId,selectedBankId
  });
}
function animateScreen() {
  if (!window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const lively=preferences.animation!=='soft';
  $('#view').animate?.([{opacity:lively ? .76 : .88,transform:lively ? 'translateY(8px)' : 'none'},{opacity:1,transform:'none'}],
    {duration:lively?230:120,easing:'ease-out'});
}
function showNavigation() {
  const state=pagePositions.get(navigation.id);
  if (state) {
    if (state.calendarMonth===today().slice(0,7)) month=state.month;
    ({period,homeMetric,selectedCardId,selectedBankId}=state);
  }
  setMonthPicker(false);
  render();
  animateScreen();
  const strip=$('.wallet-selector');
  if (strip) strip.scrollLeft=state?.strip ?? 0;
  const id=navigation.id;
  requestAnimationFrame(()=>{
    if (navigation.id===id) window.scrollTo(0,state?.scroll ?? 0);
  });
}
function navigate(route,{replace=false,viewMonth,viewPeriod}={}) {
  const hash='#'+route;
  const same=location.hash===hash;
  if (!same) {
    rememberPage();
    navigation={id:++nextNavigationId,depth:navigation.depth+(replace?0:1)};
    const method=replace?'replaceState':'pushState';
    history[method]({emDia:navigation},'',hash);
    navigationHash=hash;
  }
  if (viewMonth) month=viewMonth;
  if (viewPeriod) period=viewPeriod;
  if (same) render();
  else showNavigation();
}
function restoreNavigation() {
  const state=history.state?.emDia;
  if (navigationHash===location.hash && state?.id===navigation.id) return;
  rememberPage();
  navigation=state ?? {id:++nextNavigationId,depth:0};
  nextNavigationId=Math.max(nextNavigationId,navigation.id);
  navigationHash=location.hash;
  if (!state) history.replaceState({...history.state,emDia:navigation},'');
  showNavigation();
}
function render() {
  syncCalendarMonth();
  const [route,detailId] = location.hash.slice(1).split('/');
  page = route==='ganhos' ? 'extrato' : ['dividas','extrato','bancos','cartoes','investimentos','menu','agenda'].includes(route) ? route : 'inicio';
  document.documentElement.dataset.screen=page;
  if (!['cartoes','bancos','extrato'].includes(page)) setWalletTheme();
  $('#pageBack').hidden=page==='inicio';
  const navPage = page==='extrato' ? 'bancos' : ['investimentos','agenda'].includes(page) ? 'menu' : page;
  document.querySelectorAll('nav button').forEach(button=>button.setAttribute('aria-current',button.dataset.page===navPage?'page':'false'));
  const label = new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
  $('#month').textContent = label;
  const hasMonth=!['bancos','investimentos','menu'].includes(page);
  $('.month').classList.toggle('bank-month',!hasMonth);
  $('#monthPickerButton').disabled=!hasMonth;
  if (!hasMonth) setMonthPicker(false);
  else if (!$('#monthPicker').hidden) renderMonthPicker();
  if ($('#syncIndicator')) $('#syncIndicator').textContent = syncState;
  renderProfileAvatar($('#profileAvatar'),profilePhoto);
  if (page==='menu') { renderMenu(detailId); return; }
  if (page === 'investimentos') {
    renderInvestments(detailId);
    return;
  }
  if (page === 'cartoes') {
    renderCards();
    return;
  }
  if (page === 'bancos' || page === 'extrato') {
    if (page==='extrato') renderStatement(detailId);
    else renderBanks();
    return;
  }
  const rows = rowsOfMonth();
  const debts = rows.filter(row=>row.type==='debt');
  const incomes = rows.filter(row=>row.type==='income');
  const due = debts.filter(row=>!row.paid);
  if (page==='agenda') { renderDebtAgenda(debtAgenda(debts),detailId); return; }
  if (page==='inicio') {
    const {final,soon,coming}=debtAgenda(debts);
    const paid = sum(debts)-sum(due);
    const received = sum(incomes.filter(row=>row.paid));
    const paidPercent = sum(debts) ? Math.round(100*paid/sum(debts)) : 0;
    if (!data.rows.length && syncState !== 'Sincronizado') {
      const status = connection
        ? syncState==='Sem conexão' ? 'Não foi possível carregar os lançamentos.' : 'Buscando os lançamentos compartilhados…'
        : 'Este acesso ainda não está conectado aos teus lançamentos.';
      const action = connection ? '<button data-retry-sync class="primary">Tentar sincronizar</button>'
        : '<button data-connect class="primary">Conectar com link de acesso</button>';
      $('#view').innerHTML = '<section class="home-overview" aria-labelledby="welcomeTitle"><h2 id="welcomeTitle">'+(connection?'Seus lançamentos':'Conecte seu Em Dia')+'</h2>'
        +'<p class="note">'+status+'</p><div class="empty-home-actions">'+action+'</div></section>';
      return;
    }
    const bankView = homeMetric==='banks';
    $('#view').innerHTML = '<section class="home-overview home-dashboard" aria-label="Resumo financeiro">'
      +'<div class="dashboard-deco" aria-hidden="true">'+dashboardIcon('orbit')+'</div>'
      +'<div class="dashboard-top">'+(profileName ? '<p>Olá, '+escape(profileName)+'</p>' : '<p>Visão geral</p>')
      +'<button class="icon dashboard-eye" type="button" data-home-visibility aria-label="Ocultar valores no início" aria-pressed="'+hideHomeAmounts+'">'
      +dashboardIcon(hideHomeAmounts?'eyeOff':'eye')+'</button></div>'
      +'<div class="dashboard-focus"><h2>'+(bankView?'Saldo informado nos bancos':'Falta pagar no mês')+'</h2>'
      +'<button class="dashboard-amount" data-open-page="'+(bankView?'bancos':'dividas')+'"><strong>'+homeMoney(bankView?sum(banks):sum(due))+'</strong><span aria-hidden="true">›</span></button>'
      +'<div class="dashboard-switch" aria-label="Valor principal">'
      +'<button data-home-metric="due" aria-pressed="'+!bankView+'">A pagar</button>'
      +'<button data-home-metric="banks" aria-pressed="'+bankView+'">Em contas</button></div></div>'
      +'<dl class="dashboard-totals"><div><dt>Recebido</dt><dd>'+homeMoney(received)+'</dd></div><div><dt>Saldo previsto</dt><dd>'+homeMoney(sum(incomes)-sum(debts))+'</dd></div>'
      +'<div><dt>Contas em aberto</dt><dd>'+due.length+'</dd></div></dl>'
      +'<div class="home-progress"><progress value="'+paidPercent+'" max="100" aria-label="Percentual pago no mês"></progress><p><span>'+homeMoney(paid)+' pagos</span><span>'+paidPercent+'%</span></p></div>'
      +'<div class="dashboard-actions" aria-label="Atalhos">'+[
        ['debt','Lançar dívida','data-debt-chat'],
        ['income','Registrar entrada','data-add="income"'],
        ['transfer','Transferir',banks.length>=2?'data-bank-transfer':'data-open-page="bancos"'],
        ['statement','Ver extrato','data-open-page="extrato"']
      ].map(([icon,label,action])=>'<button '+action+'><span>'+dashboardIcon(icon)+'</span>'+label+'</button>').join('')+'</div></section>'
      +'<section class="section dashboard-areas"><h2>Suas finanças</h2><div class="dashboard-area-grid">'+[
        ['dividas','debt','Dívidas'],['cartoes','card','Cartões'],['bancos','bank','Bancos'],['investimentos','chart','Investimentos']
      ].map(([route,icon,label])=>'<button data-open-page="'+route+'"><span>'+dashboardIcon(icon)+'</span>'+label+'</button>').join('')+'</div></section>'
      +'<section class="section home-agenda"><div class="section-head"><h2>Agenda do mês</h2><button class="home-link" data-open-page="agenda">Abrir agenda</button></div>'
      +(coming.length ? '<div class="agenda-block"><h3>Próximos vencimentos</h3>'+alerts(coming.slice(0,5),row=>dateLabel(row.date)+' · '+homeMoney(row.amount))+'</div>' : '')
      +(final.length ? installmentSummary(final,'Últimas parcelas',row=>'Termina neste mês · '+dateLabel(row.date)+' · '+homeMoney(row.amount)) : '')
      +(soon.length ? installmentSummary(soon,'Falta só mais uma',row=>'Última parcela em '+dateLabel(row.date)+' · '+homeMoney(row.amount)) : '')
      +(!coming.length && !final.length && !soon.length ? '<p class="empty">Nenhum aviso neste mês.</p>' : '')+'</section>';
    return;
  }
  if (page==='dividas') {
    const selected = debts.filter(row=>debtPeriod(row.date)===period);
    $('#view').innerHTML = '<section class="module-page"><div class="section-head"><h2 class="module-title"><span>'+dashboardIcon('debt')+'</span>Dívidas</h2><div class="debt-actions"><button data-open-page="agenda" class="home-link">Agenda</button><button data-add="debt" class="card-secondary">+ Nova dívida</button><button data-debt-chat class="primary">Lançar por chat</button></div></div><div class="tabs">'+[['05','Dia 05'],['20','Dia 20'],['23','Dia 23'],['other','Outras datas']].map(([id,label])=>'<button data-period="'+id+'" class="'+(id===period?'selected':'')+'" aria-pressed="'+(id===period)+'">'+label+'</button>').join('')+'</div><p class="summary">Em aberto '+money(sum(selected.filter(row=>!row.paid)))+' · Total '+money(sum(selected))+'</p>'+list(selected)+'</section>';
    return;
  }

}
function debtAgenda(debts) {
  const final=debts.filter(row=>row.total>1 && row.current===row.total);
  const soon=debts.filter(row=>row.total>1 && row.total-row.current===1).flatMap(row=>{
    const last=relatedInstallments(row,data.rows).find(candidate=>candidate.current===row.total && candidate.date>row.date);
    return last ? [last] : [];
  });
  const coming=debts.filter(row=>!row.paid && row.date>=today());
  return {coming,final,soon};
}
function renderDebtAgenda(agenda,filter) {
  const sections=[
    ['coming','Próximos vencimentos','calendar','Em aberto'],
    ['final','Últimas parcelas','debt','Libera após este mês'],
    ['soon','Falta só mais uma','chart','Libera após a última parcela']
  ];
  const current=sections.some(([id])=>id===filter) ? filter : 'coming';
  const [,title,icon,totalLabel]=sections.find(([id])=>id===current);
  const rows=agenda[current];
  const cards=rows.map(row=>'<button type="button" class="debt-agenda-card" data-edit="'+escape(row.id)+'">'
    +'<span class="debt-agenda-date">'+dateLabel(row.date)+'</span><strong>'+escape(row.name)+'</strong>'
    +'<span class="debt-agenda-amount">'+homeMoney(row.amount)+'</span>'
    +(row.total>1?'<small>Parcela '+row.current+'/'+row.total+'</small>':'')+'</button>').join('');
  $('#view').innerHTML='<section class="debt-agenda"><div class="section-head"><h2>Agenda de dívidas</h2></div>'
    +'<div class="agenda-categories" role="group" aria-label="Filtro da agenda">'+sections.map(([id,label,symbol])=>
      '<button type="button" data-open-page="agenda/'+id+'" aria-pressed="'+(id===current)+'">'+dashboardIcon(symbol)
      +'<span>'+label+'</span><strong>'+agenda[id].length+'</strong></button>').join('')+'</div>'
    +'<div class="debt-agenda-summary"><span class="menu-icon">'+dashboardIcon(icon)+'</span><div><h3>'+title+'</h3><p>'+totalLabel+'</p></div><strong>'+homeMoney(sum(rows))+'</strong></div>'
    +'<div class="debt-agenda-grid">'+(cards || empty('Nenhuma dívida nesta categoria para o mês escolhido.'))+'</div></section>';
}
function renderMenu(section) {
  const groups = [
    ['dividas','Dívidas','debt',[
      ['Ver dívidas','debt','data-open-page="dividas"'],['Próximos vencimentos','calendar','data-open-page="agenda/coming"'],
      ['Últimas parcelas','debt','data-open-page="agenda/final"'],['Falta só mais uma','chart','data-open-page="agenda/soon"'],
      ['Lançar por mensagem','statement','data-debt-chat'],['Registrar entrada','income','data-add="income"']]],
    ['contas','Cartões e bancos','card',[
      ['Meus cartões','card','data-open-page="cartoes"'],['Contas bancárias','bank','data-open-page="bancos"'],['Extrato','statement','data-open-page="extrato"']]],
    ['investimentos','Investimentos','chart',[
      ['Meus investimentos','chart','data-open-page="investimentos"'],
      ...investmentSections.map(([id,title,icon])=>[title,icon,'data-open-page="investimentos/secao-'+id+'"'])]]
  ];
  const group=groups.find(([id])=>id===section);
  $('#month').textContent=group ? group[1] : 'Menu';
  if (group) {
    const [,title,icon,items]=group;
    $('#view').innerHTML='<section class="submenu" aria-label="'+title+'"><div class="submenu-symbol">'+dashboardIcon(icon)+'</div>'
      +'<div class="menu-tile-grid">'+items.map(([label,symbol,action])=>'<button type="button" '+action+'><span class="menu-tile-icon">'+dashboardIcon(symbol)+'</span>'+label+'</button>').join('')+'</div></section>';
    return;
  }
  $('#view').innerHTML='<div class="menu-personal menu-pages">'+groups.map(([id,title,icon])=>
    '<button type="button" data-open-page="menu/'+id+'"><span class="menu-icon">'+dashboardIcon(icon)+'</span>'+title+'<span class="menu-page-arrow" aria-hidden="true">›</span></button>').join('')
    +'<button type="button" data-open-profile><span class="menu-icon">'+dashboardIcon('profile')+'</span>Meu perfil</button>'
    +'<button type="button" data-connect><span class="menu-icon">'+dashboardIcon('settings')+'</span>Configurações</button></div>';
}
function renderRedemptions(items) {
  if (!items.length) return '';
  const available = items.filter(item=>item.redeemable!=null);
  const total = available.reduce((sum,item)=>sum+item.redeemable,0);
  const label = available.length===items.length ? 'Total informado para resgate' : 'Total informado';
  const rows = items.map(item=>'<div><dt>'+escape(item.bank+' · '+item.product)+'</dt><dd>'
    +(item.redeemable==null?'A informar':money(item.redeemable))+'</dd></div>').join('');
  return '<section class="redemption-summary" aria-labelledby="redemptionSummaryTitle">'
    +'<div class="section-head"><h2 id="redemptionSummaryTitle">Resgate informado pelo banco</h2></div>'
    +(available.length ? '<p class="redemption-total"><span>'+label+'</span><strong>'+money(total)+'</strong></p>' : '')
    +'<dl class="redemption-list">'+rows+'</dl></section>';
}
function renderInvestments(id=location.hash.slice(1).split('/')[1]) {
  $('#month').textContent = 'Meus investimentos';
  const section = investmentSections.find(([key])=>id==='secao-'+key);
  if (section) { renderInvestmentSection(section); return; }
  if (!investments.some(item=>item.id===id)) id=undefined;
  const total = investments.reduce((sum, item) => sum+item.balance,0);
  const groups = investments.reduce((map,item)=>{
    if (!map.has(item.bank)) map.set(item.bank,[]);
    map.get(item.bank).push(item);
    return map;
  },new Map());
  const figures = new Map(investments.map(item=>[item.id,accruedInvestment(item)]));
  const tracked = figures.size && [...figures.values()].some(Boolean);
  const associated = [...figures.values()].filter(Boolean);
  const liquid = associated.every(item=>item.net!==null);
  const gross = associated.reduce((sum,item)=>sum+item.principal+item.gross,0);
  const net = associated.reduce((sum,item)=>sum+item.principal+(item.net ?? 0),0);
  const summary = [...groups].map(([bank,items])=>{
    const ordered = items.map(item=>{
      const figure = figures.get(item.id);
      const lines = figure ? '<small>Rendimento bruto '+investmentReturnText(figure.gross)
        +' · Líquido '+(figure.net===null ? 'tributação não informada' : investmentReturnText(figure.net))+'</small>'
        +'<small>Saldo bruto '+money(figure.principal+figure.gross)
        +' · Saldo líquido '+(figure.net===null?'—':money(figure.principal+figure.net))+'</small>'
        : '<small>'+(item.lots?.length?'Aguardando CDI publicado':'Adicione os aportes para calcular o rendimento')+'</small>';
      const detail = id===item.id;
      if (id && !detail) return '';
      return '<div class="row investment-row"><button class="row-text" '+(detail?'data-investment':'data-open-page')+'="'+escape(detail?item.id:'investimentos/'+item.id)+'"><span>'+escape(item.product)+'</span>'
        +'<small>'+item.cdi.toLocaleString('pt-BR')+'% do CDI'+(item.guarantee?' · Garantia do cartão':'')+'</small>'+(detail || !figure ? lines : '')
        +(detail && !figure && item.yield != null ? '<small>'+money(item.yield)+' de rendimento informado</small>' : '')
        +(detail && item.netYield != null ? '<small>Rendimento líquido lançado manualmente: '+money(item.netYield)+'</small>' : '')
        +'</button><div class="investment-amount"><b>'+ (figure ? (figure.net===null ? investmentReturnText(figure.gross) : investmentReturnText(figure.net)) : '—')+'</b><small>'+(figure ? (figure.net===null?'Rendimento bruto pelo CDI':'Rendimento líquido estimado') : 'Rendimento pelo CDI')+'</small></div></div>';
    }).join('');
    if (!ordered) return '';
    return '<section class="section"><div class="section-head"><h2>'+escape(bank)+'</h2><b>'+money(items.reduce((sum,item)=>sum+item.balance,0))+'</b></div><div class="panel">'+ordered+'</div></section>';
  }).join('');
  const date = cdiHistory.last ? dateToBcb(cdiHistory.last) : '';
  const cdiStatus = cdiHistory.loading ? 'Buscando CDI no Banco Central…'
    : cdiHistory.error ? (date ? 'CDI indisponível agora. Último dado: '+date+'.' : 'Não consegui acessar o CDI agora.')
    : date ? 'Último CDI aplicado: '+date : '';
  if (id && investments.some(item=>item.id===id)) {
    $('#view').innerHTML = '<button class="home-link detail-back" data-open-page="investimentos">‹ Investimentos</button>'
      +summary+renderRedemptions(investments.filter(item=>item.id===id))
      +(cdiStatus?'<p class="note" role="status">'+cdiStatus+'</p>':'')
      +'<button class="primary" data-investment="'+escape(id)+'">Editar investimento</button>';
    void fetchCdiHistory();
    return;
  }
  $('#view').innerHTML = '<section class="hero bank-total module-hero"><span class="module-sticker">'+dashboardIcon('chart')+'</span><div class="hero-main"><p>'+(tracked && associated.length===investments.length?'Saldo bruto acompanhado':'Saldo total informado')+'</p><strong>'+money(tracked && associated.length===investments.length ? gross : total)+'</strong></div>'
    +(tracked ? '<dl class="investment-projection"><div><dt>'+(associated.length===investments.length?'Saldo total informado':'Saldo bruto com CDI calculado')+'</dt><dd>'+money(associated.length===investments.length?total:gross)+'</dd></div>'
      +'<div><dt>Saldo líquido acompanhado</dt><dd>'+(liquid?money(net):'—')+'</dd></div></dl>' : '')
    +'</section>'
    +'<div class="investment-actions"><button class="primary" data-investment-add>+ Novo investimento</button>'
    +(investments.length ? '<button class="file-button" data-refresh-cdi'+(cdiHistory.loading?' disabled':'')+'>Atualizar CDI</button>' : '')
    +'<label class="file-button">Importar registros<input id="investmentImport" type="file" aria-label="Importar registros de investimentos" accept=".json,application/json"></label></div>'
    +(cdiStatus?'<p class="note" role="status">'+cdiStatus+'</p>':'')+investmentSectionMenu()
    +'<p id="investmentImportStatus" role="status"></p>'+(summary || '<div class="panel empty">Nenhum investimento cadastrado.</div>')+renderRedemptions(investments)
    +'<p class="note">O cálculo usa o CDI diário e os aportes cadastrados. O líquido considera IR e IOF para CDB/RDB tributável. O valor de resgate mostra o último valor informado no Em Dia.</p>';
  $('#investmentImport').onchange = importInvestments;
  void fetchCdiHistory();
}
const investmentSections = [
  ['rendimentos','Rendimentos diários','chart'],
  ['projecoes','Projeções','calendar'],
  ['recomendacoes','Recomendações','debt'],
  ['noticias','Notícias e guias','statement'],
  ['liquidez','Disponível para resgate','bank']
];
function investmentSectionMenu() {
  return '<div class="menu-tile-grid investment-menu">'+investmentSections.map(([id,title,icon])=>
    '<button type="button" data-open-page="investimentos/secao-'+id+'"><span class="menu-tile-icon">'+dashboardIcon(icon)
    +'</span>'+title+'<span aria-hidden="true">›</span></button>').join('')+'</div>';
}
function investmentArticle(title,body,url,label) {
  return '<article class="investment-guide"><h3>'+title+'</h3><p>'+body+'</p>'
    +(url?'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>':'')+'</article>';
}
function investmentReturnText(cents) {
  if (Math.abs(cents)<1 && cents!==0) {
    return (cents/100).toLocaleString('pt-BR',{
      style:'currency',currency:'BRL',minimumFractionDigits:4,maximumFractionDigits:6
    });
  }
  return money(Math.round(cents));
}
function investmentGrossOnDay(item,day) {
  const hasLots = item.lots?.length>0;
  const lots = hasLots ? item.lots : item.trackingSince ? [{date:item.trackingSince,amount:item.balance}] : [];
  if (!lots.length || lots.some(lot=>lot.date<cdiHistory.from)) return null;
  let value=0;
  for (const lot of lots) {
    if (hasLots ? lot.date>day.date : lot.date>=day.date) continue;
    let balance=lot.amount;
    for (const previous of cdiHistory.rates) {
      if (previous.date>=day.date) break;
      if (hasLots ? previous.date>=lot.date : previous.date>lot.date) balance*=1+previous.rate*item.cdi/100;
    }
    value+=balance*day.rate*item.cdi/100;
  }
  return lots.some(lot=>hasLots ? lot.date<=day.date : lot.date<day.date) ? value : null;
}
function renderDailyInvestments() {
  const latest = cdiHistory.rates.at(-1);
  const rows = investments.map(item=>({item,amount:latest ? investmentGrossOnDay(item,latest) : null}));
  const tracked = rows.filter(row=>row.amount!==null);
  const history = cdiHistory.rates.slice(-7).reverse().map(day=>{
    const included=investments.map(item=>investmentGrossOnDay(item,day)).filter(amount=>amount!==null);
    return included.length ? '<div><dt>'+dateToBcb(day.date)+' · '+included.length+' de '+investments.length+'</dt><dd>'+investmentReturnText(included.reduce((a,b)=>a+b,0))+'</dd></div>' : '';
  }).join('');
  return '<section class="wallet-overview-total"><h3>Rendimento bruto no último dia publicado</h3><strong>'
    +(tracked.length?investmentReturnText(sum(tracked)):'—')+'</strong><small>'
    +(latest?dateToBcb(latest.date)+' · '+tracked.length+' de '+investments.length+' investimentos':'Aguardando CDI publicado')+'</small></section>'
    +'<button type="button" class="file-button" data-refresh-cdi '+(cdiHistory.loading?'disabled':'')+'>Atualizar CDI</button>'
    +(cdiHistory.error?'<p class="note" role="status">Sem resposta do Banco Central. Valores disponíveis usam o último CDI carregado.</p>':'')
    +rows.map(({item,amount})=>{
      const accrued=accruedInvestment(item);
      return '<article class="investment-guide"><h3>'+escape(item.product)+' · '+escape(item.bank)+'</h3>'
        +'<p>'+(amount===null?(latest ? investmentReturnText(item.balance*latest.rate*item.cdi/100)+' estimados por dia útil sobre o saldo informado' : 'Aguardando CDI') : investmentReturnText(amount)+' bruto no dia')+'</p>'
        +(accrued?'<p>Acumulado bruto '+investmentReturnText(accrued.gross)+' · Líquido estimado '+(accrued.net===null?'a informar':investmentReturnText(accrued.net))+'</p>':'')
        +'<button class="home-link" type="button" data-investment="'+escape(item.id)+'">Editar aportes ou data do saldo ›</button></article>';
    }).join('')
    +(history?'<section class="investment-guide"><h3>Últimos dias com rendimento</h3><dl class="redemption-list">'+history+'</dl></section>':'')
    +'<p class="note">O CDI vem do Banco Central. Abaixo de um centavo, mostramos casas extras para você ver o rendimento acumulando. O líquido é calculado com os impostos aplicáveis hoje, sobre o rendimento já publicado.</p>';
}
function projectInvestment(item,months,dailyRate) {
  const base = accruedInvestment(item);
  const since = item.trackingSince;
  const factorSince = since && cdiHistory.from && since>=cdiHistory.from
    ? cdiHistory.rates.reduce((factor,day)=>day.date>since && day.date<=today() ? factor*(1+day.rate*item.cdi/100) : factor,1) : 1;
  const balance = base ? base.principal+base.gross : item.balance*factorSince;
  const factor = (1+dailyRate*item.cdi/100)**(252*months/12);
  return {balance:Math.round(balance*factor),gain:Math.round(balance*(factor-1))};
}
function renderInvestmentProjections() {
  if (!investments.length) return empty('Cadastre um investimento para ver as projeções.');
  const latest = cdiHistory.rates.at(-1);
  if (!latest) return empty(cdiHistory.error?'O CDI não carregou. Tente atualizar.':'Buscando o CDI para calcular as projeções.')
    +'<button type="button" class="file-button" data-refresh-cdi>Atualizar CDI</button>';
  const annual = ((1+latest.rate)**252-1).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:2});
  return '<p class="note">Cenário bruto com CDI anualizado de '+annual+' a partir de '+dateToBcb(latest.date)
    +'. Considera o saldo atual, a taxa de cada aplicação e CDI constante, sem novos aportes, resgates ou impostos. Use como referência.</p>'
    +[6,12,24,36].map(months=>{
      const values=investments.map(item=>({item,...projectInvestment(item,months,latest.rate)}));
      const total=values.reduce((a,b)=>a+b.balance,0);
      const gain=values.reduce((a,b)=>a+b.gain,0);
      return '<section class="investment-guide"><h3>'+ (months===6?'6 meses':months===12?'1 ano':months/12+' anos')+'</h3>'
        +'<strong class="investment-figure">'+money(total)+'</strong><p>Rendimento bruto estimado '+money(gain)+'</p>'
        +'<details><summary>Ver por investimento</summary><dl class="redemption-list">'+values.map(({item,balance})=>
          '<div><dt>'+escape(item.product)+' · '+escape(item.bank)+'</dt><dd>'+money(balance)+'</dd></div>').join('')+'</dl></details></section>';
    }).join('');
}
function renderInvestmentSection([id,title]) {
  $('#month').textContent=title;
  let content;
  if (id==='rendimentos') content=renderDailyInvestments();
  if (id==='projecoes') content=renderInvestmentProjections();
  if (id==='liquidez') {
    const guarantee=investments.filter(item=>item.guarantee);
    content=renderRedemptions(investments) || empty('Nenhum investimento cadastrado.');
    if (guarantee.length) content+=investmentArticle('Vinculado ao cartão',
      guarantee.length+' investimento(s) com garantia de cartão. Confira no banco quanto está liberado antes de contar com o resgate.');
  }
  if (id==='recomendacoes') content=[
    investmentArticle('Comece pela reserva','Escolha um valor inicial que caiba no seu orçamento. Para imprevistos, priorize acesso rápido ao dinheiro e entenda o prazo de resgate.','https://www.gov.br/investidor/pt-br/investir/antes-de-investir/defina-seus-objetivos/emergencias-e-aposentadoria','Ler guia da CVM'),
    investmentArticle('Compare pelo líquido','Antes de trocar de aplicação, compare o que sobra depois dos impostos e veja se existe carência. Um percentual maior do CDI pode vir com outras condições.'),
    investmentArticle('Confira o que está preso no cartão','Se uma aplicação serve de garantia, confira o valor realmente disponível para saque antes de incluí-la na reserva.')
  ].join('');
  if (id==='noticias') content=[
    investmentArticle('Selic e o rendimento da renda fixa','Em 4 de novembro de 2026, o Copom manteve a Selic em 13,75% ao ano. Se o CDI cair, aplicações atreladas a ele tendem a render menos por dia. Confira no Banco Central se já saiu uma decisão mais recente.','https://www.bcb.gov.br/controleinflacao/comunicadoscopom/cronologicos','Ver comunicados recentes do Copom'),
    investmentArticle('Como saber quando posso sacar?','Liquidez é o tempo para transformar a aplicação em dinheiro. No app do banco, procure por carência, vencimento e prazo de resgate.','https://www.gov.br/investidor/pt-br/investir/antes-de-investir/entenda-as-caracteristicas-dos-investimentos/liquidez','Entender liquidez com a CVM'),
    investmentArticle('Por onde começar','Escolha um objetivo, defina quando vai precisar do dinheiro e compare produtos que encaixem nesse prazo.','https://www.gov.br/investidor/pt-br/investir/antes-de-investir','Ver os guias para iniciantes')
  ].join('');
  $('#view').innerHTML='<section class="wallet investment-section"><h2>'+title+'</h2>'+content+'</section>';
  if (id==='rendimentos' || id==='projecoes') void fetchCdiHistory();
}
const cdiHistory = {from:'',rates:[],last:'',day:'',attempt:0,loading:false,error:false};
try {
  const saved = JSON.parse(localStorage.getItem('em-dia-cdi-history-v1'));
  if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved.from) && Array.isArray(saved.rates) &&
      saved.rates.length && saved.rates.at(-1).date===saved.last &&
      saved.rates.every(row=>/^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(row.rate))) {
    Object.assign(cdiHistory,{from:saved.from,rates:saved.rates,last:saved.last});
  }
} catch {}
function dateFromBcb(text) { return text.split('/').reverse().join('-'); }
function dateToBcb(text) { return text.split('-').reverse().join('/'); }
function validLot(lot) {
  return lot && Number.isSafeInteger(lot.amount) && lot.amount>0 && lot.amount<=100000000000 &&
    typeof lot.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(lot.date) && lot.date>='1986-03-06' &&
    lot.date<=today() && !Number.isNaN(Date.parse(lot.date)) &&
    new Date(lot.date).toISOString().slice(0,10)===lot.date;
}
async function fetchCdiHistory(force=false) {
  const lots = investments.flatMap(item=>item.lots?.length ? item.lots : item.trackingSince ? [{date:item.trackingSince}] : []);
  if (!lots.length && investments.length) lots.push({date:today()});
  const now = today();
  if (!lots.length || cdiHistory.loading) return;
  const earliest = lots.reduce((date,lot)=>lot.date<date ? lot.date : date,lots[0].date);
  const from = String(Math.min(Number(earliest.slice(0,4)),Number(now.slice(0,4))-1))+'-01-01';
  const elapsed = Date.now()-cdiHistory.attempt;
  if (!force && cdiHistory.day===now && cdiHistory.requestedFrom<=from && elapsed<60000) return;
  cdiHistory.requestedFrom=from;
  if (!force && cdiHistory.day===now && cdiHistory.from && cdiHistory.from<=from && !cdiHistory.error && elapsed<900000) return;
  cdiHistory.day=now;
  cdiHistory.loading=true;
  cdiHistory.attempt=Date.now();
  cdiHistory.error=false;
  if (page==='investimentos') renderInvestments();
  try {
    const ranges = [];
    const firstYear = Number(from.slice(0,4));
    const lastYear = Number(now.slice(0,4));
    for (let year=firstYear;year<=lastYear;year+=5) {
      const endYear=Math.min(year+4,lastYear);
      ranges.push([year+'-01-01',endYear===lastYear ? now : endYear+'-12-31']);
    }
    const result = await Promise.all(ranges.map(async ([start,end])=>{
      const url = new URL('https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados');
      url.search = new URLSearchParams({formato:'json',dataInicial:dateToBcb(start),dataFinal:dateToBcb(end)});
      const controller = new AbortController();
      const timer = setTimeout(()=>controller.abort(),15000);
      try {
        const response = await fetch(url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});
        if (!response.ok) throw Error('CDI indisponível.');
        const rows = await response.json();
        if (!Array.isArray(rows)) throw Error('Série de CDI inválida.');
        const rates = rows.map(row=>({date:dateFromBcb(row.data),rate:Number(row.valor)/100}));
        if (rates.some(rate=>!/^\d{4}-\d{2}-\d{2}$/.test(rate.date) || !Number.isFinite(rate.rate))) throw Error('Série de CDI inválida.');
        return rates;
      } finally { clearTimeout(timer); }
    }));
    const rates = result.flat().filter(row=>row.date<=now).sort((a,b)=>a.date.localeCompare(b.date));
    if (!rates.length) throw Error('O CDI ainda não foi publicado para o período.');
    Object.assign(cdiHistory,{from,rates,last:rates.at(-1).date});
    try { localStorage.setItem('em-dia-cdi-history-v1',JSON.stringify({from,rates,last:cdiHistory.last})); } catch {}
  } catch {
    cdiHistory.error=true;
  } finally {
    cdiHistory.loading=false;
    if (page==='investimentos') renderInvestments();
  }
}
function accruedInvestment(item,asOf=today()) {
  if (!item.lots?.length || !cdiHistory.from || item.lots.some(lot=>lot.date<cdiHistory.from)) return null;
  return item.lots.reduce((sum,lot)=>{
    if (lot.date>asOf) return sum;
    let factor=1;
    for (const day of cdiHistory.rates) {
      if (day.date>=lot.date && day.date<=asOf) factor*=1+day.rate*item.cdi/100;
    }
    const gross=lot.amount*(factor-1);
    if (!Number.isFinite(gross)) return sum;
    const calendarDays=Math.round((Date.parse(asOf)-Date.parse(lot.date))/86400000);
    const irRate=calendarDays<=180 ? .225 : calendarDays<=360 ? .20 : calendarDays<=720 ? .175 : .15;
    const iofRate=Math.min(100,Math.max(0,Math.floor((30-calendarDays)*100/30)))/100;
    const taxable=item.taxTreatment==='fixed';
    const iof=taxable ? Math.min(Math.max(0,gross)*iofRate,(lot.amount+gross)*calendarDays*.01) : 0;
    const ir=taxable ? Math.max(0,gross-iof)*irRate : 0;
    return {principal:sum.principal+lot.amount,gross:sum.gross+gross,
      tax:sum.tax+iof+ir,net:taxable ? sum.net+gross-iof-ir : null};
  },{principal:item.untrackedBalance ?? 0,gross:0,tax:0,net:0});
}
function addContribution(lot) {
  const node = $('#contributionTemplate').content.firstElementChild.cloneNode(true);
  const fields = node.querySelectorAll('input');
  fields[0].value = lot?.date ?? '';
  fields[0].max = today();
  fields[1].value = lot ? (lot.amount/100).toFixed(2).replace('.',',') : '';
  node.querySelector('button').onclick=()=>node.remove();
  $('#investmentContributions').append(node);
}
$('#addContribution')?.addEventListener('click',()=>addContribution());
function storeInvestments(next) { return updateDetails({investments:next}); }
function openInvestment(id) {
  const item = investments.find(investment=>investment.id===id);
  investmentId = item?.id ?? null;
  const form = $('#investmentForm');
  form.reset();
  const decimal = value => value == null ? '' : (value/100).toFixed(2).replace('.',',');
  form.elements.bank.value = item?.bank ?? '';
  form.elements.product.value = item?.product ?? '';
  form.elements.balance.value = decimal(item?.balance);
  form.elements.cdi.value = item ? String(item.cdi).replace('.',',') : '100';
  form.elements.yield.value = decimal(item?.yield);
  form.elements.redeemable.value = decimal(item?.redeemable);
  form.elements.trackingSince.value = item?.trackingSince ?? '';
  form.elements.trackingSince.max = today();
  form.elements.guarantee.checked = item?.guarantee ?? false;
  form.elements.taxTreatment.value = item?.taxTreatment ?? '';
  $('#investmentContributions').replaceChildren();
  for (const lot of item?.lots ?? []) addContribution(lot);
  $('#removeInvestment').hidden = !item;
  $('#investmentError').textContent = '';
  $('#investmentEditor').showModal();
}
function validInvestment(item) {
  const text = (value,length) => typeof value==='string' && value.trim() && value.length<=length;
  const cents = value => Number.isSafeInteger(value) && value>=0 && value<=100000000000;
  return item && typeof item.id==='string' && /^[\w-]{1,100}$/.test(item.id)
    && text(item.bank,45) && text(item.product,65)
    && (item.untrackedBalance===undefined || cents(item.untrackedBalance))
    && cents(item.balance) && Number.isFinite(item.cdi) && item.cdi>0 && item.cdi<=1000
    && (item.yield===null || cents(item.yield))
    && (item.redeemable===null || cents(item.redeemable))
    && (item.netYield==null || cents(item.netYield))
    && (item.redemptionUpdatedAt===undefined || typeof item.redemptionUpdatedAt==='string' && Number.isFinite(Date.parse(item.redemptionUpdatedAt)))
    && [null,'bruto','líquido'].includes(item.yieldType) && typeof item.guarantee==='boolean'
    && (item.trackingSince===undefined || validLot({amount:1,date:item.trackingSince}))
    && (item.lots===undefined || Array.isArray(item.lots) && item.lots.length<=300 && item.lots.every(validLot))
    && [undefined,'','fixed'].includes(item.taxTreatment);
}
async function importInvestments(event) {
  try {
    const file = event.currentTarget.files[0];
    if (!file) return;
    if (file.size>1000000) throw Error('Arquivo grande demais.');
    const incoming = JSON.parse(await file.text()).investments;
    if (!Array.isArray(incoming) || !incoming.length || !incoming.every(validInvestment)) throw Error('Arquivo de investimentos inválido.');
    const existing = new Map(investments.map(item=>[item.id,item]));
    let added = 0;
    for (const item of incoming) {
      if (existing.has(item.id)) continue;
      existing.set(item.id,item);
      added+=1;
    }
    if (added) await storeInvestments([...existing.values()]);
    $('#investmentImportStatus').textContent = added ? added+' investimento(s) importado(s).' : 'Esses investimentos já estão cadastrados.';
  } catch (error) {
    $('#investmentImportStatus').textContent = error.message || 'Não consegui importar.';
  } finally {event.target.value='';}
}
$('#investmentForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const fields = event.currentTarget.elements;
  const optional = field => field.value.trim() ? parseCardAmount(field.value) : null;
  const current = investments.find(item=>item.id===investmentId);
  const lots = [...$('#investmentContributions').children].map(node=>{
    const [date,amount] = node.querySelectorAll('input');
    return {date:date.value,amount:parseCardAmount(amount.value)};
  });
  const item = {
    id:investmentId ?? uniqueId(), bank:fields.bank.value.trim(),product:fields.product.value.trim(),
    balance:parseCardAmount(fields.balance.value),cdi:Number(fields.cdi.value.trim().replace(',','.')),
    yield:optional(fields.yield),yieldType:current?.yieldType ?? null,redeemable:optional(fields.redeemable),guarantee:fields.guarantee.checked,
    ...(fields.trackingSince.value ? {trackingSince:fields.trackingSince.value} : {}),
    ...(current?.untrackedBalance!=null ? {untrackedBalance:current.untrackedBalance} : {}),
    lots,taxTreatment:fields.taxTreatment.value,netYield:current?.netYield ?? null,
    redemptionUpdatedAt:current?.redemptionUpdatedAt
  };
  if (!validInvestment(item)) {
    $('#investmentError').textContent = 'Confira os campos, as datas dos aportes e o valor disponível para resgate.';
    return;
  }
  try {
    await storeInvestments(investmentId ? investments.map(existing=>existing.id===investmentId?item:existing) : [...investments,item]);
    $('#investmentEditor').close();
  } catch(error) {$('#investmentError').textContent = error.message || 'Não foi possível sincronizar.';}
});
$('#removeInvestment')?.addEventListener('click',async ()=>{
  if (!investmentId || !confirm('Excluir este investimento?')) return;
  try {
    await storeInvestments(investments.filter(item=>item.id!==investmentId));
    $('#investmentEditor').close();
  } catch(error) {$('#investmentError').textContent = error.message || 'Não foi possível sincronizar.';}
});
// Tile order in banks/brands.png. Sources: rzmt/logos-bancos-br (Open Finance and bank sites).
const bankBrands = [
  ['nubank','Nubank','#820ad1',['nu']],
  ['itau','Itaú','#ef7300',['itau']],
  ['banrisul','Banrisul','#005bac',[]],
  ['bb','Banco do Brasil','#2856cf',['bb','banco do brasil']],
  ['caixa','Caixa','#0075b9',['cef','caixa economica']],
  ['bradesco','Bradesco','#c81950',[]],
  ['santander','Santander','#d80613',[]],
  ['inter','Inter','#ed6900',['banco inter']],
  ['picpay','PicPay','#0a9564',['pic pay']],
  ['mercadopago','Mercado Pago','#007de0',['mp','mercado pago']],
  ['c6','C6 Bank','#363637',['c6']],
  ['btg','BTG Pactual','#185ba8',['btg']],
  ['sicredi','Sicredi','#458724',[]],
  ['sicoob','Sicoob','#007b77',[]],
  ['neon','Neon','#007ead',[]],
  ['pagbank','PagBank','#957c00',['pagseguro','pag bank']],
  ['bmg','BMG','#eb6608',['banco bmg']],
  ['safra','Safra','#14254f',[]],
  ['brb','BRB','#075abb',['banco de brasilia']],
  ['sofisa','Sofisa','#267964',[]],
  ['infinitepay','InfinitePay','#548700',['infinite pay','cloudwalk']]
].map(([id,label,color,aliases],tile)=>({id,label,color,aliases,tile}));
const normalizeBrand = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const validBrandColor = value => typeof value==='string' && /^#[\da-f]{6}$/i.test(value);
const validBrandLogo = value => typeof value==='string' && value.length<=5000
  && /^data:image\/(?:webp|jpeg|png);base64,[a-z0-9+/]+={0,2}$/i.test(value);
function brandFor(name,appearance) {
  const words = ' '+normalizeBrand(name)+' ';
  const brand = bankBrands.find(item=>item.id===appearance?.institution)
    ?? bankBrands.find(item=>[item.label,...item.aliases].some(alias=>words.includes(' '+normalizeBrand(alias)+' ')));
  const customLogo = validBrandLogo(appearance?.logo) ? appearance.logo : '';
  const initials = String(name).trim().split(/\s+/).slice(0,2).map(word=>[...word][0] ?? '').join('').toUpperCase() || '–';
  return {brand,customLogo,initials,color:validBrandColor(appearance?.color) ? appearance.color : brand?.color ?? '#515fb2'};
}
function brandBadge({brand,customLogo,initials}) {
  const tile = brand?.tile;
  const mark = customLogo ? '<img src="'+customLogo+'" alt="">'
    : brand ? '<span class="bank-mark" style="background-position:'+(tile%5*25)+'% '+(Math.floor(tile/5)*25)+'%"></span>'
    : escape(initials);
  return '<span class="brand-badge" aria-hidden="true">'+mark+'</span>';
}
async function prepareBrandImage(file) {
  if (!/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size>5000000) {
    throw Error('Escolha uma imagem PNG, JPG ou WebP de até 5 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    if (picture.naturalWidth * picture.naturalHeight > 25000000) throw Error('A imagem é muito grande.');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    for (const size of [64,48,32]) {
      canvas.width = canvas.height = size;
      const scale = size / Math.max(picture.naturalWidth,picture.naturalHeight);
      const width = picture.naturalWidth * scale;
      const height = picture.naturalHeight * scale;
      context.drawImage(picture,(size-width)/2,(size-height)/2,width,height);
      const logo = canvas.toDataURL('image/webp',.8);
      if (validBrandLogo(logo)) return logo;
    }
    throw Error('Escolha uma imagem mais simples para o logotipo.');
  } finally { URL.revokeObjectURL(url); }
}
function openBrandEditor(form,getName,appearance) {
  const root = form.querySelector('[data-brand-editor]');
  root.innerHTML = '<div class="brand-preview" aria-live="polite"></div><details>'
    +'<summary>Personalizar banco e aparência</summary>'
    +'<label>Instituição <select name="institution"><option value="">Reconhecer pelo nome</option>'
    +bankBrands.map(item=>'<option value="'+item.id+'">'+item.label+'</option>').join('')+'</select></label>'
    +'<div class="brand-actions"><label>Cor <input type="color" name="brandColor" aria-label="Cor personalizada"></label>'
    +'<button type="button" class="card-secondary" data-brand-reset>Cor automática</button></div>'
    +'<label>Imagem do logotipo <input type="file" name="brandLogo" accept="image/png,image/jpeg,image/webp"></label>'
    +'<button type="button" class="card-secondary" data-brand-remove>Remover imagem personalizada</button>'
    +'<p class="form-error" role="status"></p></details>';
  const {institution,brandColor,brandLogo} = form.elements;
  const remove = root.querySelector('[data-brand-remove]');
  const status = root.querySelector('.form-error');
  let logo = validBrandLogo(appearance?.logo) ? appearance.logo : '';
  let color = validBrandColor(appearance?.color) ? appearance.color : '';
  institution.value = bankBrands.some(item=>item.id===appearance?.institution) ? appearance.institution : '';
  const readAppearance = ()=>({institution:institution.value,color,logo});
  root.readAppearance = readAppearance;
  const updatePreview = ()=>{
    const name = getName().trim();
    const info = brandFor(name,readAppearance());
    const preview = root.querySelector('.brand-preview');
    preview.style.setProperty('--bank-color',info.color);
    preview.innerHTML = brandBadge(info)+'<div><strong>'+escape(name || 'Aparência')+'</strong><small>'
      +escape(info.brand?.label ?? 'Personalize sua conta ou cartão')+'</small></div>';
    brandColor.value = info.color;
    remove.hidden = !logo;
  };
  form.oninput = event=>{
    if (event.target===brandColor) color = brandColor.value;
    if (event.target!==brandLogo) updatePreview();
  };
  institution.onchange = updatePreview;
  root.querySelector('[data-brand-reset]').onclick = ()=>{color=''; updatePreview();};
  remove.onclick = ()=>{logo=''; brandLogo.value=''; updatePreview();};
  brandLogo.onchange = async ()=>{
    const file = brandLogo.files[0];
    if (!file) return;
    brandLogo.setCustomValidity('Aguarde o preparo da imagem.');
    status.textContent = '';
    try {
      const image = await prepareBrandImage(file);
      if (brandLogo.files[0]===file) logo = image;
    } catch(error) {
      if (brandLogo.files[0]===file) status.textContent = error.message || 'Não foi possível abrir essa imagem.';
    } finally {
      if (brandLogo.files[0]===file) {
        brandLogo.value = '';
        brandLogo.setCustomValidity('');
        updatePreview();
      }
    }
  };
  updatePreview();
}
function savedBrand(form) {
  const value = form.querySelector('[data-brand-editor]').readAppearance();
  return value.institution || value.color || value.logo ? value : undefined;
}
function setWalletTheme(color) {
  const root = document.documentElement;
  root.classList.toggle('wallet-theme',!!color);
  const theme = $('meta[name="theme-color"]');
  const nextColor = color || '#ffffff';
  if (theme?.content!==nextColor) theme?.setAttribute('content',nextColor);
  if (!color) {
    root.style.removeProperty('--wallet-color');
    root.style.removeProperty('--wallet-on-color');
    return;
  }
  const rgb = color.slice(1).match(/.{2}/g).map(byte=>parseInt(byte,16)/255);
  const linear = rgb.map(channel=>channel<=.04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4);
  const luminance = .2126*linear[0]+.7152*linear[1]+.0722*linear[2];
  root.style.setProperty('--wallet-color',color);
  root.style.setProperty('--wallet-on-color',luminance>.179 ? '#000000' : '#ffffff');
}
function walletSelector(kind, items, selected, getBrand, label) {
  const attribute = 'data-select-'+kind;
  return '<div class="wallet-selector" role="group" aria-label="'+label+'">'
    +'<button class="wallet-all" type="button" '+attribute+'="all" aria-pressed="'+!selected+'">'
    +dashboardIcon(kind==='card'?'card':'bank')+'<span>Geral</span></button>'
    +items.map(item=>'<button type="button" '+attribute+'="'+escape(item.id)+'" aria-pressed="'+(item.id===selected?.id)+'">'
      +brandBadge(getBrand(item))+'<span>'+escape(item.name)+'</span></button>').join('')+'</div>';
}
function walletOverview(label, total, rows, emptyLabel, action='') {
  return '<section class="wallet-overview-total"><h3>'+label+'</h3><strong>'+money(total)+'</strong>'+action+'</section>'
    +(rows.length ? '<div class="wallet-overview-grid">'+rows.join('')+'</div>' : empty(emptyLabel));
}
function walletOverviewTile(kind, item, brand, value, detail) {
  return '<button type="button" class="wallet-overview-tile" data-select-'+kind+'="'+escape(item.id)+'" style="--bank-color:'+brand.color+'">'
    +'<span class="wallet-tile-top">'+brandBadge(brand)+'<span class="wallet-tile-arrow" aria-hidden="true">↗</span></span>'
    +'<span class="wallet-tile-name">'+escape(item.name)+'</span>'
    +'<span class="wallet-tile-numbers"><strong>'+money(value)+'</strong><small>'+escape(detail)+'</small></span></button>';
}
function restoreWalletStrip(position) {
  const strip = $('#view').querySelector('.wallet-selector');
  if (strip) strip.scrollLeft=position;
}
function renderCards() {
  const cards = [...defaultCards,...customCards];
  const card = cardFor(selectedCardId);
  const scrollLeft = $('#view').querySelector('.wallet-selector')?.scrollLeft ?? 0;
  const getBrand = item=>brandFor(item.name,cardBrands[item.id]);
  const top = '<section class="wallet-top" aria-labelledby="walletTitle">'
    +'<div class="section-head"><h2 id="walletTitle">Cartões de crédito</h2><button class="wallet-add" data-card-add>+ Novo cartão</button></div>'
    +walletSelector('card',cards,card,getBrand,'Escolher cartão');
  if (!card) {
    setWalletTheme();
    const dueByCard = new Map();
    for (const row of rowsOfMonth()) {
      if (row.type==='debt' && !row.paid && row.cardId) {
        dueByCard.set(row.cardId,(dueByCard.get(row.cardId) ?? 0)+row.amount);
      }
    }
    const amounts = cards.map(item=>({item,amount:dueByCard.get(item.id) ?? 0}));
    const overview = amounts.map(({item,amount})=>walletOverviewTile('card',item,getBrand(item),amount,
      'Vence em '+dateLabel(shifted(month+'-'+item.day,0))));
    $('#view').innerHTML='<section class="wallet wallet-overview">'+top+'</section>'
      +walletOverview('Total das faturas em aberto no mês',sum(amounts),overview,'Nenhum cartão cadastrado.')+'</section>';
    restoreWalletStrip(scrollLeft);
    return;
  }

  const purchases = data.rows.filter(row=>row.type==='debt' && row.cardId===card.id);
  const monthRows = purchases.filter(row=>row.date.startsWith(month+'-'));
  const used = sum(purchases.filter(row=>!row.paid));
  const invoice = sum(monthRows.filter(row=>!row.paid));
  const limit = limits[card.id] ?? card.limit;
  const hasLimit = Number.isSafeInteger(limit);
  const available = hasLimit ? money(limit-used) : 'A informar';
  const percent = hasLimit && limit>0 ? Math.min(100,Math.round(100*used/limit)) : null;
  const id = escape(card.id);
  const info = brandFor(card.name,cardBrands[card.id]);
  setWalletTheme(info.color);
  const dueDate = shifted(month+'-'+card.day,0);
  const days = new Map();
  for (const row of [...monthRows].sort((a,b)=>a.date.localeCompare(b.date))) {
    if (!days.has(row.date)) days.set(row.date,[]);
    days.get(row.date).push(row);
  }
  const movements = [...days].map(([date,rows])=>'<section class="wallet-day"><h3>Vencimento em '+dateLabel(date)+'</h3>'+list(rows)+'</section>').join('');

  $('#view').innerHTML = '<section class="wallet">'+top
    +'<article class="wallet-card"><svg class="wallet-doodle" aria-hidden="true" viewBox="0 0 200 140" fill="none">'
    +'<path d="M22 100C49 107 60 25 113 29s36 79 78 37M40 127c30 1 51-44 81-40 24 4 29 30 57 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
    +'<circle cx="151" cy="49" r="35" stroke="currentColor" stroke-width="1.5"/><path d="M35 35h20m-10-10v20m123 70h14m-7-7v14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    +'<div class="wallet-invoice"><p>Fatura em aberto <span class="wallet-card-name">'+escape(card.name)+'</span></p><strong>'+money(invoice)+'</strong><small>Vence em '+dateLabel(dueDate)+'</small></div>'
    +'<div class="wallet-art" aria-hidden="true">'+brandBadge(info)+'<span class="wallet-chip"></span><span class="wallet-art-line"></span></div></article></section>'
    +'<section class="wallet-limits"><div class="wallet-available"><h3>Limite disponível estimado</h3><strong>'+available+'</strong></div>'
    +(percent!==null ? '<progress value="'+percent+'" max="100" aria-label="Proporção do limite comprometido"></progress>' : '')
    +'<dl class="wallet-limit-values"><div><dt>Comprometido</dt><dd>'+money(used)+'</dd></div><div><dt>Limite total</dt><dd>'+(hasLimit?money(limit):'A informar')+'</dd></div></dl></section>'
    +'<section class="wallet-quick" aria-labelledby="walletActions"><h3 id="walletActions">Ações do cartão</h3>'
    +'<div class="wallet-actions"><button class="wallet-purchase" data-card-purchase="'+id+'"><span>'+dashboardIcon('card')+'</span>Lançar compra</button>'
    +'<button data-card-limit="'+id+'"><span>'+dashboardIcon('debt')+'</span>Editar cartão</button>'
    +(hasLimit ? '<button data-card-increase="'+id+'"><span>'+dashboardIcon('chart')+'</span>Registrar aumento</button>' : '')
    +'</div></section>'
    +'<section class="wallet-movements"><div class="section-head"><h3>Movimentações do mês</h3>'+dashboardIcon('statement')+'</div>'
    +(movements || empty('Nenhuma compra ou parcela registrada neste mês.'))+'</section></section>';
  const strip = $('#view').querySelector('.wallet-selector');
  if (strip) strip.scrollLeft=scrollLeft;
}
function parseCardAmount(value) {
  const input = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(input)) return NaN;
  const amount = Math.round(Number(input.replace(/\./g,'').replace(',','.'))*100);
  return Number.isSafeInteger(amount) && amount <= 100000000000 ? amount : NaN;
}
function openAddCard() {
  const form = $('#addCardForm');
  form.reset();
  openBrandEditor(form,()=>form.elements.cardName.value);
  $('#addCardError').textContent = '';
  $('#addCardEditor').showModal();
}
$('#addCardForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const fields = event.currentTarget.elements;
  const name = fields.cardName.value.trim();
  const day = Number(fields.dueDay.value);
  const raw = fields.cardLimit.value.trim();
  const limit = raw ? parseCardAmount(raw) : null;
  const error = $('#addCardError');
  if (!name || name.length>45 || !Number.isInteger(day) || day<1 || day>31 || (raw && !Number.isFinite(limit))) {
    error.textContent = 'Confira o nome, o limite e o dia de vencimento, de 1 a 31.';
    return;
  }
  const next = [...customCards,{id:uniqueId(),name,day:String(day).padStart(2,'0'),limit}];
  try {
    const appearance = savedBrand(event.currentTarget);
    await updateDetails({customCards:next,...(appearance ? {cardBrands:{...cardBrands,[next.at(-1).id]:appearance}} : {})});
  } catch(failure) {
    error.textContent = failure.message || 'Não foi possível sincronizar.';
    return;
  }
  selectedCardId=next.at(-1).id;
  $('#addCardEditor').close();
  render();
  $('#view').querySelector('[data-select-card][aria-pressed="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
});
function openCardLimit(card,increase=false) {
  cardId = card.id;
  const value = limits[card.id] ?? card.limit;
  $('#limitTitle').textContent = (increase ? 'Registrar aumento · ' : 'Editar · ')+card.name;
  const form = $('#cardLimitForm');
  form.dataset.increase = String(increase);
  $('#limitLabel').textContent = increase ? 'Valor do aumento em reais' : 'Limite total em reais';
  form.elements.limit.value = !increase && Number.isSafeInteger(value) ? (value/100).toFixed(2).replace('.',',') : '';
  form.elements.limit.required = increase;
  form.elements.limit.placeholder = increase ? '0,00' : 'Opcional';
  $('#limitPreview').hidden = !increase;
  $('#limitPreview').textContent = increase ? 'Limite atual '+money(value) : '';
  form.querySelector('[data-brand-editor]').hidden = increase;
  if (!increase) openBrandEditor(form,()=>card.name,cardBrands[card.id]);
  $('#limitError').textContent = '';
  $('#cardLimitEditor').showModal();
}
function openPurchase(card) {
  cardId = card.id;
  const form = $('#purchaseForm');
  form.reset();
  $('#purchaseTitle').textContent = 'Nova compra · '+card.name;
  form.elements.firstMonth.value = nextDueDate(card.day,today()).slice(0,7);
  $('#purchaseDue').textContent = 'Vence dia '+card.day+'. Escolha o mês da primeira fatura.';
  $('#purchaseError').textContent = '';
  $('#purchaseTotal').textContent = '';
  $('#purchaseImpact').hidden=true;
  $('#purchaseImpact').open=false;
  $('#purchaseImpactDetails').replaceChildren();
  $('#purchaseEditor').showModal();
}
function nextDueDate(day,date) {
  const due = date.slice(0,7)+'-'+String(day).padStart(2,'0');
  return shifted(due,shifted(due,0)<date ? 1 : 0);
}
function createDebtRows({name,date,amounts,card,paid=false}) {
  const total = amounts.length;
  const seriesId = total>1 ? uniqueId() : null;
  return amounts.map((amount,i)=>({
    id:uniqueId(),type:'debt',name,amount,...(seriesId ? {seriesId} : {}),
    date:shifted(date,i),current:i+1,total,paid:paid && i===0,
    ...(card ? {cardId:card.id,cardName:card.name} : {})
  }));
}
function splitPurchaseAmount(amount,count) {
  const portion = Math.floor(amount/count);
  const remainder = amount % count;
  return Array.from({length:count},(_,index)=>portion+(index<remainder ? 1 : 0));
}
const chatAmountPattern = /(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:[.,]\d{1,2}\b)?/gi;
function parseChatAmount(value) {
  const raw = value.replace(/^R\$\s*/i,'').trim();
  return parseCardAmount(raw.includes(',') ? raw : raw.replace(/\.(\d{1,2})$/,',$1'));
}
function chatDate(day,monthNumber,year,date) {
  if (!monthNumber) {
    if (day<1 || day>31) throw Error('Informe um dia entre 1 e 31.');
    return nextDueDate(day,date);
  }
  const monthKey = (year ?? date.slice(0,4))+'-'+monthNumber.padStart(2,'0');
  const iso = monthKey+'-'+String(day).padStart(2,'0');
  const parsed = new Date(iso+'T12:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10)!==iso) throw Error('Confira a data do vencimento.');
  return iso;
}
function parseChatDebt(message,date,cards) {
  let text = message.trim().replace(/^(?:adicionar|adiciona|lançar|lança|lancar|lanca|registrar|registra|comprei|nova dívida)\s+/i,'');
  const explicitDate = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/.exec(text);
  const namedDay = /\bdia\s+(\d{1,2})\b/i.exec(text);
  const due = explicitDate ?? namedDay;
  const requested = due ? chatDate(Number(due[1]),due[2],due[3],date) : null;
  if (due) text = text.replace(due[0],' ');
  const paid = /\bj[áa]\s+(?:paguei|pag[oa])\b/i.test(text);
  const cash = /(?:^|\s)[àa]\s+vista\b/i.test(text);
  text = text.replace(/\bj[áa]\s+(?:paguei|pag[oa])\b|(?:^|\s)[àa]\s+vista\b/gi,' ');
  const installments = /\b(\d{1,3})\s*(?:x|vezes|parcelas?)\b(?:\s+de\b)?/i.exec(text);
  const count = installments ? Number(installments[1]) : 1;
  if (count<1 || count>120 || (cash && count>1)) throw Error('Confira se é à vista ou parcelado em até 120 vezes.');
  const perInstallment = /\bde\s*$/i.test(installments?.[0] ?? '') || /\b(?:por parcela|cada parcela|cada)\b/i.test(text);
  if (installments) text = text.replace(installments[0],' ');
  text = text.replace(/\b(?:por parcela|cada parcela|cada)\b/gi,' ').trim();
  const cardHint = Array.from(text.matchAll(/\s+(?:no|na|pelo|pela|com(?:\s+o)?|cart[ãa]o)\s+/gi)).at(-1);
  let card;
  if (cardHint) {
    const name = normalizeBrand(text.slice(cardHint.index+cardHint[0].length).replace(/^cart[ãa]o\s+/i,''));
    const exact = cards.filter(item=>normalizeBrand(item.name)===name);
    const brand = brandFor(name).brand;
    const matches = exact.length ? exact : cards.filter(item=>brand && brandFor(item.name).brand===brand);
    const before = text.slice(0,cardHint.index);
    if (matches.length===1 && /\d/.test(before)) {
      card = matches[0];
      text = before;
    } else if (/\d/.test(before) || /cart[ãa]o/i.test(text.slice(cardHint.index))) {
      throw Error(matches.length>1 ? 'Especifique o nome do cartão como ele aparece em Cartões.' : 'Não encontrei esse cartão. Confira o nome cadastrado em Cartões.');
    }
  }
  const prices = Array.from(text.matchAll(chatAmountPattern));
  const explicitPrices = prices.filter(item=>/^R\$|[.,]\d{1,2}$/i.test(item[0]));
  if (explicitPrices.length>1 || /[-−]\s*(?:R\$\s*)?\d/.test(text)) throw Error('Informe um único valor positivo.');
  const price = explicitPrices[0] ?? prices.at(-1);
  const amount = price && parseChatAmount(price[0]);
  if (!amount || !Number.isFinite(amount)) throw Error('Informe um valor, como R$ 120,00.');
  const name = (text.slice(0,price.index)+' '+text.slice(price.index+price[0].length))
    .replace(/(?:\b(?:de|em|por|total|valor|parcelado)\s*)+$/i,'').replace(/\s+/g,' ').trim()
    .replace(/[:;,–-]+$/,'').trim();
  if (!name || name.length>120) throw Error('Informe o nome da dívida, como “Internet R$ 89,90”.');
  if (paid && (count>1 || card)) throw Error('Para dar baixa em parcelas, use “Marcar [nome] como paga” depois do lançamento.');
  if (card && due && Number(due[1])!==Number(card.day)) throw Error(card.name+' vence dia '+card.day+'. Informe o dia do cartão para escolher a primeira fatura.');
  if (!perInstallment && amount<count) throw Error('O valor total precisa cobrir pelo menos um centavo por parcela.');
  const billing = card ? (requested ?? nextDueDate(card.day,date)).slice(0,7)+'-'+card.day : (requested ?? date);
  const amounts = perInstallment ? Array(count).fill(amount) : splitPurchaseAmount(amount,count);
  return {name,date:billing,amounts,card,paid};
}
function chatDebtCommand(message) {
  const text = message.trim();
  const command = /^(quais(?:\s+s[aã]o)?|listar?|ver|mostrar?|buscar?|procurar?|excluir?|apagar?|remover?|editar?|alterar?|mudar?|trocar?|marcar?|pagar?|reabrir?|reabre)(?:\s+|$)/i.exec(text);
  if (!command) return null;
  const verb = normalizeBrand(command[1]);
  const action = /^(exclui|apaga|remove)/.test(verb) ? 'delete'
    : /^(paga|marca|reabr)/.test(verb) ? 'payment'
    : /^(edit|alter|mud|troc)/.test(verb) ? 'edit' : 'search';
  let query = text.slice(command[0].length).replace(/^(?:a\s+|as\s+)?d[íi]vidas?(?:\s+(?:de|da|do))?(?:\s+|$)/i,'');
  if (action==='delete') query = query.replace(/\s+(?:e\s+)?(?:as\s+)?(?:parcelas?\s+)?(?:futuras|pr[oó]ximas)\s*$/i,'');
  const day = /\bdia\s+(\d{1,2})\b/i.exec(query);
  if (day) query = query.replace(day[0],' ');
  const scope = /\b(?:em aberto|n[ãa]o pagas?)\b/i.test(query) ? 'open' : /\bpagas?\b/i.test(query) ? 'paid' : '';
  const paid = !/^reabr/.test(verb) && !/\b(?:n[ãa]o\s+pag[ao]|em\s+aberto)\b/i.test(query);
  let change = null;
  if (action==='edit') {
    const match = /^(?:o\s+)?(nome|valor)(?:\s+d[aeo])?\s+(.+?)\s+para\s+(.+)$/i.exec(query);
    if (match) {
      query = match[2];
      const value = match[3].trim();
      if (normalizeBrand(match[1])==='nome') {
        if (value.length>120) throw Error('O novo nome pode ter até 120 caracteres.');
        change = {name:value};
      } else {
        const amount = parseChatAmount(value);
        if (!Number.isFinite(amount) || amount<=0) throw Error('Informe um novo valor positivo, como R$ 120,00.');
        change = {amount};
      }
    }
  }
  query = query.replace(/\s+(?:como\s+)?(?:n[ãa]o\s+)?pag[ao]s?\s*$/i,'')
    .replace(/(?:^|\s)(?:em aberto|n[ãa]o pagas?|pagas?)\s*$/i,'').trim().replace(/^["“]|["”]$/g,'').trim();
  return {action,query,day:day && Number(day[1]),scope:action==='search' ? scope : '',paid,change};
}
function chatResults(command,rows,activeMonth) {
  const query = normalizeBrand(command.query);
  return rows.filter(row=>row.type==='debt' && (!query || normalizeBrand(row.name).includes(query))
    && (!command.day || Number(row.date.slice(-2))===command.day)
    && (!command.scope || row.paid===(command.scope==='paid'))
    && (query || row.date.startsWith(activeMonth+'-')))
    .sort((a,b)=>Number(b.date.startsWith(activeMonth))-Number(a.date.startsWith(activeMonth))
      || Number(a.paid)-Number(b.paid) || a.date.localeCompare(b.date));
}
let chatDraft = null;
let chatAction = null;
const debtChatForm = $('#debtChatForm');
function resetDebtChatPreview() {
  chatDraft = chatAction = null;
  $('#debtChatPreview').hidden = true;
  $('#saveDebtChat').hidden = true;
  $('#debtChatError').textContent = '';
}
function openDebtChat() {
  debtChatForm.reset();
  resetDebtChatPreview();
  $('#debtChat').showModal();
}
debtChatForm.addEventListener('input',resetDebtChatPreview);
debtChatForm.addEventListener('submit',event=>{
  event.preventDefault();
  resetDebtChatPreview();
  const preview = $('#debtChatPreview');
  const text = debtChatForm.elements.message.value;
  try {
    const command = chatDebtCommand(text);
    if (command) {
      if (!command.query && command.action!=='search') throw Error('Informe o nome da dívida que você quer alterar.');
      const matches = chatResults(command,data.rows,month);
      if (!matches.length) throw Error('Nenhuma dívida encontrada. Confira o nome ou o mês selecionado.');
      chatAction = command;
      const label = {search:'Abrir',edit:'Editar',delete:'Excluir',payment:command.paid?'Dar baixa':'Reabrir'}[command.action];
      preview.innerHTML = '<p>'+matches.length+' '+(matches.length===1?'dívida encontrada':'dívidas encontradas')+'</p>'
        +matches.slice(0,12).map(row=>'<button type="button" class="chat-match" data-chat-row="'+escape(row.id)+'"><strong>'
          +escape(row.name)+' · '+money(row.amount)+'</strong><small>'+label+' · '+row.date.split('-').reverse().join('/')
          +(row.total>1?' · '+row.current+'/'+row.total:'')+(row.paid?' · Paga':' · Em aberto')+'</small></button>').join('')
        +(matches.length>12 ? '<p class="note">Mostrando 12 resultados. Inclua mais detalhes para refinar a busca.</p>' : '');
    } else {
      const draft = parseChatDebt(text,today(),[...defaultCards,...customCards]);
      chatDraft = draft;
      const {name,date,amounts,card,paid} = draft;
      const range = Math.min(...amounts)===Math.max(...amounts) ? money(amounts[0])
        : money(Math.min(...amounts))+' a '+money(Math.max(...amounts));
      preview.innerHTML = '<strong>'+escape(name)+'</strong><p>'+amounts.length+'× de '+range+' · Total '+money(amounts.reduce((sum,amount)=>sum+amount,0))
        +'</p><small>'+escape(card?.name ?? 'Sem cartão')+' · '+(amounts.length>1?'Primeira parcela ':'Vencimento ')
        +shifted(date,0).split('-').reverse().join('/')+(paid?' · Paga':'')+'</small>';
      $('#saveDebtChat').hidden = false;
    }
    preview.hidden = false;
  } catch(error) { $('#debtChatError').textContent = error.message; }
});
$('#debtChatPreview').addEventListener('click',event=>{
  const id = event.target.closest('[data-chat-row]')?.dataset.chatRow;
  const row = data.rows.find(item=>item.id===id);
  if (!row || !chatAction) return;
  const {action,paid,change} = chatAction;
  $('#debtChat').close();
  openEditor(row,'debt');
  const fields = $('#entry').elements;
  if (change?.name) fields.name.value = change.name;
  if (change?.amount) fields.amount.value = (change.amount/100).toFixed(2).replace('.',',');
  if (action==='payment') fields.paid.checked = paid;
  if (action==='delete') $('#remove').click();
});
$('#saveDebtChat').addEventListener('click',async event=>{
  const button = event.currentTarget;
  if (!chatDraft || busy || button.disabled) return;
  const rows = createDebtRows(chatDraft);
  button.disabled = true;
  try {
    if (!await save([...data.rows,...rows])) {
      $('#debtChatError').textContent = $('#notice').textContent || 'Aguarde a sincronização e tente novamente.';
      return;
    }
    $('#debtChat').close();
    resetDebtChatPreview();
    navigate('dividas',{viewMonth:rows[0].date.slice(0,7),viewPeriod:debtPeriod(rows[0].date)});
    message(rows.length===1 ? 'Dívida lançada.' : rows.length+' parcelas lançadas.');
  } finally { button.disabled = false; }
});
$('#cardLimitForm')?.addEventListener('input',event=>{
  const form = event.currentTarget;
  if (form.dataset.increase!=='true') return;
  const card = cardFor(cardId);
  const current = limits[card.id] ?? card.limit;
  const increase = parseCardAmount(form.elements.limit.value);
  $('#limitPreview').textContent = Number.isSafeInteger(increase) && increase>0
    ? 'Novo limite '+money(current+increase) : 'Limite atual '+money(current);
});
$('#cardLimitForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const raw = form.elements.limit.value.trim();
  const amount = raw ? parseCardAmount(raw) : null;
  const card = cardFor(cardId);
  if ((raw && !Number.isFinite(amount)) || !card) {
    $('#limitError').textContent = 'Informe um limite válido, como 790,00.';
    return;
  }
  if (form.dataset.increase==='true') {
    const current = limits[cardId] ?? card.limit;
    if (!Number.isSafeInteger(current) || !Number.isSafeInteger(amount) || amount<=0 || current+amount>100000000000) {
      $('#limitError').textContent = 'Informe um aumento válido.';
      return;
    }
    try {
      await updateDetails({limits:{...limits,[cardId]:current+amount}});
    } catch(error) {
      $('#limitError').textContent = error.message || 'Não foi possível sincronizar.';
      return;
    }
    $('#cardLimitEditor').close();
    render();
    message('Aumento de '+money(amount)+' registrado.');
    return;
  }
  const next = {...limits,[cardId]:amount};
  const appearance = savedBrand(form);
  const nextBrands = {...cardBrands};
  if (appearance) nextBrands[cardId] = appearance;
  else delete nextBrands[cardId];
  const nextCards = raw ? customCards : customCards.map(card=>card.id===cardId ? {...card,limit:null} : card);
  try {
    await updateDetails({limits:next,cardBrands:nextBrands,customCards:nextCards});
  } catch(error) {
    $('#limitError').textContent = error.message || 'Não foi possível sincronizar.';
    return;
  }
  $('#cardLimitEditor').close();
  render();
});
function purchaseImpact(card,first,amounts) {
  const openRows=data.rows.filter(row=>row.type==='debt' && row.cardId===card.id && !row.paid);
  const openByMonth=new Map();
  for (const row of openRows) {
    const key=row.date.slice(0,7);
    openByMonth.set(key,(openByMonth.get(key) ?? 0)+row.amount);
  }
  const limit=limits[card.id] ?? card.limit;
  const available=Number.isSafeInteger(limit) ? limit-sum(openRows)-amounts.reduce((a,b)=>a+b,0) : null;
  const monthly=amounts.map((amount,index)=>{
    const key=shifted(first+'-01',index).slice(0,7);
    const existing=openByMonth.get(key) ?? 0;
    return {key,amount,existing,total:existing+amount};
  });
  return {available,monthly};
}
function previewPurchaseImpact(card,first,amounts) {
  const impact=$('#purchaseImpact');
  impact.hidden=!card || !amounts?.length || !/^\d{4}-(0[1-9]|1[0-2])$/.test(first);
  if (impact.hidden) return;
  const {available,monthly}=purchaseImpact(card,first,amounts);
  const dates=new Intl.DateTimeFormat('pt-BR',{month:'short',year:'numeric',timeZone:'UTC'});
  const limit = available===null ? '<p>Cadastre o limite para ver quanto ficaria disponível.</p>'
    : '<dl class="purchase-impact-limit"><dt>'+(available<0?'Acima do limite estimado':'Limite livre estimado após a compra')+'</dt><dd>'+money(Math.abs(available))+'</dd></dl>';
  $('#purchaseImpactDetails').innerHTML=limit+'<p class="note">Com base nas parcelas em aberto registradas no Em Dia.</p>'
    +'<table><thead><tr><th scope="col">Fatura</th><th scope="col">Já lançada</th><th scope="col">Nova parcela</th><th scope="col">Estimativa</th></tr></thead><tbody>'
    +monthly.map(row=>'<tr><th scope="row">'+dates.format(new Date(row.key+'-01T00:00:00Z'))+'</th><td>'+money(row.existing)+'</td><td>+'+money(row.amount)+'</td><td><strong>'+money(row.total)+'</strong></td></tr>').join('')
    +'</tbody></table>';
}
$('#purchaseForm')?.addEventListener('input', event => {
  const fields = event.currentTarget.elements;
  const amount = parseChatAmount(fields.purchaseAmount.value);
  const total = Number(fields.parts.value);
  let preview = '';
  let amounts;
  if (amount>0 && Number.isInteger(total) && total>=1 && total<=120) {
    if (amount<total) {
      preview = 'O total informado precisa cobrir pelo menos R$ 0,01 por parcela.';
    } else {
      amounts = splitPurchaseAmount(amount,total);
      const groups = new Map();
      for (const value of amounts) groups.set(value,(groups.get(value) ?? 0)+1);
      preview = [...groups].map(([value,count])=>count+'× de '+money(value)).join(' + ')
        +' · Total '+money(amount);
    }
  }
  $('#purchaseTotal').textContent = preview;
  previewPurchaseImpact(cardFor(cardId),fields.firstMonth.value,amounts);
});
$('#purchaseForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = event.currentTarget.elements;
  const name = fields.description.value.trim();
  const amount = parseChatAmount(fields.purchaseAmount.value);
  const total = Number(fields.parts.value);
  const first = fields.firstMonth.value;
  const card = cardFor(cardId);
  if (!card || !name || !Number.isInteger(total) || total < 1 || total > 120 ||
      !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(first)) {
    $('#purchaseError').textContent = 'Confira a descrição, o valor total, as parcelas e o mês da primeira fatura.';
    return;
  }
  if (amount<total) {
    $('#purchaseError').textContent = 'O total informado precisa cobrir pelo menos R$ 0,01 por parcela.';
    return;
  }
  const rows = createDebtRows({name,date:first+'-'+card.day,amounts:splitPurchaseAmount(amount,total),card});
  const button = $('#savePurchase');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (!await save([...data.rows,...rows])) {
      $('#purchaseError').textContent = $('#notice').textContent || 'Aguarde a sincronização e tente novamente.';
      return;
    }
    $('#purchaseEditor').close();
    navigate('dividas',{viewMonth:first,viewPeriod:debtPeriod(rows[0].date)});
    message(total === 1 ? 'Compra lançada nas dívidas.' : total+' parcelas lançadas nas dívidas.');
  } finally {button.disabled = false;}
});
function renderBanks() {
  $('#month').textContent = 'Bancos';
  const previous = $('#view').querySelector('.wallet-selector')?.scrollLeft ?? 0;
  const bank = banks.find(item=>item.id===selectedBankId);
  const getBrand = item=>brandFor(item.name,item.appearance);
  const info = bank ? getBrand(bank) : null;
  setWalletTheme(info?.color);
  const top = '<section class="wallet-top" aria-labelledby="bankWalletTitle">'
    +'<div class="section-head"><h2 id="bankWalletTitle">Minhas contas</h2><button class="wallet-add" data-bank-add>+ Nova conta</button></div>'
    +walletSelector('bank',banks,bank,getBrand,'Escolher conta');
  if (!bank) {
    const overview = banks.map(item=>walletOverviewTile('bank',item,getBrand(item),item.amount,'Saldo informado'));
    $('#view').innerHTML='<section class="wallet wallet-overview bank-wallet">'+top+'</section>'
      +walletOverview('Saldo total das contas',sum(banks),overview,'Nenhuma conta cadastrada.',
        '<div class="bank-movement-actions"><button type="button" class="home-link" data-open-page="extrato">Ver extrato geral ›</button>'
        +(banks.length ? '<button type="button" class="home-link" data-bank-invest="">Investir</button>' : '')+'</div>')+'</section>';
    restoreWalletStrip(previous);
    return;
  }
  const id = escape(bank.id);
  const date = new Date(bank.updatedAt);
  const updated = Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(date) : '';
  const shortcuts = [
    ['statement','Ver extrato','data-open-page="extrato/'+id+'"'],
    ['chart','Investir','data-bank-invest="'+id+'"'],
    ['debt','Atualizar saldo','data-bank-id="'+id+'"'],
    ['income','Registrar saída','data-bank-out="'+id+'"']
  ];
  if (banks.length>=2) shortcuts.push(['transfer','Transferir','data-bank-transfer="'+id+'"']);
  $('#view').innerHTML='<section class="wallet bank-wallet">'+top
    +'<article class="wallet-card bank-wallet-card"><div class="wallet-invoice"><p>Saldo informado</p><span class="wallet-card-name">'+escape(bank.name)+'</span><strong>'+money(bank.amount)+'</strong>'
    +(updated?'<small>Atualizado em '+updated+'</small>':'')+'</div><div class="bank-wallet-emblem">'+brandBadge(info)+'</div></article></section>'
    +'<section class="wallet-quick"><h3>Ações da conta</h3><div class="wallet-actions bank-wallet-actions">'
    +shortcuts.map(([icon,label,action])=>'<button type="button" '+action+'><span>'+dashboardIcon(icon)+'</span>'+label+'</button>').join('')+'</div></section>'
    +'<section class="wallet-limits"><div class="wallet-available"><h3>Saldo total das contas</h3><strong>'+money(sum(banks))+'</strong></div>'
    +'<button class="home-link" data-open-page="extrato">Ver extrato de todas as contas ›</button></section></section>';
  const strip=$('#view').querySelector('.wallet-selector');
  if (strip) strip.scrollLeft=previous;
}
function openBankInvestment(accountId) {
  const form = $('#bankInvestmentForm');
  form.reset();
  form.dataset.aporteId=uniqueId();
  const {origin,destination,date} = form.elements;
  origin.innerHTML = banks.map(bank=>'<option value="'+escape(bank.id)+'">'+escape(bank.name)+'</option>').join('');
  if (banks.some(bank=>bank.id===accountId)) origin.value=accountId;
  destination.innerHTML='<option value="">Escolha um investimento</option>'
    +investments.map(item=>'<option value="'+escape(item.id)+'">'+escape(item.product+' · '+item.bank)+'</option>').join('')
    +'<option value=":new">Criar caixinha ou investimento</option>';
  if (!investments.length) destination.value=':new';
  date.max=date.value=today();
  $('#bankInvestmentError').textContent='';
  updateBankInvestmentForm(form);
  $('#bankInvestmentEditor').showModal();
}
function updateBankInvestmentForm(form) {
  const {origin,destination,amount,product,cdi,recorded} = form.elements;
  const creating = destination.value===':new';
  $('#newBankInvestment').hidden=!creating;
  product.required=cdi.required=creating;
  const item = investments.find(item=>item.id===destination.value);
  $('#existingBankContribution').hidden=!item?.lots?.length;
  if (!item?.lots?.length) recorded.checked=false;
  const bank=banks.find(item=>item.id===origin.value);
  const cents=parseCardAmount(amount.value);
  $('#bankInvestmentBalance').textContent=bank ? 'Saldo em '+bank.name+' · '+money(bank.amount)
    +(cents>0 ? ' → '+money(bank.amount-cents)+' após o aporte' : '') : '';
}
function bankInvestmentChanges({bank,item,lot,newItem,recorded,id}) {
  const target = item ?? newItem;
  if (recorded) {
    const matches = entry=>entry.date===lot.date && entry.amount===lot.amount;
    const registered = item?.lots?.filter(matches).length ?? 0;
    const debited = transfers.filter(entry=>entry.kind==='investment' && entry.investmentId===target.id && matches(entry)).length;
    if (registered<=debited) throw Error('Nenhum aporte com esse valor e data está pendente de débito nesse investimento.');
  }
  const next = recorded ? item : {
    ...target,
    ...(item && !item.lots?.length && item.balance>0 ? {untrackedBalance:item.balance} : {}),
    balance:target.balance+lot.amount,
    lots:[...(target.lots ?? []),lot]
  };
  if (!validInvestment(next)) throw Error('Confira o investimento, o percentual do CDI e os aportes.');
  const updatedAt=new Date().toISOString();
  const movement={id,kind:'investment',from:bank.name,fromId:bank.id,to:target.product,
    description:target.product,investmentId:target.id,amount:lot.amount,date:lot.date};
  return {
    banks:banks.map(account=>account.id===bank.id ? {...account,amount:account.amount-lot.amount,updatedAt} : account),
    investments:item ? investments.map(investment=>investment.id===item.id ? next : investment) : [...investments,next],
    transfers:[...transfers,movement]
  };
}
$('#bankInvestmentForm').addEventListener('input',event=>updateBankInvestmentForm(event.currentTarget));
$('#bankInvestmentForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const {origin,destination,amount,date,product,cdi,taxTreatment,recorded} = event.currentTarget.elements;
  const button=$('#saveBankInvestment');
  if (button.disabled) return;
  const error=$('#bankInvestmentError');
  error.textContent='';
  const bank=banks.find(item=>item.id===origin.value);
  const item=investments.find(item=>item.id===destination.value);
  const lot={amount:parseCardAmount(amount.value),date:date.value};
  if (!bank || !validLot(lot) || (!item && destination.value!==':new')) {
    error.textContent='Confira a conta, o investimento, o valor e a data.';
    return;
  }
  const newItem=item ? null : {
    id:uniqueId(),bank:bank.name,product:product.value.trim(),balance:0,
    cdi:Number(cdi.value.trim().replace(',','.')),taxTreatment:taxTreatment.value,
    yield:null,yieldType:null,redeemable:null,guarantee:false
  };
  button.disabled=true;
  try {
    const id=event.currentTarget.dataset.aporteId;
    if (!transfers.some(movement=>movement.kind==='investment' && movement.id===id)) {
      await updateDetails(bankInvestmentChanges({bank,item,lot,newItem,recorded:!!item && recorded.checked,id}));
    }
    $('#bankInvestmentEditor').close();
    message('Aporte registrado no extrato e descontado do saldo da conta.');
  } catch(failure) {
    error.textContent=failure.message || 'Não foi possível sincronizar.';
  } finally {
    button.disabled=false;
  }
});
function bankTabs() {
  return '<div class="tabs bank-tabs" aria-label="Bancos">'+[['bancos','Contas'],['extrato','Extrato']].map(([id,label])=>
    '<button type="button" data-open-page="'+id+'" aria-pressed="'+(id===page)+'" class="'+(id===page?'selected':'')+'">'+label+'</button>').join('')+'</div>';
}
function renderStatement(id) {
  const account=banks.find(bank=>bank.id===id);
  setWalletTheme(account ? brandFor(account.name,account.appearance).color : undefined);
  const incomes = rowsOfMonth().filter(row=>row.type==='income' && (!account || row.destinationAccount===account.id || (!row.destinationAccount && row.destinationName===account.name)));
  const movements = transfers.filter(row=>row.date.startsWith(month+'-') && (!account ||
    (row.fromId ? row.fromId===account.id : row.from===account.name) ||
    (!row.kind && (row.toId ? row.toId===account.id : row.to===account.name))));
  const outgoing = row=>row.kind==='pix' || row.kind==='out';
  const received = sum(incomes.filter(row=>row.paid));
  const spent = sum(movements.filter(outgoing));
  const timeline = [
    ...incomes.map(row=>({date:row.date,html:entryRow(row,true)})),
    ...movements.map(row=>{
      const investment = row.kind==='investment';
      const debit = outgoing(row) || investment;
      const transferOut = account && (row.fromId ? row.fromId===account.id : row.from===account.name);
      const type = investment ? 'Aporte em investimento' : row.kind==='pix' ? 'Pix enviado' : 'Outra saída';
      const title = debit ? row.description || type : row.from+' → '+row.to;
      const detail = debit ? type+' · '+row.from : 'Transferência entre contas';
      return {date:row.date,html:'<div class="row"><span class="statement-symbol" aria-hidden="true">'+(debit?'↗':'⇄')+'</span>'
        +'<div class="row-text"><span>'+escape(title)+'</span><small>'+dateLabel(row.date)+' · '+escape(detail)+'</small></div>'
        +'<b class="'+(debit?'bank-debit':'')+'">'+(debit || transferOut?'−':account?'+':'')+money(row.amount)+'</b></div>'};
    })
  ].sort((a,b)=>b.date.localeCompare(a.date));
  $('#view').innerHTML = '<section class="statement-page">'+bankTabs()+'<section class="section"><div class="section-head"><h2 class="module-title"><span>'+dashboardIcon('statement')+'</span>'
    +(account?'Extrato · '+escape(account.name):'Extrato')+'</h2></div>'
    +'<dl class="statement-summary"><div><dt>Entradas recebidas</dt><dd class="bank-credit">'+money(received)+'</dd></div>'
    +'<div><dt>Saídas registradas</dt><dd>'+money(spent)+'</dd></div></dl>'
    +'<div class="bank-movement-actions"><button class="primary" data-add="income" data-income-account="'+escape(account?.id ?? '')+'">+ Nova entrada</button>'
    +'<button class="card-secondary" data-add="income" data-income-kind="pix" data-income-account="'+escape(account?.id ?? '')+'">Registrar Pix recebido</button>'
    +(banks.length ? '<button class="card-secondary" data-bank-out="'+escape(account?.id ?? '')+'">Registrar saída</button>' : '')
    +(banks.length>=2 ? '<button class="card-secondary" data-bank-transfer="'+escape(account?.id ?? '')+'">Transferir entre contas</button>' : '')
    +'</div><div class="panel">'+(timeline.length ? timeline.map(row=>row.html).join('') : empty('Nenhuma movimentação neste mês.'))+'</div></section></section>';
}
function openBankEditor(id) {
  const bank = banks.find(item => item.id === id);
  bankId = bank?.id ?? null;
  const form = $('#bankForm');
  form.elements.bankName.value = bank?.name ?? '';
  form.elements.bankAmount.value = bank ? (bank.amount/100).toFixed(2).replace('.',',') : '';
  openBrandEditor(form,()=>form.elements.bankName.value,bank?.appearance);
  $('#removeBank').hidden = !bank;
  $('#bankError').textContent = '';
  $('#bankEditor').showModal();
}
async function saveBanks(next) {
  try {
    await updateDetails({banks:next});
  } catch(error) {
    $('#bankError').textContent = error.message || 'Não foi possível sincronizar.';
    return;
  }
  $('#bankEditor').close();
}
function updateTransferBalances() {
  const fields = $('#bankTransferForm').elements;
  const [from,to] = [fields.from.value,fields.to.value].map(id=>banks.find(bank=>bank.id===id));
  $('#transferFromBalance').textContent = from ? 'Saldo: '+money(from.amount) : '';
  $('#transferToBalance').textContent = to ? 'Saldo: '+money(to.amount) : '';
  $('#useFullBankBalance').disabled = !from || from.amount<=0;
}
function openBankTransfer(outgoing = false, sourceId) {
  const form = $('#bankTransferForm');
  form.reset();
  form.dataset.outgoing = String(outgoing);
  const options = banks.map(bank=>'<option value="'+escape(bank.id)+'">'+escape(bank.name)+'</option>').join('');
  form.elements.from.innerHTML = '<option value="">Selecione a origem</option>'+options;
  form.elements.to.innerHTML = '<option value="">Selecione o destino</option>'+options;
  if (sourceId && banks.some(bank=>bank.id===sourceId)) form.elements.from.value=sourceId;
  else if (banks.length===1) form.elements.from.value = banks[0].id;
  form.elements.to.required = !outgoing;
  form.elements.to.disabled = outgoing;
  $('#bankDestination').hidden = outgoing;
  $('#bankMovementKind').hidden = !outgoing;
  $('#bankMovementDescription').hidden = !outgoing;
  $('#bankMovementTitle').textContent = outgoing ? 'Nova saída bancária' : 'Transferência entre contas';
  $('#saveBankMovement').textContent = outgoing ? 'Registrar saída' : 'Registrar transferência';
  form.elements.date.value = today();
  form.elements.date.max = today();
  $('#bankTransferError').textContent = '';
  delete form.elements.amount.dataset.autoFilled;
  updateTransferBalances();
  $('#bankTransferEditor').showModal();
}
$('#bankTransferForm')?.addEventListener('change',event=>{
  const field = event.target;
  if (field.name==='from') {
    const amount = event.currentTarget.elements.amount;
    if (amount.dataset.autoFilled) {
      amount.value = '';
      delete amount.dataset.autoFilled;
    }
  }
  if (field.name==='from' || field.name==='to') updateTransferBalances();
});
$('#bankTransferForm')?.addEventListener('input',event=>{
  if (event.target.name==='amount') delete event.target.dataset.autoFilled;
});
$('#useFullBankBalance')?.addEventListener('click',()=>{
  const fields = $('#bankTransferForm').elements;
  const from = banks.find(bank=>bank.id===fields.from.value);
  if (!from || from.amount<=0) return;
  fields.amount.value = (from.amount/100).toFixed(2).replace('.',',');
  fields.amount.dataset.autoFilled = 'true';
});
$('#bankTransferForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const fields = form.elements;
  const outgoing = form.dataset.outgoing==='true';
  const from = banks.find(bank=>bank.id===fields.from.value);
  const to = outgoing ? null : banks.find(bank=>bank.id===fields.to.value);
  const amount = parseCardAmount(fields.amount.value);
  const date = fields.date.value;
  const kind = fields.kind.value;
  const description = fields.description.value.trim();
  const error = $('#bankTransferError');
  if (!from || (!outgoing && (!to || from.id===to.id)) || !Number.isFinite(amount) || amount<=0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || date>today() ||
      (outgoing && (!['pix','out'].includes(kind) || description.length>120))) {
    error.textContent = outgoing ? 'Confira a conta, o tipo de saída, o valor e a data.'
      : 'Escolha duas contas diferentes, um valor positivo e a data da transferência.';
    return;
  }
  const updatedAt = new Date().toISOString();
  const next = banks.map(bank=>{
    if (bank.id===from.id) return {...bank,amount:bank.amount-amount,updatedAt};
    if (bank.id===to?.id) return {...bank,amount:bank.amount+amount,updatedAt};
    return bank;
  });
  // Keep movement records in the existing synced list so older clients preserve them.
  const record = {from:from.name,fromId:from.id,to:to?.name ?? (description || (kind==='pix' ? 'Pix enviado' : 'Outra saída')),amount,date,
    ...(outgoing ? {kind,description} : {})};
  $('#saveBankMovement').disabled = true;
  try {
    await updateDetails({banks:next,transfers:[...transfers,record]});
  } catch(failure) {
    error.textContent = failure.message || 'Não foi possível sincronizar.';
    updateTransferBalances();
    return;
  } finally {
    $('#saveBankMovement').disabled = false;
  }
  $('#bankTransferEditor').close();
  render();
  message(outgoing ? 'Saída registrada e descontada do saldo.' : 'Transferência registrada. Os dois saldos foram atualizados.');
});
$('#bankForm')?.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.bankName.value.trim();
  const value = form.elements.bankAmount.value.trim();
  const formatted = /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value);
  const amount = Math.round(Number(value.replace(/\./g,'').replace(',','.')) * 100);
  if (!name || !formatted || !Number.isSafeInteger(amount) || Math.abs(amount) > 100000000000) {
    $('#bankError').textContent = 'Informe o banco e um saldo válido, como 750,00 ou -50,00.';
    return;
  }
  const entry = {...banks.find(bank=>bank.id===bankId),id:bankId ?? uniqueId(),name,amount,updatedAt:new Date().toISOString(),appearance:savedBrand(form)};
  saveBanks(bankId ? banks.map(bank => bank.id === bankId ? entry : bank) : [...banks,entry]);
});
$('#removeBank')?.addEventListener('click', () => {
  if (bankId && confirm('Excluir o saldo desta conta?')) saveBanks(banks.filter(bank => bank.id !== bankId));
});
async function setData(next) {
  if (personalMode() && !connection?.token) return;
  applySyncedData(next);
  if (!personalMode()) {
    try { localStorage.setItem(storage,JSON.stringify(next)); } catch {}
  }
  render();
}
function setConnection(next) {
  localStorage.setItem(backup,JSON.stringify(next));
  connection = next;
}
function message(value) {
  $('#notice').textContent = value;
}
function endpointValid(endpoint) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint);
}
async function api(target, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),28000);
  try {
    const response = await fetch(target.endpoint,{
    method:'POST', credentials:'omit',
    headers:{'Content-Type':'text/plain;charset=UTF-8'},
    body:JSON.stringify({...payload,key:target.key,token:target.token}),
    signal:controller.signal
    });
    if (!response.ok) throw new Error('O Apps Script não respondeu (HTTP '+response.status+').');
    const result = await response.json();
    if (result.code==='AUTH_REQUIRED' && target.endpoint===personalEndpoint) lockPersonalAccess(true);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}
async function readRemote(target, onRetry) {
  try {
    return await api(target,{action:'read'});
  } catch {
    onRetry?.();
    return await api(target,{action:'read'});
  }
}
async function save(rows,{incomeIds=[],includeExisting=false}={}) {
  if (busy || (personalMode() && !connection?.token)) return false;
  busy = true;
  try {
    const changes = incomeIds.length ? incomeBankChanges(rows,incomeIds,includeExisting) : null;
    if (changes && !connection) throw Error('Conecte com o link compartilhado para atualizar o saldo.');
    const rowsToSave = [...rows,...(changes ? detailsMetadata(changes) : metadata)];
    if (!connection) {
      await setData({rows:rowsToSave,revision:0});
    } else {
      const result = await api(connection,{action:'save',revision:data.revision,rows:rowsToSave});
      if (result.conflict) {
        await setData(result.data);
        throw new Error('O outro celular atualizou as contas. Revise e salve sua alteração de novo.');
      }
      if (!result.ok) throw new Error(result.error || 'Não deu para salvar no Apps Script.');
      await setData(result.data);
    }
    message('');
    return true;
  } catch(error) {
    message(error.message);
    return false;
  } finally {
    busy = false;
  }
}
async function refresh() {
  if (!connection || busy) return;
  busy = true;
  try {
    const result = await readRemote(connection);
    if (!result.ok) throw new Error(result.error);
    const syncChanged = syncState !== 'Sincronizado';
    syncState = 'Sincronizado';
    if (result.data.revision!==data.revision) await setData(result.data);
    else if (syncChanged) render();
    message('');
  } catch {
    syncState = 'Sem conexão';
    render();
    message('Sem conexão com o Apps Script. Exibindo a última cópia salva neste aparelho.');
  } finally {
    busy = false;
  }
}
function setIncomeFields(form,row,kind,accountId) {
  form.elements.incomeType.innerHTML = '<option value="">Sem classificação</option>'
    +Object.entries(incomeTypes).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('');
  const incomeType = row?.incomeType ?? kind;
  form.elements.incomeType.value = Object.hasOwn(incomeTypes,incomeType) ? incomeType : '';

  const accounts = banks.map(bank=>'<option value="'+escape(bank.id)+'">'+escape(bank.name)+'</option>');
  if (row?.destinationAccount && !banks.some(bank=>bank.id===row.destinationAccount)) {
    accounts.push('<option value="'+escape(row.destinationAccount)+'">'+escape(row.destinationName || 'Conta anterior')+'</option>');
  }
  form.elements.destinationAccount.innerHTML = '<option value="">Sem conta vinculada</option>'+accounts.join('');
  form.elements.destinationAccount.value = row?.destinationAccount ?? accountId;
  $('#incomeBankHint').hidden = accounts.length>0;
  $('#incomeCreditError').textContent = '';
  $('#creditExistingIncome').hidden = !row?.paid || !!creditFor(row.id)
    || !banks.some(bank=>bank.id===row.destinationAccount);
}
function updateIncomeEditor(form) {
  const pix = form.dataset.type==='income' && form.elements.incomeType.value==='pix';
  $('#entryNameLabel').textContent = pix ? 'Quem mandou o Pix?' : 'Descrição';
  form.elements.name.placeholder = pix ? 'Nome de quem enviou' : '';
  $('#editorTitle').textContent = edit ? 'Editar lançamento'
    : pix ? 'Registrar Pix recebido' : form.dataset.type==='income' ? 'Nova entrada' : 'Nova dívida';
  form.elements.destinationAccount.required = pix;
}
$('#entry').elements.incomeType.addEventListener('change',event=>{
  const form = event.currentTarget.form;
  if (!edit && event.currentTarget.value==='pix') {
    form.elements.paid.checked = true;
  }
  updateIncomeEditor(form);
});
function openEditor(row, type, {kind='',accountId=''}={}) {
  const form = $('#entry');
  form.reset();
  edit = row;
  editRevision = data.revision;
  editingInstallments = row ? relatedInstallments(row,data.rows) : [];
  const openCount = editingInstallments.filter(item=>!item.paid).length;
  $('#installmentScope').hidden = !editingInstallments.length;
  form.elements.scope.value = openCount ? 'open' : 'single';
  form.elements.scope.querySelector('[value="open"]').disabled = !openCount;
  $('#installmentHint').textContent = 'A data e o status de pagamento mudam só nesta parcela.';
  $('#entryError').textContent = '';
  form.dataset.type = type;
  $('#paidLabel').textContent = type==='income' ? 'Já recebi' : 'Já paguei';
  $('#installments').hidden = type==='income' || !!row;
  $('#incomeDetails').hidden = type!=='income';
  if (type==='income') setIncomeFields(form,row,kind,accountId);
  updateIncomeEditor(form);
  $('#remove').hidden = !row;
  const defaultDay = type==='debt' && period!=='other' ? period : today().slice(-2);
  form.elements.date.value = row?.date ?? (kind==='pix' ? today() : month+'-'+Math.min(Number(defaultDay),28).toString().padStart(2,'0'));
  form.elements.name.value = row?.name || '';
  form.elements.amount.value = row ? (row.amount/100).toFixed(2).replace('.',',') : '';
  form.elements.paid.checked = row?.paid ?? kind==='pix';
  $('#editor').showModal();
}
$('#creditExistingIncome')?.addEventListener('click',async ()=>{
  const row = data.rows.find(item=>item.id===edit?.id);
  if (!row?.paid || creditFor(row.id) || !banks.some(bank=>bank.id===row.destinationAccount)) return;
  if (!await save(data.rows,{incomeIds:[row.id],includeExisting:true})) {
    $('#incomeCreditError').textContent = $('#notice').textContent || 'Aguarde a sincronização e tente de novo.';
    return;
  }
  $('#editor').close();
  message('Valor somado ao saldo da conta.');
});
$('#entry').addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  if (edit && (editRevision!==data.revision || !data.rows.some(row=>row.id===edit.id))) {
    $('#entryError').textContent = 'Os lançamentos mudaram. Reabra a edição para salvar sua alteração.';
    return;
  }
  const raw = values.get('amount').trim().replace(/\s/g,'');
  const normalized = raw.includes(',') ? raw.replace(/\./g,'').replace(',','.') : raw;
  const amount = Math.round(Number(normalized)*100);
  const current = edit?.current ?? Number(values.get('current'));
  const total = edit?.total ?? Number(values.get('total'));
  if (!/^\d+(\.\d{1,2})?$/.test(normalized) || !Number.isSafeInteger(amount) || amount<=0 || current>total || !values.get('name').trim()) {
    alert('Confira a descrição, o valor e o número das parcelas.');
    return;
  }
  const row = {id:edit?.id || uniqueId(),type:form.dataset.type,name:values.get('name').trim(),amount,date:values.get('date'),current,total,paid:values.has('paid'),...(edit?.cardId ? {cardId:edit.cardId,cardName:edit.cardName} : {})};
  if (row.type==='income') {
    const incomeType = values.get('incomeType');
    if (Object.hasOwn(incomeTypes,incomeType)) row.incomeType = incomeType;
    const destinationId = values.get('destinationAccount');
    const selectedBank = banks.find(bank=>bank.id===destinationId);
    if (incomeType==='pix' && !selectedBank && (!edit?.destinationAccount || destinationId!==edit.destinationAccount)) {
      $('#entryError').textContent = 'Escolha a conta em que o Pix caiu.';
      return;
    }
    if (selectedBank) {
      row.destinationAccount = selectedBank.id;
      row.destinationName = selectedBank.name;
    } else if (destinationId && destinationId===edit?.destinationAccount) {
      row.destinationAccount = edit.destinationAccount;
      row.destinationName = edit.destinationName;
    }
  }
  const offsetCount = edit ? 1 : total-current+1;
  const seriesId = edit?.seriesId ?? (offsetCount>1 || editingInstallments.length ? row.id : null);
  const additions = Array.from({length:offsetCount},(_,offset)=>({...row,...(seriesId ? {seriesId} : {}),id:offset?uniqueId():row.id,date:shifted(row.date,offset),current:current+offset,paid:offset===0 && row.paid}));
  const relatedIds = new Set(editingInstallments.map(item=>item.id));
  const scope = values.get('scope');
  const next = edit ? data.rows.map(existing=>{
    if (existing.id===row.id) return {...existing,...additions[0],
      ...(!row.incomeType ? {incomeType:undefined} : {}),
      ...(!row.destinationAccount ? {destinationAccount:undefined,destinationName:undefined} : {})};
    if (!relatedIds.has(existing.id)) return existing;
    const apply = scope==='all' || (scope==='open' && !existing.paid);
    return {...existing,seriesId,
      ...(apply && row.name!==edit.name ? {name:row.name} : {}),
      ...(apply && row.amount!==edit.amount ? {amount:row.amount} : {})};
  }) : [...data.rows,...additions];
  if (await save(next,
    {incomeIds:row.type==='income' ? [row.id] : []})) {
    $('#editor').close();
    const destination=page==='inicio' ? (row.type==='debt'?'dividas':'extrato') : location.hash.slice(1);
    navigate(destination,{viewMonth:row.date.slice(0,7),viewPeriod:row.type==='debt'?debtPeriod(row.date):period});
  } else {
    $('#entryError').textContent = $('#notice').textContent || 'Aguarde a sincronização e tente de novo.';
  }
});
function relatedInstallments(row,rows) {
  if (row.type!=='debt' || row.total<=1) return [];
  const others = rows.filter(candidate=>candidate.type==='debt' && candidate.id!==row.id);
  if (row.seriesId) return others.filter(candidate=>candidate.seriesId===row.seriesId);
  const key = importedKey(row.id);
  if (key) return others.filter(candidate=>importedKey(candidate.id)===key && !candidate.seriesId);

  const earlier = others.filter(candidate=>!candidate.seriesId && !importedKey(candidate.id)
    && candidate.current<row.current && candidate.date<=row.date && candidate.total===row.total
    && candidate.cardId===row.cardId && candidate.name===row.name)
    .flatMap(candidate=>legacySuccessors(candidate,rows).some(item=>item.id===row.id) ? [candidate] : []);
  return [...earlier,...legacySuccessors(row,rows)];
}
const importedKey = id => /^print-(\d+)-\d+$/.exec(id)?.[1];
function nextInstallments(row,rows) {
  if (row.type!=='debt' || row.total<=row.current) return [];
  return relatedInstallments(row,rows).filter(candidate=>candidate.current>row.current
    && candidate.date>=row.date && !candidate.paid);
}
function legacySuccessors(row,rows) {
  // Older purchases were appended in order by one save. Stop at any gap or
  // ambiguity rather than matching another recurring purchase by name alone.
  const position = rows.findIndex(candidate=>candidate.id===row.id);
  const successors = [];
  for (let offset=1;position>=0 && row.current+offset<=row.total;offset++) {
    const expectedDate = shifted(row.date,offset);
    const matches = candidate => candidate && candidate.type===row.type && !candidate.seriesId
      && !importedKey(candidate.id) && candidate.name===row.name && candidate.total===row.total
      && candidate.cardId===row.cardId && candidate.current===row.current+offset
      && candidate.date.slice(0,7)===expectedDate.slice(0,7)
      && (candidate.date===expectedDate || candidate.date.slice(-2)===row.date.slice(-2))
      && Math.abs(candidate.amount-row.amount)<=(row.cardId?1:0);
    const candidate = rows[position+offset];
    if (!matches(candidate) || rows.filter(matches).length!==1) break;
    successors.push(candidate);
  }
  return successors;
}
let deletion = null;
$('#remove').onclick = () => {
  const item = data.rows.find(row=>row.id===edit?.id);
  if (!item) return;
  const next = nextInstallments(item,data.rows);
  deletion = {id:item.id,revision:data.revision,future:next.map(row=>row.id)};
  $('#deleteSingle').textContent = item.total>1 ? 'Somente esta parcela' : 'Excluir este lançamento';
  $('#deleteFuture').hidden = !next.length;
  $('#deleteDescription').textContent = next.length
    ? item.name+' · Parcela '+item.current+'/'+item.total+'. Tu pode incluir '+next.length+' seguinte(s) em aberto.'
    : 'Excluir “'+item.name+'”?';
  $('#deleteError').textContent = '';
  $('#deleteEditor').showModal();
};
async function deleteSelected(includeFuture) {
  if (!deletion || busy) return;
  const error = $('#deleteError');
  if (deletion.revision!==data.revision || !data.rows.some(row=>row.id===deletion.id)) {
    error.textContent = 'Os lançamentos mudaram. Feche e abra a exclusão de novo.';
    return;
  }
  const ids = new Set([deletion.id,...(includeFuture ? deletion.future : [])]);
  if (!await save(data.rows.filter(row=>!ids.has(row.id)),{incomeIds:[deletion.id]})) {
    error.textContent = $('#notice').textContent || 'Não consegui excluir. Tente novamente.';
    return;
  }
  deletion = null;
  $('#deleteEditor').close();
  $('#editor').close();
  message(ids.size>1 ? ids.size+' parcelas excluídas.' : 'Lançamento excluído.');
}
$('#deleteSingle')?.addEventListener('click',()=>void deleteSelected(false));
$('#deleteFuture')?.addEventListener('click',()=>void deleteSelected(true));
document.querySelectorAll('.close').forEach(button=>button.onclick=()=>button.closest('dialog').close());
function renderMonthPicker() {
  const dates=new Intl.DateTimeFormat('pt-BR',{month:'short',timeZone:'UTC'});
  $('#pickerYear').textContent=String(pickerYear);
  $('#pickerMonths').innerHTML=Array.from({length:12},(_,index)=>{
    const key=pickerYear+'-'+String(index+1).padStart(2,'0');
    const name=dates.format(new Date(key+'-01T00:00:00Z')).replace('.','');
    return '<button type="button" data-month-choice="'+key+'" aria-pressed="'+(key===month)+'">'+name+'</button>';
  }).join('');
}
function setMonthPicker(open) {
  $('#monthPicker').hidden=!open;
  $('#monthPickerButton').setAttribute('aria-expanded',String(open));
  if (open) renderMonthPicker();
}
function selectViewMonth(value) {
  month=value;
  setMonthPicker(false);
  render();
  animateScreen();
}
$('#monthPickerButton').onclick=()=>{
  const open=$('#monthPicker').hidden;
  if (open) pickerYear=Number(month.slice(0,4));
  setMonthPicker(open);
};
$('#previousYear').onclick=()=>{pickerYear=Math.max(1900,pickerYear-1);renderMonthPicker();};
$('#nextYear').onclick=()=>{pickerYear=Math.min(9998,pickerYear+1);renderMonthPicker();};
$('#pickerMonths').onclick=event=>{
  const choice=event.target.closest('[data-month-choice]')?.dataset.monthChoice;
  if (choice) { selectViewMonth(choice); $('#monthPickerButton').focus({preventScroll:true}); }
};
$('#currentMonth').onclick=()=>{selectViewMonth(today().slice(0,7));$('#monthPickerButton').focus({preventScroll:true});};
$('#prev').onclick=()=>selectViewMonth(shifted(month+'-01',-1).slice(0,7));
$('#next').onclick=()=>selectViewMonth(shifted(month+'-01',1).slice(0,7));
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && !$('#monthPicker').hidden && !document.querySelector('dialog[open]')) {
    setMonthPicker(false);
    $('#monthPickerButton').focus({preventScroll:true});
  }
});
document.querySelector('nav').onclick=event=>{
  const button = event.target.closest('[data-page]');
  if (button) navigate(button.dataset.page);
};
$('#view').onclick=event=>{
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-home-visibility')) {
    hideHomeAmounts=!hideHomeAmounts;
    try { localStorage.setItem('em-dia-hide-home-amounts',String(hideHomeAmounts)); } catch {}
    render();
    $('[data-home-visibility]')?.focus({preventScroll:true});
    return;
  }
  if (button.dataset.homeMetric) {
    homeMetric=button.dataset.homeMetric;
    render();
    $('[data-home-metric][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (button.hasAttribute('data-retry-sync')) { void refresh(); return; }
  if (button.hasAttribute('data-open-profile')) { $('#settings').click(); return; }
  if (button.dataset.openPage) {
    navigate(button.dataset.openPage);
    return;
  }
  if (button.dataset.selectBank && (button.dataset.selectBank==='all' || banks.some(bank=>bank.id===button.dataset.selectBank))) {
    selectedBankId=button.dataset.selectBank==='all' ? null : button.dataset.selectBank;
    renderBanks();
    animateScreen();
    const active = $('#view').querySelector('[data-select-bank][aria-pressed="true"]');
    active?.scrollIntoView({block:'nearest',inline:'nearest'});
    active?.focus({preventScroll:true});
    return;
  }
  if (button.hasAttribute('data-bank-invest')) { openBankInvestment(button.dataset.bankInvest); return; }
  if (button.hasAttribute('data-bank-transfer')) { openBankTransfer(false,button.dataset.bankTransfer); return; }
  if (button.hasAttribute('data-bank-out')) { openBankTransfer(true,button.dataset.bankOut); return; }
  if (button.hasAttribute('data-debt-chat')) { openDebtChat(); return; }
  if (button.dataset.selectCard && (button.dataset.selectCard==='all' || cardFor(button.dataset.selectCard))) {
    selectedCardId=button.dataset.selectCard==='all' ? null : button.dataset.selectCard;
    renderCards();
    animateScreen();
    const active = $('#view').querySelector('[data-select-card][aria-pressed="true"]');
    active?.scrollIntoView({block:'nearest',inline:'nearest'});
    active?.focus({preventScroll:true});
    return;
  }
  if (button.hasAttribute('data-card-add')) { openAddCard(); return; }
  if (button.hasAttribute('data-refresh-cdi')) { void fetchCdiHistory(true); return; }
  if (button.dataset.investment || button.hasAttribute('data-investment-add')) {
    openInvestment(button.dataset.investment);
    return;
  }
  const {add,edit:editId,toggle,period:nextPeriod,bankId:accountId,cardLimit,cardIncrease,cardPurchase}=button.dataset;
  if (cardLimit || cardIncrease) { openCardLimit(cardFor(cardLimit || cardIncrease),!!cardIncrease); return; }
  if (cardPurchase) { openPurchase(cardFor(cardPurchase)); return; }
  if (accountId || button.hasAttribute('data-bank-add')) {
    openBankEditor(accountId);
    return;
  }
  if (button.hasAttribute('data-connect')) openSettings();
  if (add) openEditor(null,add,{kind:button.dataset.incomeKind,accountId:button.dataset.incomeAccount});
  if (editId) {
    const row = data.rows.find(row=>row.id===editId);
    if (row) openEditor(row,row.type);
  }
  if (toggle) void save(data.rows.map(row=>row.id===toggle ? {...row,paid:!row.paid} : row),{incomeIds:[toggle]});
  if (nextPeriod) {period=nextPeriod;render();}
};
function updateConfig() {
  const form = $('#connection');
  form.elements.endpoint.value=connection?.endpoint || '';
  form.elements.key.value=connection?.key || '';
  $('#shareLink').hidden=$('#disconnect').hidden=!connection;
  $('#showAccessCode').hidden=!(connection?.key && connection.endpoint===personalEndpoint);
  $('#accessCodePanel').hidden=true;
  $('#visibleAccessCode').value='';
}
function openSettings(entry=false) {
  updateConfig();
  const dialog=$('#config');
  dialog.classList.toggle('entry-config',entry);
  $('#configTitle').textContent=entry?'Entrar no Em Dia':'Configurações';
  const fields=$('#preferencesForm').elements;
  fields.launchPage.value=startPages.includes(preferences.launchPage)?preferences.launchPage:'inicio';
  fields.animation.value=preferences.animation==='soft'?'soft':'lively';
  fields.hideAmounts.checked=hideHomeAmounts;
  $('#preferencesStatus').textContent='';
  syncStatus('');
  dialog.showModal();
  if (entry) $('#inviteInput').focus();
}
$('.app header .brand').onclick=event=>{
  event.preventDefault();
  navigate('inicio');
};
$('#preferencesForm').onsubmit=event=>{
  event.preventDefault();
  const fields=event.currentTarget.elements;
  const saved={
    launchPage:startPages.includes(fields.launchPage.value)?fields.launchPage.value:'inicio',
    animation:fields.animation.value==='soft'?'soft':'lively'
  };
  const hidden=fields.hideAmounts.checked;
  const status=$('#preferencesStatus');
  try {
    localStorage.setItem(preferencesKey,JSON.stringify(saved));
    localStorage.setItem('em-dia-hide-home-amounts',String(hidden));
  } catch { status.textContent='Não foi possível salvar neste aparelho.'; return; }
  preferences=saved;
  hideHomeAmounts=hidden;
  document.documentElement.dataset.motion=saved.animation;
  render();
  status.textContent='Preferências salvas neste aparelho.';
};
$('#pageBack').onclick=()=>{
  if (navigation.depth>0) { history.back(); return; }
  const [route,detailId]=location.hash.slice(1).split('/');
  const fallback=route==='extrato' || route==='ganhos' ? 'bancos'
    : route==='investimentos' && detailId ? 'investimentos'
    : route==='investimentos' || route==='agenda' || (route==='menu' && detailId) ? 'menu' : 'inicio';
  navigate(fallback,{replace:true});
};
function renderProfileAvatar(element,photo,tone=avatarTone) {
  element.dataset.avatarTone=avatarTones.includes(tone)?tone:'lilas';
  element.textContent=profileName.trim().split(/\s+/).filter(Boolean).slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR') || '◎';
  if (!/^data:image\/(?:jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(photo)) return;
  const image=document.createElement('img');
  image.src=photo;
  image.alt='';
  element.replaceChildren(image);
}
function previewProfilePhoto() {
  renderProfileAvatar($('#profilePhotoPreview'),profilePhotoDraft,$('#avatarTone').value);
  $('#removeProfilePhoto').hidden=!profilePhotoDraft;
  $('#editProfilePhoto').hidden=!profilePhotoDraft;
}
const cropCanvas = $('#profileCropCanvas');
const cropZoom = $('#profileCropZoom');
function drawProfileCrop() {
  if (!profileCrop) return;
  const {image,turns}=profileCrop;
  const size=cropCanvas.width;
  const zoom=Number(cropZoom.value);
  const [width,height]=turns%2 ? [image.naturalHeight,image.naturalWidth] : [image.naturalWidth,image.naturalHeight];
  const scale=zoom*size/Math.min(width,height);
  const maxX=(width*scale-size)/2;
  const maxY=(height*scale-size)/2;
  profileCrop.x=Math.min(maxX,Math.max(-maxX,profileCrop.x));
  profileCrop.y=Math.min(maxY,Math.max(-maxY,profileCrop.y));
  const context=cropCanvas.getContext('2d');
  context.fillStyle='#fff';
  context.fillRect(0,0,size,size);
  context.save();
  context.translate(size/2+profileCrop.x,size/2+profileCrop.y);
  context.rotate(turns*Math.PI/2);
  const drawWidth=image.naturalWidth*scale;
  const drawHeight=image.naturalHeight*scale;
  context.drawImage(image,-drawWidth/2,-drawHeight/2,drawWidth,drawHeight);
  context.restore();
}
function closeProfileCrop() {
  profilePhotoRequest++;
  profileCrop=null;
  $('#profileCrop').hidden=true;
  $('#profilePhotoFile').value='';
  $('#saveProfile').disabled=false;
}
async function openProfileCrop(source) {
  closeProfileCrop();
  const request=profilePhotoRequest;
  const status=$('#profileStatus');
  $('#saveProfile').disabled=true;
  status.textContent='Preparando a foto…';
  try {
    const image=new Image();
    image.src=source;
    await image.decode();
    if (request!==profilePhotoRequest) return;
    if (!image.naturalWidth || !image.naturalHeight) throw Error('Imagem vazia');
    profileCrop={image,x:0,y:0,turns:0};
    cropZoom.value='1';
    $('#profileCrop').hidden=false;
    drawProfileCrop();
    status.textContent='';
    $('#profileCrop').scrollIntoView({block:'nearest'});
  } catch {
    if (request!==profilePhotoRequest) return;
    closeProfileCrop();
    status.textContent='Não foi possível abrir esta foto. Experimente uma imagem JPG ou PNG.';
  }
}
$('#avatarTone').onchange=previewProfilePhoto;
$('#profilePhotoFile').onchange=async event=>{
  const file=event.currentTarget.files[0];
  if (!file) return;
  if (file.size>15000000 || !/^image\/(?:jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) {
    closeProfileCrop();
    $('#profileStatus').textContent='Escolha uma foto do aparelho de até 15 MB.';
    return;
  }
  const url=URL.createObjectURL(file);
  try { await openProfileCrop(url); }
  finally { URL.revokeObjectURL(url); }
};
$('#editProfilePhoto').onclick=()=>{
  if (profilePhotoDraft) void openProfileCrop(profilePhotoDraft);
};
cropZoom.oninput=drawProfileCrop;
$('#resetProfileCrop').onclick=()=>{
  if (!profileCrop) return;
  profileCrop.x=profileCrop.y=0;
  cropZoom.value='1';
  drawProfileCrop();
};
$('#rotateProfileCrop').onclick=()=>{
  if (!profileCrop) return;
  profileCrop.turns=(profileCrop.turns+1)%4;
  profileCrop.x=profileCrop.y=0;
  drawProfileCrop();
};
cropCanvas.onpointerdown=event=>{
  if (!profileCrop || !event.isPrimary || event.button!==0) return;
  profileCrop.drag={id:event.pointerId,x:event.clientX,y:event.clientY};
  cropCanvas.setPointerCapture(event.pointerId);
};
cropCanvas.onpointermove=event=>{
  const drag=profileCrop?.drag;
  if (!drag || drag.id!==event.pointerId) return;
  const scale=cropCanvas.width/cropCanvas.getBoundingClientRect().width;
  profileCrop.x+=(event.clientX-drag.x)*scale;
  profileCrop.y+=(event.clientY-drag.y)*scale;
  drag.x=event.clientX;
  drag.y=event.clientY;
  drawProfileCrop();
};
cropCanvas.onlostpointercapture=()=>{
  if (profileCrop) profileCrop.drag=null;
};
cropCanvas.onkeydown=event=>{
  const offsets={ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,-8],ArrowDown:[0,8]};
  const offset=offsets[event.key];
  if (!profileCrop || !offset) return;
  event.preventDefault();
  profileCrop.x+=offset[0];
  profileCrop.y+=offset[1];
  drawProfileCrop();
};
$('#cancelProfileCrop').onclick=()=>{
  closeProfileCrop();
  $('#profileStatus').textContent='';
};
$('#applyProfileCrop').onclick=()=>{
  if (!profileCrop) return;
  profilePhotoDraft=cropCanvas.toDataURL('image/jpeg',.9);
  closeProfileCrop();
  previewProfilePhoto();
};
$('#profileDialog').addEventListener('close',closeProfileCrop);
$('#removeProfilePhoto').onclick=()=>{
  closeProfileCrop();
  profilePhotoDraft='';
  $('#profileStatus').textContent='';
  previewProfilePhoto();
};
$('#settings').onclick=()=>{
  closeProfileCrop();
  profilePhotoDraft=profilePhoto;
  $('#avatarTone').value=avatarTones.includes(avatarTone)?avatarTone:'lilas';
  previewProfilePhoto();
  $('#profileForm').elements.displayName.value=profileName;
  $('#profileStatus').textContent='';
  $('#profileDialog').showModal();
};
$('#profileForm').onsubmit=event=>{
  event.preventDefault();
  const name=event.currentTarget.elements.displayName.value.trim();
  const tone=avatarTones.includes($('#avatarTone').value)?$('#avatarTone').value:'lilas';
  if ($('#saveProfile').disabled) return;
  try {
    if (profilePhotoDraft!==profilePhoto) localStorage.setItem(profilePhotoKey,profilePhotoDraft);
    localStorage.setItem(profileNameKey,name);
    localStorage.setItem(avatarToneKey,tone);
  }
  catch { $('#profileStatus').textContent='Não foi possível salvar o perfil neste aparelho.'; return; }
  profileName=name;
  avatarTone=tone;
  profilePhoto=profilePhotoDraft;
  $('#profileDialog').close();
  render();
};
const syncStatus = value => {$('#connectionStatus').textContent=value;};
async function connect(target, fromInvite = false) {
  if (busy) {
    syncStatus('Já estou buscando suas contas. Aguarde um instante.');
    return;
  }
  if (!endpointValid(target.endpoint) || !/^[a-zA-Z0-9_-]{24,128}$/.test(target.key)) {
    syncStatus('Confira o link ou a chave de acesso.');
    return;
  }
  busy=true;
  syncStatus('Buscando suas contas…');
  if ($('#useInvite')) $('#useInvite').textContent='Conectando…';
  try {
    let result=await readRemote(target,()=>syncStatus('O Apps Script demorou. Tentando mais uma vez…'));
    if (!result.ok) throw new Error(result.error);
    if (!fromInvite && !result.data.rows.some(row=>!metadataIds.has(row.id)) && data.rows.length && confirm('Enviar os lançamentos deste aparelho para a conta compartilhada?')) {
      result=await api(target,{action:'save',revision:result.data.revision,rows:[...data.rows,...result.data.rows.filter(row=>metadataIds.has(row.id))]});
      if (!result.ok) throw new Error(result.error || 'A conta mudou. Tente novamente.');
    } else if (data.rows.length && (!connection || target.endpoint!==connection.endpoint) &&
      !confirm('Carregar as contas compartilhadas neste aparelho?')) {
      syncStatus('Conexão cancelada.');
      return;
    }
    const months=[...new Set(result.data.rows.filter(row=>!metadataIds.has(row.id)).map(row=>row.date.slice(0,7)))].sort();
    if (!months.includes(month) && months.length) month=months.find(candidate=>candidate>=month) || months.at(-1);
    syncState='Sincronizado';
    setConnection({endpoint:target.endpoint,key:target.key});
    await setData(result.data);
    updateConfig();
    syncStatus('Contas sincronizadas.');
    message('');
    if (fromInvite || $('#config').classList.contains('entry-config')) {
      navigate('inicio',{replace:true});
      if ($('#inviteInput')) $('#inviteInput').value='';
      else $('#inviteForm')?.reset();
      $('#config').close();
      render();
    }
  } catch(error) {
    const detail = error.name==='AbortError' ? 'O Apps Script demorou demais para responder.' :
      error.name==='TypeError' ? 'O navegador não conseguiu acessar o Apps Script.' :
      error.name==='SyntaxError' ? 'O Google devolveu uma página em vez dos dados.' :
      error.message || 'Falha ao carregar as contas.';
    syncStatus(detail);
  } finally {
    busy=false;
    if ($('#useInvite')) $('#useInvite').textContent='Conectar';
  }
}
function parseInvite(value) {
  const input = value.trim().replace(/[\u200b-\u200f\ufeff]/g,'');
  const code = /^(?:Código(?: de acesso| privado)?[: ]+)?ED-([a-zA-Z0-9_-]{24,128})$/i.exec(input);
  if (code) return {endpoint:personalEndpoint,key:code[1]};
  try {
    const url=new URL(input,location.href);
    const fields=new URLSearchParams(url.hash.slice(1).replace(/&amp;/g,'&'));
    const endpoint=fields.get('endpoint');
    const key=fields.get('key');
    return endpoint && key ? {endpoint,key} : null;
  } catch {return null;}
}
$('#connection').onsubmit=event=>{
  event.preventDefault();
  const fields=new FormData(event.currentTarget);
  void connect({endpoint:fields.get('endpoint').trim(),key:fields.get('key').trim()});
};
function useInvite(value) {
  const target=parseInvite(value);
  if (!target) return syncStatus('O link está sem a chave. No Em Dia já conectado, toque em Mostrar código do iPhone e cole aqui o código que começa com ED-.');
  void connect(target,true);
}
$('#useInvite')?.addEventListener('click',()=>{
  const input=$('#inviteInput');
  input.blur();
  useInvite(input.value);
});
$('#inviteInput')?.addEventListener('keydown',event=>{
  if (event.key!=='Enter') return;
  event.preventDefault();
  $('#useInvite').click();
});
$('#inviteForm')?.addEventListener('submit',event=>{
  event.preventDefault();
  useInvite(new FormData(event.currentTarget).get('invite'));
});
$('#shareLink').onclick=async ()=>{
  if (!connection) return;
  const url=new URL('./?v=63',location.href);
  url.hash=new URLSearchParams({endpoint:connection.endpoint,key:connection.key}).toString();
  try {await navigator.clipboard.writeText(url.href);syncStatus('Link compartilhado copiado. Ele abre os dados sincronizados.');}
  catch {prompt('Copie o link de acesso',url.href);}
};
$('#showAccessCode').onclick=()=>{
  if (!connection?.key || connection.endpoint!==personalEndpoint) return;
  const field=$('#visibleAccessCode');
  field.value='ED-'+connection.key;
  $('#accessCodePanel').hidden=false;
  field.focus();
  field.select();
};
$('#copyAccessCode').onclick=async ()=>{
  if (!connection?.key || connection.endpoint!==personalEndpoint) return;
  const code='ED-'+connection.key;
  try {
    await navigator.clipboard.writeText(code);
    syncStatus('Código copiado. Cole no campo Link ou código de acesso do outro aparelho.');
  } catch {
    const field=$('#visibleAccessCode');
    field.focus();
    field.select();
    syncStatus('Código selecionado. Use a opção Copiar do seu aparelho.');
  }
};
$('#disconnect').onclick=()=>{
  if (busy) return;
  setConnection(null);syncState='Neste aparelho';render();updateConfig();syncStatus('Desconectado. A cópia neste aparelho foi mantida.');
};
$('#export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify({rows:data.rows},null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='em-dia-backup.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
};
function validRows(rows) {
  return Array.isArray(rows) && rows.length<=10000 && new Set(rows.map(row=>row?.id)).size===rows.length &&
    rows.every(row=>row && /^[\w-]{1,100}$/.test(row.id) && ['debt','income'].includes(row.type) &&
      typeof row.name==='string' && row.name.trim() && row.name.length<=120 &&
      Number.isSafeInteger(row.amount) && row.amount>0 && /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
      Number.isInteger(row.current) && Number.isInteger(row.total) && row.current>=1 && row.current<=row.total && row.total<=120 && typeof row.paid==='boolean');
}
async function importBackup(text) {
  const incoming = JSON.parse(text).rows;
  if (!validRows(incoming)) throw new Error('Arquivo de dados inválido.');
  const ids = new Set(data.rows.map(row=>row.id));
  const additions = incoming.filter(row=>!metadataIds.has(row.id) && !ids.has(row.id));
  if (additions.length && !await save([...data.rows,...additions])) {
    syncStatus('Não foi possível salvar a importação.');
    return false;
  }
  if (additions.some(row=>row.date.startsWith('2026-12'))) {
    month='2026-12';
    render();
  }
  syncStatus(additions.length+' lançamentos importados.');
  return true;
}
$('#import').onchange=async event=>{
  try {
    const file=event.currentTarget.files[0];
    if (file) await importBackup(await file.text());
  } catch(error) {syncStatus(error.message);}
  finally {$('#import').value='';}
};
$('#pasteBackup')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  try {
    if (await importBackup(form.elements.backup.value)) form.reset();
  } catch(error) {syncStatus(error.message);}
});
function startLegacyAccess() {
  const invite=parseInvite(location.href);
  if (invite) {
    openSettings(true);
    const input=$('#inviteInput') || $('#inviteForm')?.elements?.invite;
    if (input) input.value=location.href;
    void connect(invite,true);
    return;
  }
  if (!location.hash && startPages.includes(preferences.launchPage) && preferences.launchPage!=='inicio') navigate(preferences.launchPage,{replace:true});
  else render();
  void refresh();
}
window.addEventListener('popstate',restoreNavigation);
window.addEventListener('hashchange',restoreNavigation);
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) return;
  if (syncCalendarMonth()) render();
  void refresh();
  if (page==='investimentos') void fetchCdiHistory();
});
setInterval(()=>{
  if (document.hidden || document.querySelector('dialog[open]')) return;
  if (syncCalendarMonth()) render();
  if (page==='investimentos') void fetchCdiHistory();
  void refresh();
},30000);
if ('serviceWorker' in navigator) {
  const worker = navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>null);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) return;
    void worker.then(registration=>registration?.update()).catch(()=>{});
  });
}
$('#reloadApp')?.addEventListener('click',()=>{
  const url = new URL(location.href);
  url.searchParams.set('recarregar',String(Date.now()));
  location.replace(url.href);
});

