const PLUGGY_ITEM_ID_ = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function pluggy_(request, properties) {
  const clientId = properties.getProperty('PLUGGY_CLIENT_ID');
  const clientSecret = properties.getProperty('PLUGGY_CLIENT_SECRET');
  const ownerKey = properties.getProperty('PLUGGY_OWNER_KEY');
  const personal = !!properties.getProperty('AUTH_PASSWORD');
  if (!clientId || !clientSecret || (!personal && !ownerKey)) {
    return {ok:false,code:'PLUGGY_SETUP',error:'A integração com a Pluggy ainda precisa ser ativada no servidor.'};
  }
  if (!personal && !sameAccessValue_(ownerKey,request.ownerKey)) {
    return {ok:false,code:'PLUGGY_OWNER',error:'Informe a chave de proteção do Open Finance.'};
  }
  if (!['pluggy_read','pluggy_connect','pluggy_link','pluggy_balance'].includes(request.action)) {
    return {ok:false,error:'Operação inválida.'};
  }
  const cache = CacheService.getScriptCache();
  try {
    let apiKey = cache.get('pluggy-api-key');
    if (!apiKey) {
      apiKey = pluggyFetch_('/auth',null,{clientId,clientSecret}).apiKey;
      if (!apiKey) throw new Error();
      cache.put('pluggy-api-key',apiKey,1800);
    }
    const items = JSON.parse(properties.getProperty('PLUGGY_ITEMS') || '[]');
    if (request.action==='pluggy_connect') {
      const {results} = pluggyFetch_('/connectors?isOpenFinance=true&sandbox=false',apiKey);
      const connectorIds = (results || []).filter(item=>item.isOpenFinance===true && item.type==='PERSONAL_BANK' && Number.isInteger(item.id)).map(item=>item.id);
      if (!connectorIds.length) return {ok:false,error:'A Pluggy não disponibilizou bancos de Open Finance para este projeto.'};
      const flow = Utilities.getUuid();
      const {accessToken} = pluggyFetch_('/connect_token',apiKey,{options:{clientUserId:flow}});
      if (!accessToken) throw new Error();
      cache.put('pluggy-flow:'+flow,'pending',1800);
      return {ok:true,accessToken,flow,connectorIds};
    }
    if (request.action==='pluggy_link') {
      if (!PLUGGY_ITEM_ID_.test(request.itemId) || !PLUGGY_ITEM_ID_.test(request.flow) ||
          cache.get('pluggy-flow:'+request.flow)!=='pending') return {ok:false,error:'A autorização expirou. Inicie a conexão de novo.'};
      const item = pluggyFetch_('/items/'+request.itemId,apiKey);
      if (item.id!==request.itemId || item.clientUserId!==request.flow || item.connector?.isOpenFinance!==true) {
        return {ok:false,error:'A conexão não foi reconhecida como Open Finance desta sessão.'};
      }
      const lock = LockService.getScriptLock();
      lock.waitLock(8000);
      try {
        const current = JSON.parse(properties.getProperty('PLUGGY_ITEMS') || '[]');
        if (!current.includes(item.id)) properties.setProperty('PLUGGY_ITEMS',JSON.stringify([...current,item.id]));
        cache.remove('pluggy-flow:'+request.flow);
      } finally {
        lock.releaseLock();
      }
      return {ok:true};
    }
    if (request.action==='pluggy_balance') {
      if (!items.includes(request.itemId) || !PLUGGY_ITEM_ID_.test(request.accountId)) return {ok:false,error:'Conta inválida.'};
      const accounts = pluggyFetch_('/accounts?type=BANK&itemId='+request.itemId,apiKey).results || [];
      if (!accounts.some(account=>account.id===request.accountId && account.currencyCode==='BRL')) return {ok:false,error:'Conta inválida.'};
      const balance = pluggyFetch_('/accounts/'+request.accountId+'/balance',apiKey);
      if (balance.currencyCode!=='BRL' || !Number.isFinite(balance.balance)) throw new Error();
      return {ok:true,balance:Math.round(balance.balance*100),updatedAt:balance.updateDateTime};
    }
    const connections = [];
    for (const id of items) {
      try {
        const item = pluggyFetch_('/items/'+id,apiKey);
        const accounts = pluggyFetch_('/accounts?type=BANK&itemId='+id,apiKey).results || [];
        connections.push({id,name:item.connector?.name || 'Banco',updatedAt:item.lastUpdatedAt,status:item.status,
          accounts:accounts.filter(account=>account.currencyCode==='BRL' && Number.isFinite(account.balance)).map(account=>({
            id:account.id,name:account.name || 'Conta bancária',balance:Math.round(account.balance*100)
          }))});
      } catch {
        connections.push({id,unavailable:true});
      }
    }
    return {ok:true,connections};
  } catch {
    return {ok:false,error:'A Pluggy não conseguiu responder agora. Tente novamente.'};
  }
}

function pluggyFetch_(path,key,payload) {
  const auth = key ? {headers:{'X-API-KEY':key}} : {};
  const body = payload ? {method:'post',contentType:'application/json',payload:JSON.stringify(payload)} : {};
  const response = UrlFetchApp.fetch('https://api.pluggy.ai'+path,{...auth,...body,followRedirects:false,muteHttpExceptions:true});
  const status = response.getResponseCode();
  if (status<200 || status>=300) throw new Error();
  return JSON.parse(response.getContentText());
}
