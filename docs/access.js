'use strict';

const personalEndpoint = 'https://script.google.com/macros/s/AKfycbwvmTCYxLvKEDVKb_dc3JNQJh5FmLWgmJxU7hcrBRYMk-JOgT3WdaFqi8RErbYNVs7k/exec';
const accessFlag = 'em-dia-personal-access';
const accessForm = $('#accessForm');
let mode = '';
let accessTimer;
let unlockChallenge;
let enrollChallenge;
let passkeyAvailable = false;
const personalMode = ()=>mode==='personal';
const accessCall = (action,params={})=>api({endpoint:personalEndpoint,token:connection?.token},{...params,action});
const accessMessage = message=>{$('#accessStatus').textContent=message;};
const settingsMessage = message=>{$('#passkeySettingStatus').textContent=message;};

function setAccessScreen(visible) {
  document.documentElement.classList.toggle('access-pending',visible);
  $('#personalAccess').hidden = !visible;
  $('.app').inert = visible;
}
function accessModeScreen(next) {
  const previous = mode;
  mode = next;
  const setup = next==='setup';
  const locked = setup || next==='personal';
  document.documentElement.classList.toggle('personal-mode',next==='personal');
  $('#accessForm').hidden = !locked;
  $('#accessCodeLabel').hidden = !setup;
  accessForm.elements.code.required = setup;
  accessForm.elements.password.autocomplete = setup ? 'new-password' : 'current-password';
  $('#accessTitle').textContent = setup ? 'Crie seu acesso' : 'Entre no Em Dia';
  $('#accessDescription').textContent = setup ? 'Use o código de ativação do projeto e escolha seu login e sua senha.'
    : 'Só você tem acesso às contas deste Em Dia.';
  $('#accessSubmit').textContent = setup ? 'Criar login' : 'Entrar';
  $('#retryAccess').hidden = locked || next==='legacy';
  $('#personalAccessSettings').hidden = next!=='personal';
  $('#accessPasskey').hidden = next!=='personal' || !passkeyAvailable || !window.PublicKeyCredential;
  setAccessScreen(next!=='legacy');
  if (next!=='legacy' && parseInvite(location.href)) history.replaceState(null,'','#inicio');
  if (next==='personal') {
    try {
      localStorage.setItem(accessFlag,'1');
      localStorage.removeItem(backup);
      localStorage.removeItem(storage);
    } catch {}
    if (previous!=='personal') {
      connection=null;
      applySyncedData({rows:[],revision:0});
    }
  }
}

async function initializePersonalAccess() {
  accessMessage('');
  try {
    const response = await accessCall('auth_status');
    if (response.error==='Chave de acesso inválida.' && !localStorage.getItem(accessFlag)) {
      accessModeScreen('legacy');
      startLegacyAccess();
      return;
    }
    if (!response.ok || !['personal','setup','legacy'].includes(response.mode)) throw Error('Servidor indisponível.');
    if (response.mode==='legacy') localStorage.removeItem(accessFlag);
    if (response.mode==='setup' && localStorage.getItem(accessFlag)) throw Error('O acesso individual está temporariamente indisponível.');
    passkeyAvailable = response.passkey;
    accessModeScreen(response.mode);
    if (response.mode==='legacy') startLegacyAccess();
    if (response.mode==='personal') void prefetchAccessChallenge(false);
  } catch {
    accessModeScreen('unavailable');
    $('#accessDescription').textContent='Não deu para conectar ao Em Dia. Confira a internet e tente novamente.';
  }
}
function lockPersonalAccess(expired=false) {
  clearTimeout(accessTimer);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  connection=null;
  enrollChallenge=null;
  unlockChallenge=null;
  accessForm.reset();
  applySyncedData({rows:[],revision:0});
  $('#view').replaceChildren();
  message('');
  accessModeScreen('personal');
  accessMessage(expired?'Sessão encerrada. Entre novamente.':'');
  void prefetchAccessChallenge(false);
}
async function acceptAccessSession(result) {
  if (!result.ok) throw Error(result.error || 'Não foi possível entrar.');
  passkeyAvailable=result.passkey;
  accessModeScreen('personal');
  connection = {endpoint:personalEndpoint,token:result.token,expires:result.expires};
  try {
    const remote=await accessCall('read');
    if (!remote.ok || !connection?.token) throw Error(remote.error || 'Não foi possível carregar as contas.');
    syncState='Sincronizado';
    const recent=[...new Set(remote.data.rows.filter(row=>!metadataIds.has(row.id)).map(row=>row.date.slice(0,7)))].sort();
    if (recent.length && !recent.includes(month)) month=recent.find(item=>item>=month) ?? recent.at(-1);
    await setData(remote.data);
    accessForm.reset();
    accessMessage('');
    setAccessScreen(false);
    clearTimeout(accessTimer);
    accessTimer=setTimeout(()=>lockPersonalAccess(true),Math.max(0,result.expires-Date.now()));
    $('#registerAccessPasskey').hidden=!result.password || !window.PublicKeyCredential;
    settingsMessage(result.passkey?'Chave de acesso cadastrada.':'Cadastre o Face ID neste iPhone depois de entrar com a senha.');
    if (result.password && window.PublicKeyCredential) void prefetchAccessChallenge(true);
  } catch(error) {
    lockPersonalAccess();
    throw error;
  }
}

const encodePasskey = buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decodePasskey = value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),character=>character.charCodeAt(0));

async function prefetchAccessChallenge(enroll) {
  if (!window.PublicKeyCredential || (!enroll && !passkeyAvailable)) return null;
  try {
    const capturedToken=connection?.token;
    const response=await accessCall(enroll?'auth_register_begin':'auth_passkey_begin');
    if (!response.ok || (enroll && capturedToken!==connection?.token)) return null;
    const result={...response,expires:Date.now()+100000};
    if (enroll) enrollChallenge=result;
    else unlockChallenge=result;
    return result;
  } catch { return null; }
}
async function accessWithPasskey(enroll) {
  const button = $(enroll?'#registerAccessPasskey':'#accessPasskey');
  const feedback=enroll?settingsMessage:accessMessage;
  const request=enroll?enrollChallenge:unlockChallenge;
  if (!request || request.expires<=Date.now()) {
    feedback('Preparando o Face ID…');
    const ready=await prefetchAccessChallenge(enroll);
    feedback(ready?'Toque novamente para confirmar com Face ID.':'Não consegui preparar o Face ID. Confira a conexão.');
    return;
  }
  button.disabled=true;
  feedback('');
  let next;
  try {
    const challenge=new TextEncoder().encode(request.challenge);
    const credential=enroll
      ? await navigator.credentials.create({publicKey:{rp:{name:'Em Dia',id:request.rpId},
          user:{id:decodePasskey(request.userId),name:request.username,displayName:request.username},challenge,
          pubKeyCredParams:[{type:'public-key',alg:-7}],attestation:'none',timeout:60000,
          authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
          excludeCredentials:request.exclude?[{id:decodePasskey(request.exclude),type:'public-key'}]:[]}})
      : await navigator.credentials.get({publicKey:{rpId:request.rpId,challenge,timeout:60000,
          allowCredentials:[{id:decodePasskey(request.id),type:'public-key'}],userVerification:'required'}});
    const response=credential.response;
    const payload={id:encodePasskey(credential.rawId),clientDataJSON:encodePasskey(response.clientDataJSON)};
    if (enroll) {
      next=await accessCall('auth_register_finish',{...payload,
        authenticatorData:encodePasskey(response.getAuthenticatorData()),publicKey:encodePasskey(response.getPublicKey())});
    } else {
      next=await accessCall('auth_passkey_finish',{...payload,authenticatorData:encodePasskey(response.authenticatorData),
        signature:encodePasskey(response.signature),userHandle:response.userHandle?encodePasskey(response.userHandle):null});
    }
    if (!next.ok) throw Error(next.error);
    if (enroll) {
      passkeyAvailable=true;
      feedback('Face ID cadastrado. Você pode usar esta chave para entrar.');
    } else await acceptAccessSession(next);
  } catch(error) {
    feedback(error.name==='NotAllowedError'?'Confirmação cancelada ou indisponível. Você também pode usar a senha.':
      error.name==='InvalidStateError'?'Já existe uma chave para esta conta neste aparelho.':
      error.message || 'Não consegui confirmar o Face ID.');
  } finally {
    button.disabled=false;
    if (enroll || !connection?.token) void prefetchAccessChallenge(enroll);
  }
}

accessForm.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=$('#accessSubmit');
  if (button.disabled) return;
  const form=new FormData(accessForm);
  const setup=mode==='setup';
  button.disabled=true;
  accessMessage(setup?'Criando seu acesso…':'Entrando…');
  try {
    const params={username:form.get('username'),password:form.get('password')};
    if (setup) params.code=form.get('code').trim();
    await acceptAccessSession(await accessCall(setup?'auth_setup':'auth_login',params));
  } catch(error) {
    accessMessage(error.message || 'Não foi possível confirmar o acesso.');
  } finally {
    accessForm.elements.password.value='';
    button.disabled=false;
  }
});
$('#accessPasskey').onclick=()=>void accessWithPasskey(false);
$('#registerAccessPasskey').onclick=()=>void accessWithPasskey(true);
$('#retryAccess').onclick=()=>void initializePersonalAccess();
$('#lockPersonalAccess').onclick=()=>{
  if (busy) {settingsMessage('Aguarde a sincronização para sair.');return;}
  void accessCall('auth_logout').catch(()=>{});
  lockPersonalAccess();
};
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden && connection?.token && connection.expires<=Date.now()) lockPersonalAccess(true);
});
window.addEventListener('pagehide',()=>{
  if (personalMode() && connection?.token) lockPersonalAccess();
});
void initializePersonalAccess();
