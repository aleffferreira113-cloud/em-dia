const accessOrigin_ = 'https://aleffferreira113-cloud.github.io';
const accessRp_ = 'aleffferreira113-cloud.github.io';
const accessTokenDuration_ = 30*60*1000;
const accessChallengeDuration_ = 120000;

// Run only from the project editor. The code is single-use and expires in 30 minutes.
function prepararAcesso() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const properties = PropertiesService.getScriptProperties();
    if (properties.getProperty('AUTH_PASSWORD')) throw Error('O acesso individual já está ativo.');
    const code = randomAccessValue_();
    properties.setProperty('AUTH_SETUP',JSON.stringify({hash:accessHash_(code),expires:Date.now()+30*60*1000}));
    console.log('Código temporário para criar o acesso do Em Dia: '+code);
  } finally { lock.releaseLock(); }
}

function accessResponse_(request,properties) {
  const stored = properties.getProperty('AUTH_PASSWORD');
  const owner = stored && JSON.parse(stored);
  const session = accessSession_(request.token,properties);
  const action = request.action;
  if (action==='auth_status') return {ok:true,mode:owner?'personal':properties.getProperty('AUTH_SETUP')?'setup':'legacy',
    passkey:owner ? !!properties.getProperty('AUTH_PASSKEY') : false};
  if (action==='auth_setup') return setupPersonalAccess_(request,properties,owner);
  if (!owner) return {ok:false,error:'O acesso individual ainda precisa ser ativado.'};

  if (action==='auth_login') {
    const now = Date.now();
    const earlier = JSON.parse(properties.getProperty('AUTH_ATTEMPTS') || '{}');
    const attempts = earlier.expires>now ? earlier : {count:0,expires:now+300000};
    if (attempts.count>=8) return {ok:false,error:'Aguarde cinco minutos e tente de novo.'};
    const valid = typeof request.username==='string' && request.username.trim().toLowerCase()===owner.username
      && validAccessPassword_(request.password) && sameAccessValue_(accessPassword_(request.password,owner.salt),owner.hash);
    if (!valid) {
      attempts.count++;
      properties.setProperty('AUTH_ATTEMPTS',JSON.stringify(attempts));
      return {ok:false,error:'Login ou senha incorretos.'};
    }
    properties.deleteProperty('AUTH_ATTEMPTS');
    return issueAccessSession_(properties,true);
  }

  if (action==='auth_logout') {
    if (session) properties.deleteProperty('AUTH_SESSION_'+accessHash_(request.token));
    return {ok:true};
  }

  const passkey = JSON.parse(properties.getProperty('AUTH_PASSKEY') || 'null');
  if (action==='auth_register_begin' || action==='auth_register_finish') {
    if (!session?.password) return {ok:false,error:'Entre com sua senha para cadastrar o Face ID.'};
    const purpose = 'register:'+accessHash_(request.token);
    if (action==='auth_register_begin') {
      return {ok:true,challenge:createAccessChallenge_(properties,purpose),rpId:accessRp_,
        userId:owner.id,username:owner.username,exclude:passkey?.id ?? null};
    }
    const key = checkAccessRegistration_(request,properties,purpose);
    if (!key) return {ok:false,error:'Não consegui confirmar o cadastro da chave de acesso.'};
    properties.setProperty('AUTH_PASSKEY',JSON.stringify(key));
    return {ok:true};
  }
  if (action==='auth_passkey_begin') {
    if (!passkey) return {ok:false,error:'Entre com a senha e cadastre o Face ID primeiro.'};
    return {ok:true,challenge:createAccessChallenge_(properties,'login'),id:passkey.id,rpId:accessRp_};
  }
  if (action==='auth_passkey_finish') {
    if (!passkey || request.id!==passkey.id || (request.userHandle && request.userHandle!==owner.id)) {
      return {ok:false,error:'Chave de acesso inválida.'};
    }
    const response = accessClientData_(request,properties,'login','webauthn.get');
    const data = accessAuthenticatorData_(request.authenticatorData);
    const signature = decodeAccessValue_(request.signature,100);
    if (!response || !data || !signature || (passkey.counter && data.counter && data.counter<=passkey.counter)) {
      return {ok:false,error:'Não consegui confirmar o Face ID. Tente entrar com a senha.'};
    }
    const signed = Uint8Array.from([...data.bytes,...EmDiaCrypto.sha256(response.bytes)]);
    const publicKey = decodeAccessValue_(passkey.publicKey,65);
    if (!EmDiaCrypto.p256.verify(signature,signed,publicKey,{format:'der',prehash:true,lowS:false})
      || !consumeAccessChallenge_(properties,response.challenge)) {
      return {ok:false,error:'O Face ID não pôde ser confirmado. Abra um novo pedido e tente de novo.'};
    }
    if (data.counter>passkey.counter) {
      properties.setProperty('AUTH_PASSKEY',JSON.stringify({...passkey,counter:data.counter}));
    }
    return issueAccessSession_(properties,false);
  }
  return {ok:false,error:'Operação inválida.'};
}

function setupPersonalAccess_(request,properties,owner) {
  const setup = JSON.parse(properties.getProperty('AUTH_SETUP') || 'null');
  if (owner || !setup || setup.expires<Date.now() || !/^[A-Za-z0-9_-]{43}$/.test(request.code ?? '')
      || !sameAccessValue_(accessHash_(request.code),setup.hash)) {
    return {ok:false,error:'Código de ativação inválido ou expirado.'};
  }
  const username = typeof request.username==='string' ? request.username.trim().toLowerCase() : '';
  if (!/^[a-z0-9@._+-]{3,120}$/.test(username) || !validAccessPassword_(request.password)) {
    return {ok:false,error:'Escolha um login e uma senha de 12 a 128 caracteres.'};
  }
  const salt = randomAccessValue_();
  const details = {id:randomAccessValue_(),username,salt,hash:accessPassword_(request.password,salt)};
  properties.setProperties({AUTH_PASSWORD:JSON.stringify(details),AUTH_SECRET:randomAccessValue_()});
  properties.deleteProperty('AUTH_SETUP');
  return issueAccessSession_(properties,true);
}
function validAccessPassword_(password) {
  return typeof password==='string' && password.length>=12 && password.length<=128;
}
function accessPassword_(password,salt) {
  return encodeAccessValue_(EmDiaCrypto.pbkdf2(EmDiaCrypto.sha256,accessBytes_(password),
    decodeAccessValue_(salt,32),{c:600000,dkLen:32}));
}
function accessSession_(token,properties) {
  if (typeof token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const session = JSON.parse(properties.getProperty('AUTH_SESSION_'+accessHash_(token)) || 'null');
  return session?.expires>Date.now() ? session : null;
}
function issueAccessSession_(properties,password) {
  const now = Date.now();
  const tokens = Object.entries(properties.getProperties()).filter(([key])=>key.startsWith('AUTH_SESSION_'))
    .map(([key,value])=>({key,expires:JSON.parse(value).expires})).sort((a,b)=>b.expires-a.expires);
  for (const [i,entry] of tokens.entries()) if (i>=7 || entry.expires<=now) properties.deleteProperty(entry.key);
  const token = randomAccessValue_();
  const expires = now+accessTokenDuration_;
  properties.setProperty('AUTH_SESSION_'+accessHash_(token),JSON.stringify({expires,password}));
  return {ok:true,token,expires,password,passkey:!!properties.getProperty('AUTH_PASSKEY')};
}
function createAccessChallenge_(properties,purpose) {
  const payload = encodeAccessValue_(accessBytes_(JSON.stringify({nonce:randomAccessValue_(),purpose,
    expires:Date.now()+accessChallengeDuration_})));
  return payload+'.'+signAccessChallenge_(properties,payload);
}
function signAccessChallenge_(properties,payload) {
  return encodeAccessValue_(EmDiaCrypto.hmac(EmDiaCrypto.sha256,
    decodeAccessValue_(properties.getProperty('AUTH_SECRET'),32),accessBytes_(payload)));
}
function accessClientData_(request,properties,purpose,type) {
  const bytes = decodeAccessValue_(request.clientDataJSON,2048);
  if (!bytes) return null;
  const data = JSON.parse(accessString_(bytes));
  if (data.type!==type || data.origin!==accessOrigin_ || data.crossOrigin===true || data.topOrigin
    || typeof data.challenge!=='string') return null;
  const outer = decodeAccessValue_(data.challenge,1024);
  if (!outer) return null;
  const signed = accessString_(outer).split('.');
  if (signed.length!==2 || !sameAccessValue_(signAccessChallenge_(properties,signed[0]),signed[1])) return null;
  const body = JSON.parse(accessString_(decodeAccessValue_(signed[0],650)));
  if (body.purpose!==purpose || body.expires<=Date.now()) return null;
  return {bytes,challenge:body};
}
function consumeAccessChallenge_(properties,challenge) {
  const recent = JSON.parse(properties.getProperty('AUTH_USED_CHALLENGES') || '[]')
    .filter(item=>item.expires>Date.now());
  if (recent.length>=32 || recent.some(item=>item.nonce===challenge.nonce)) return false;
  properties.setProperty('AUTH_USED_CHALLENGES',JSON.stringify([...recent,challenge]));
  return true;
}
function accessAuthenticatorData_(value) {
  const bytes = decodeAccessValue_(value,2300);
  if (!bytes || bytes.length<37 || !sameAccessValue_(encodeAccessValue_(bytes.slice(0,32)),accessHash_(accessRp_))) return null;
  const flags = bytes[32];
  if (!(flags&1) || !(flags&4) || ((flags&16) && !(flags&8))) return null;
  return {bytes,flags,counter:new DataView(bytes.buffer).getUint32(33)};
}
function checkAccessRegistration_(request,properties,purpose) {
  const client = accessClientData_(request,properties,purpose,'webauthn.create');
  const data = accessAuthenticatorData_(request.authenticatorData);
  const credential = decodeAccessValue_(request.id,1023);
  const key = decodeAccessValue_(request.publicKey,91);
  if (!client || !data || !(data.flags&64) || data.bytes.length<55 || !credential || !key || key.length!==91)
    return null;
  // DER SubjectPublicKeyInfo for id-ecPublicKey and prime256v1, uncompressed point.
  const prefix = '3059301306072a8648ce3d020106082a8648ce3d030107034200';
  const actual = Array.from(key.slice(0,26),byte=>byte.toString(16).padStart(2,'0')).join('');
  const length = (data.bytes[53]<<8)|data.bytes[54];
  if (actual!==prefix || length!==credential.length || data.bytes.length<=55+length ||
      !sameAccessValue_(encodeAccessValue_(data.bytes.slice(55,55+length)),request.id) || key[26]!==4) return null;
  const point = key.slice(26);
  if (!matchesAccessCoseKey_(data.bytes.slice(55+length),point)) return null;
  EmDiaCrypto.p256.Point.fromHex(point).assertValidity();
  if (!consumeAccessChallenge_(properties,client.challenge)) return null;
  return {id:request.id,publicKey:encodeAccessValue_(point),counter:data.counter};
}
function matchesAccessCoseKey_(bytes,point) {
  // An ES256 COSE_Key has kty, alg, crv, x, and y. Match the coordinates
  // in authenticatorData against the browser's decoded public key.
  if (bytes[0]!==0xa5) return false;
  const integers = new Map([[1,2],[3,0x26],[0x20,1]]);
  const coordinates = new Map([[0x21,point.slice(1,33)],[0x22,point.slice(33)]]);
  let offset = 1;
  for (let i=0;i<5;i++) {
    const label = bytes[offset++];
    if (integers.has(label)) {
      if (bytes[offset++]!==integers.get(label)) return false;
      integers.delete(label);
    } else if (coordinates.has(label)) {
      if (bytes[offset++]!==0x58 || bytes[offset++]!==32 ||
          !sameAccessValue_(encodeAccessValue_(coordinates.get(label)),encodeAccessValue_(bytes.slice(offset,offset+32)))) return false;
      offset += 32;
      coordinates.delete(label);
    } else return false;
  }
  return !integers.size && !coordinates.size;
}
function accessBytes_(value) {
  return Uint8Array.from(Utilities.newBlob(value).getBytes());
}
function accessString_(value) {
  return Utilities.newBlob(Array.from(value,byte=>byte>127?byte-256:byte)).getDataAsString('UTF-8');
}
function encodeAccessValue_(value) {
  return Utilities.base64EncodeWebSafe(Array.from(value,byte=>byte>127?byte-256:byte)).replace(/=+$/,'');
}
function decodeAccessValue_(value,max) {
  if (typeof value!=='string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length>Math.ceil(max*4/3)) return null;
  const bytes = Uint8Array.from(Utilities.base64DecodeWebSafe(value.padEnd(Math.ceil(value.length/4)*4,'=')));
  return bytes.length<=max && encodeAccessValue_(bytes)===value ? bytes : null;
}
function accessHash_(value) { return encodeAccessValue_(EmDiaCrypto.sha256(accessBytes_(value))); }
function sameAccessValue_(expected,actual) {
  if (typeof actual!=='string' || expected.length!==actual.length) return false;
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i)^actual.charCodeAt(i);
  return diff===0;
}
function randomAccessValue_() {
  return accessHash_([Utilities.getUuid(),Utilities.getUuid(),Utilities.getUuid()].join(''));
}
