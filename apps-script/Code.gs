function configurar() {
  const properties = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let key = properties.getProperty('ACCESS_KEY');
    if (!key) {
      key = (Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,'');
      properties.setProperty('ACCESS_KEY',key);
    }
    console.log('Chave de acesso: '+key);
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return json_({ok:true,message:'Em Dia · Serviço disponível'});
}

function doPost(event) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const content = event.postData.contents;
    if (content.length > 4000000) return json_({ok:false,error:'Arquivo grande demais.'});
    const request = JSON.parse(content);
    const properties = PropertiesService.getScriptProperties();
    if (!request || typeof request.action!=='string') return json_({ok:false,error:'Operação inválida.'});
    if (request.action==='auth_status') return json_(accessResponse_(request,properties));
    locked = lock.tryLock(8000);
    if (!locked) return json_({ok:false,error:'O app está ocupado. Tente de novo.'});
    if (request.action.startsWith('auth_')) return json_(accessResponse_(request,properties));
    if (properties.getProperty('AUTH_PASSWORD')) {
      if (!accessSession_(request.token,properties)) {
        return json_({ok:false,code:'AUTH_REQUIRED',error:'Entre no Em Dia para acessar os dados.'});
      }
    } else {
      const key = properties.getProperty('ACCESS_KEY');
      if (!key || !sameAccessValue_(key,request.key)) return json_({ok:false,error:'Chave de acesso inválida.'});
    }
    if (request.action.startsWith('pluggy_')) {
      lock.releaseLock();
      locked = false;
      return json_(pluggy_(request,properties));
    }
    if (!['read','save'].includes(request.action)) return json_({ok:false,error:'Operação inválida.'});
    const saved = properties.getProperties();
    const revision = Number(saved.DATA_REVISION || 0);
    const active = saved.DATA_SLOT || 'A';
    const prefix = 'ROWS_' + active + '_';
    const parts = Number(saved[prefix + 'COUNT'] || 0);
    const rows = parts ? JSON.parse(Array.from({length:parts}, (_,i)=>saved[prefix+i]).join('')) : [];
    let data = {revision,rows};
    if (request.action==='read') return json_({ok:true,data});
    if (request.revision!==data.revision) return json_({ok:false,conflict:true,data});
    if (!validRows_(request.rows)) return json_({ok:false,error:'Lançamentos inválidos.'});
    data={revision:data.revision+1,rows:request.rows};
    const encoded = JSON.stringify(data.rows);
    if (Utilities.newBlob(encoded).getBytes().length > 220000) {
      return json_({ok:false,error:'Armazenamento cheio. Exporte os lançamentos antigos para liberar espaço.'});
    }
    const chars = Array.from(encoded);
    const next = active === 'A' ? 'B' : 'A';
    const nextPrefix = 'ROWS_' + next + '_';
    const update = {};
    let count = 0;
    for (let index=0;index<chars.length;index+=2000) {
      update[nextPrefix+count++] = chars.slice(index,index+2000).join('');
    }
    update[nextPrefix+'COUNT'] = String(count);
    for (const name of Object.keys(saved)) {
      if (name.startsWith(nextPrefix) && !(name in update)) properties.deleteProperty(name);
    }
    properties.setProperties(update);
    properties.setProperties({DATA_REVISION:String(data.revision),DATA_SLOT:next});
    return json_({ok:true,data});
  } catch(error) {
    return json_({ok:false,error:'Não deu para acessar os dados do app.'});
  } finally {
    if (locked) lock.releaseLock();
  }
}

function validRows_(rows) {
  return Array.isArray(rows) && rows.length<=10000 && new Set(rows.map(row=>row?.id)).size===rows.length &&
    rows.every(row=>row && typeof row.id==='string' && /^[\w-]{1,100}$/.test(row.id) &&
      ['debt','income'].includes(row.type) && typeof row.name==='string' &&
      row.name.trim() && row.name.length<=120 && Number.isSafeInteger(row.amount) && row.amount>0 &&
      typeof row.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
      Number.isInteger(row.current) && Number.isInteger(row.total) && row.current>=1 &&
      row.current<=row.total && row.total<=120 && typeof row.paid==='boolean');
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
