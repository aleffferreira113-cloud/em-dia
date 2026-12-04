function configurar() {
  const properties = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let key = properties.getProperty('ACCESS_KEY');
    if (!key) {
      key = (Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,'');
      const book = SpreadsheetApp.create('Em Dia · Dados');
      book.getSheets()[0].setName('Versões').appendRow(['Revisão','Dados']);
      properties.setProperties({SHEET_ID:book.getId(),ACCESS_KEY:key});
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
    const key = properties.getProperty('ACCESS_KEY');
    if (!key || typeof request.key !== 'string' || request.key !== key) {
      return json_({ok:false,error:'Chave de acesso inválida.'});
    }
    if (!['read','save'].includes(request.action)) return json_({ok:false,error:'Operação inválida.'});
    locked = lock.tryLock(8000);
    if (!locked) return json_({ok:false,error:'A planilha está ocupada. Tente de novo.'});
    const sheet = SpreadsheetApp.openById(properties.getProperty('SHEET_ID')).getSheetByName('Versões');
    const line = sheet.getLastRow();
    let data = {revision:0,rows:[]};
    if (line>1) {
      const [revision,...chunks] = sheet.getRange(line,1,1,sheet.getLastColumn()).getValues()[0];
      data={revision,rows:JSON.parse(chunks.filter(Boolean).map(chunk=>chunk.slice(1)).join(''))};
    }
    if (request.action==='read') return json_({ok:true,data});
    if (request.revision!==data.revision) return json_({ok:false,conflict:true,data});
    if (!validRows_(request.rows)) return json_({ok:false,error:'Lançamentos inválidos.'});
    data={revision:data.revision+1,rows:request.rows};
    const chars=Array.from(JSON.stringify(data.rows));
    const values=[data.revision];
    for (let index=0;index<chars.length;index+=12000) {
      values.push('~'+chars.slice(index,index+12000).join(''));
    }
    if (values.length>sheet.getMaxColumns()) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(),values.length-sheet.getMaxColumns());
    }
    sheet.getRange(line+1,1,1,values.length).setValues([values]);
    SpreadsheetApp.flush();
    return json_({ok:true,data});
  } catch(error) {
    return json_({ok:false,error:'Não deu para acessar os dados da planilha.'});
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
