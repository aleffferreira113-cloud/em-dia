'use strict';
const $ = selector => document.querySelector(selector);
const storage = 'em-dia-v1';
const backup = 'em-dia-connection-v1';
const bankStorage = 'em-dia-bank-balances-v1';
const read = (key, fallback) => JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
let data = read(storage, {rows: [], revision: 0});
let connection = read(backup, null);
let banks = read(bankStorage, []);
let bankId = null;
let month = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Fortaleza',year:'numeric',month:'2-digit'}).format(new Date());
let period = '05';
let page = '';
let edit = null;
let busy = false;
let syncState = connection ? 'Conectando…' : 'Neste aparelho';
const money = cents => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const dateLabel = date => date.slice(8,10)+'/'+date.slice(5,7);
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
function list(rows) {
  return '<div class="panel">'+(rows.map(row=>{
    const action = row.paid ? 'Desfazer baixa' : row.type==='income' ? 'Marcar recebido' : 'Marcar pago';
    const status = row.paid ? row.type==='income' ? ' · Recebido' : ' · Pago' : '';
    const part = row.total>1 ? ' · Parcela '+row.current+'/'+row.total : '';
    return '<div class="row"><button class="state" data-toggle="'+row.id+'" aria-pressed="'+row.paid+'" aria-label="'+action+': '+escape(row.name)+'">'+(row.paid?'✓':'○')+'</button><button class="row-text" data-edit="'+row.id+'"><span>'+escape(row.name)+'</span><small>'+dateLabel(row.date)+part+status+'</small></button><b>'+money(row.amount)+'</b></div>';
  }).join('') || empty('Nenhum lançamento aqui.'))+'</div>';
}
function alerts(rows, message) {
  return '<div class="panel">'+(rows.map(row=>'<div class="alert"><span aria-hidden="true">'+(row.current===row.total&&row.total>1?'✓':'◷')+'</span><div><b>'+escape(row.name)+'</b><small>'+message(row)+'</small></div></div>').join('') || empty('Nenhum aviso neste mês.'))+'</div>';
}
function render() {
  page = ['dividas','ganhos','bancos'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'inicio';
  document.querySelectorAll('nav button').forEach(button=>button.setAttribute('aria-current',button.dataset.page===page?'page':'false'));
  const label = new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
  $('#month').textContent = label;
  $('.month').classList.toggle('bank-month', page === 'bancos');
  if ($('#syncIndicator')) $('#syncIndicator').textContent = syncState;
  if (page === 'bancos') {
    renderBanks();
    return;
  }
  const rows = rowsOfMonth();
  const debts = rows.filter(row=>row.type==='debt');
  const incomes = rows.filter(row=>row.type==='income');
  const due = debts.filter(row=>!row.paid);
  if (page==='inicio') {
    const final = debts.filter(row=>row.total>1 && row.current===row.total);
    const soon = debts.filter(row=>row.total>1 && row.total-row.current===1);
    const coming = due.filter(row=>row.date>=today()).slice(0,5);
    const paid = sum(debts)-sum(due);
    const received = sum(incomes.filter(row=>row.paid));
    const paidPercent = sum(debts) ? Math.round(100*paid/sum(debts)) : 0;
    $('#view').innerHTML = '<section class="hero"><div class="hero-main"><p>Falta pagar no mês</p><strong>'+money(sum(due))+'</strong><span class="hero-count">'+due.length+' contas em aberto</span><div class="payment-progress"><progress value="'+paidPercent+'" max="100" aria-label="Percentual pago no mês"></progress><p>'+money(paid)+' pagos <span>'+paidPercent+'%</span></p></div></div><div class="metrics"><div><span>Recebido</span><b class="positive">'+money(received)+'</b></div><div><span>Saldo previsto</span><b>'+money(sum(incomes)-sum(debts))+'</b></div></div></section>'
      +(data.rows.length===0 && !connection ? '<section class="section panel empty connect-card"><p>Já usa o Em Dia em outro aparelho?</p><button data-connect class="primary">Conectar minhas contas</button></section>' : '')
      +'<div class="dashboard-grid">'
      +'<section class="section"><div class="section-head"><h2>Últimas parcelas</h2></div>'+alerts(final,row=>'Termina neste mês · '+dateLabel(row.date)+' · '+money(row.amount))+'</section>'
      +'<section class="section"><div class="section-head"><h2>Falta só mais uma</h2></div>'+alerts(soon,row=>'Última parcela em '+dateLabel(shifted(row.date,1))+' · '+money(row.amount))+'</section>'
      +'<section class="section"><div class="section-head"><h2>Próximos vencimentos</h2></div>'+alerts(coming,row=>dateLabel(row.date)+' · '+money(row.amount))+'</section></div>';
    if (month==='2026-12' && debts.some(row=>row.id.startsWith('print-'))) {
      $('#view').insertAdjacentHTML('beforeend','<p class="note">Importação dos prints de dezembro. Os lançamentos visíveis correspondem ao saldo em aberto. O app anterior registrava mais R$ 905,23 em despesas sem detalhes nos prints.</p>');
    }
    return;
  }
  if (page==='dividas') {
    const selected = debts.filter(row=>period==='05' ? Number(row.date.slice(-2))<=5 : period==='20' ? row.date.endsWith('-20') : Number(row.date.slice(-2))>5&&!row.date.endsWith('-20'));
    $('#view').innerHTML = '<section><div class="section-head"><h2>Dívidas</h2><button data-add="debt" class="primary">+ Nova dívida</button></div><div class="tabs">'+[['05','Dia 05'],['20','Dia 20'],['other','Outras datas']].map(([id,label])=>'<button data-period="'+id+'" class="'+(id===period?'selected':'')+'" aria-pressed="'+(id===period)+'">'+label+'</button>').join('')+'</div><p class="summary">Em aberto '+money(sum(selected.filter(row=>!row.paid)))+' · Total '+money(sum(selected))+'</p>'+list(selected)+'</section>';
    return;
  }
  $('#view').innerHTML = '<section><div class="section-head"><h2>Recebimentos</h2><button data-add="income" class="primary">+ Novo ganho</button></div><p class="summary">Recebido '+money(sum(incomes.filter(row=>row.paid)))+' · Previsto '+money(sum(incomes))+'</p>'+list(incomes)+'</section>';
}
function renderBanks() {
  $('#month').textContent = 'Saldos bancários';
  const updated = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'});
  const accounts = banks.map(bank =>
    '<div class="row"><button class="row-text" data-bank-id="'+bank.id+'"><span>'+escape(bank.name)+'</span><small>Atualizado em '+updated.format(new Date(bank.updatedAt))+'</small></button><b>'+money(bank.amount)+'</b></div>'
  ).join('') || empty('Nenhuma conta cadastrada.');
  const total = banks.reduce((value, bank) => value + bank.amount, 0);
  $('#view').innerHTML = '<section class="hero bank-total"><div class="hero-main"><p>Saldo total informado</p><strong>'+money(total)+'</strong></div></section>'
    +'<section class="section"><div class="section-head"><h2>Minhas contas</h2><button class="primary" data-bank-add>+ Nova conta</button></div><div class="panel">'+accounts+'</div><p class="note">Saldos manuais, guardados neste aparelho.</p></section>';
}
function openBankEditor(id) {
  const bank = banks.find(item => item.id === id);
  bankId = bank?.id ?? null;
  const form = $('#bankForm');
  form.elements.bankName.value = bank?.name ?? '';
  form.elements.bankAmount.value = bank ? (bank.amount/100).toFixed(2).replace('.',',') : '';
  $('#removeBank').hidden = !bank;
  $('#bankError').textContent = '';
  $('#bankEditor').showModal();
}
function saveBanks(next) {
  try {
    localStorage.setItem(bankStorage, JSON.stringify(next));
  } catch {
    $('#bankError').textContent = 'Não consegui salvar neste aparelho. Tente novamente.';
    return;
  }
  banks = next;
  $('#bankEditor').close();
  render();
}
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
  const entry = {id:bankId ?? uniqueId(),name,amount,updatedAt:new Date().toISOString()};
  saveBanks(bankId ? banks.map(bank => bank.id === bankId ? entry : bank) : [...banks,entry]);
});
$('#removeBank')?.addEventListener('click', () => {
  if (bankId && confirm('Excluir o saldo desta conta?')) saveBanks(banks.filter(bank => bank.id !== bankId));
});
function setData(next) {
  localStorage.setItem(storage,JSON.stringify(next));
  data = next;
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
    body:JSON.stringify({...payload,key:target.key}),
    signal:controller.signal
    });
    if (!response.ok) throw new Error('O Apps Script não respondeu (HTTP '+response.status+').');
    return await response.json();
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
async function save(rows) {
  if (busy) return false;
  busy = true;
  try {
    if (!connection) {
      setData({rows,revision:0});
    } else {
      const result = await api(connection,{action:'save',revision:data.revision,rows});
      if (result.conflict) {
        setData(result.data);
        throw new Error('O outro celular atualizou as contas. Revise e salve sua alteração de novo.');
      }
      if (!result.ok) throw new Error(result.error || 'Não deu para salvar no Apps Script.');
      setData(result.data);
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
    syncState = 'Sincronizado';
    if (result.data.revision!==data.revision) setData(result.data);
    else render();
    message('');
  } catch {
    syncState = 'Sem conexão';
    render();
    message('Sem conexão com o Apps Script. Exibindo a última cópia salva neste aparelho.');
  } finally {
    busy = false;
  }
}
function openEditor(row, type) {
  const form = $('#entry');
  form.reset();
  edit = row;
  form.dataset.type = type;
  $('#editorTitle').textContent = row ? 'Editar lançamento' : type==='income' ? 'Novo ganho' : 'Nova dívida';
  $('#paidLabel').textContent = type==='income' ? 'Já recebi' : 'Já paguei';
  $('#installments').hidden = type==='income' || !!row;
  $('#remove').hidden = !row;
  const defaultDay = type==='debt' && period!=='other' ? period : today().slice(-2);
  form.elements.date.value = row?.date || month+'-'+Math.min(Number(defaultDay),28).toString().padStart(2,'0');
  form.elements.name.value = row?.name || '';
  form.elements.amount.value = row ? (row.amount/100).toFixed(2).replace('.',',') : '';
  form.elements.paid.checked = !!row?.paid;
  $('#editor').showModal();
}
$('#entry').addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  const raw = values.get('amount').trim().replace(/\s/g,'');
  const normalized = raw.includes(',') ? raw.replace(/\./g,'').replace(',','.') : raw;
  const amount = Math.round(Number(normalized)*100);
  const current = edit?.current ?? Number(values.get('current'));
  const total = edit?.total ?? Number(values.get('total'));
  if (!/^\d+(\.\d{1,2})?$/.test(normalized) || !Number.isSafeInteger(amount) || amount<=0 || current>total || !values.get('name').trim()) {
    alert('Confira a descrição, o valor e o número das parcelas.');
    return;
  }
  const row = {id:edit?.id || uniqueId(),type:form.dataset.type,name:values.get('name').trim(),amount,date:values.get('date'),current,total,paid:values.has('paid')};
  const offsetCount = edit ? 1 : total-current+1;
  const additions = Array.from({length:offsetCount},(_,offset)=>({...row,id:offset?uniqueId():row.id,date:shifted(row.date,offset),current:current+offset,paid:offset===0 && row.paid}));
  if (await save([...data.rows.filter(existing=>existing.id!==row.id),...additions])) {
    month = row.date.slice(0,7);
    if (row.type==='debt') period = Number(row.date.slice(-2))<=5?'05':row.date.endsWith('-20')?'20':'other';
    $('#editor').close();
    render();
  }
});
$('#remove').onclick = async () => {
  if (edit && confirm('Excluir este lançamento?') && await save(data.rows.filter(row=>row.id!==edit.id))) $('#editor').close();
};
document.querySelectorAll('.close').forEach(button=>button.onclick=()=>button.closest('dialog').close());
$('#prev').onclick=()=>{month=shifted(month+'-01',-1).slice(0,7);render();};
$('#next').onclick=()=>{month=shifted(month+'-01',1).slice(0,7);render();};
document.querySelector('nav').onclick=event=>{
  const button = event.target.closest('[data-page]');
  if (button) location.hash=button.dataset.page;
};
$('#view').onclick=event=>{
  const button = event.target.closest('button');
  if (!button) return;
  const {add,edit:editId,toggle,period:nextPeriod,bankId:accountId}=button.dataset;
  if (accountId || button.hasAttribute('data-bank-add')) {
    openBankEditor(accountId);
    return;
  }
  if (button.hasAttribute('data-connect')) $('#settings').click();
  if (add) openEditor(null,add);
  if (editId) {
    const row = data.rows.find(row=>row.id===editId);
    if (row) openEditor(row,row.type);
  }
  if (toggle) void save(data.rows.map(row=>row.id===toggle ? {...row,paid:!row.paid} : row));
  if (nextPeriod) {period=nextPeriod;render();}
};
function updateConfig() {
  const form = $('#connection');
  form.elements.endpoint.value=connection?.endpoint || '';
  form.elements.key.value=connection?.key || '';
  $('#shareLink').hidden=$('#disconnect').hidden=!connection;
}
$('#settings').onclick=()=>{updateConfig();$('#config').showModal();};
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
    if (!fromInvite && !result.data.rows.length && data.rows.length && confirm('Enviar os lançamentos deste aparelho para a conta compartilhada?')) {
      result=await api(target,{action:'save',revision:result.data.revision,rows:data.rows});
      if (!result.ok) throw new Error(result.error || 'A conta mudou. Tente novamente.');
    } else if (data.rows.length && (!connection || target.endpoint!==connection.endpoint) &&
      !confirm('Carregar as contas compartilhadas neste aparelho?')) {
      syncStatus('Conexão cancelada.');
      return;
    }
    const months=[...new Set(result.data.rows.map(row=>row.date.slice(0,7)))].sort();
    if (!months.includes(month) && months.length) month=months.find(candidate=>candidate>=month) || months.at(-1);
    syncState='Sincronizado';
    setConnection(target);
    setData(result.data);
    updateConfig();
    syncStatus('Contas sincronizadas.');
    message('');
    if (fromInvite) {
      history.replaceState(null,'','#inicio');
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
    if ($('#useInvite')) $('#useInvite').textContent='Usar link de acesso';
  }
}
function parseInvite(value) {
  try {
    const url=new URL(value.trim(),location.href);
    const fields=new URLSearchParams(url.hash.slice(1));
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
  if (!target) return syncStatus('O link veio incompleto. No PC, copie pelo botão Copiar link de acesso.');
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
  const url=new URL('./?v=7',location.href);
  url.hash=new URLSearchParams({endpoint:connection.endpoint,key:connection.key}).toString();
  try {await navigator.clipboard.writeText(url.href);syncStatus('Link copiado. Envie apenas para quem pode acessar e editar as contas.');}
  catch {prompt('Copie o link de acesso',url.href);}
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
  const additions = incoming.filter(row=>!ids.has(row.id));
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
const invite=parseInvite(location.href);
if (invite) {
  updateConfig();
  const input=$('#inviteInput') || $('#inviteForm')?.elements?.invite;
  if (input) input.value=location.href;
  $('#config').showModal();
  void connect(invite,true);
}
window.addEventListener('hashchange',render);
document.addEventListener('visibilitychange',()=>{if (!document.hidden) void refresh();});
setInterval(()=>{if (!document.hidden && !document.querySelector('dialog[open]')) void refresh();},30000);
render();
void refresh();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
