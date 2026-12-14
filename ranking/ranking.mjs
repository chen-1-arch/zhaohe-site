const $ = id => document.getElementById(id);
const english = {
  nutrition:'Nutrition',strength:'Strength training',trends:'Body trends',overview:'Overview',
  accountLink:'Account',duelLink:'Duels',today:'Today ends in',subtitle:'Shineee · Compete and judge',enter:'Enter ranking',features:'Features',ranking:'Ranking',connecting:'Checking connection…',
  loginTab:'Sign in',signupTab:'Register',newPassword:'Set a password (6+ characters)',code:'Email code',
  send:'Send code',signup:'Register and sign in',retry:'Request another review',
  retryAI:'I agree to send my pending photos via Shineee’s Tencent Cloud service to Volcengine (Doubao) in mainland China for AI ranking review.',
  reconnect:'Retry',title:'Global Ranking',
  myRank:'My rank',offline:'Could not reach Shineee. Check your connection and retry.',
  account:'Shineee account',email:'Email',password:'Password',signIn:'Sign in',signOut:'Sign out',
  adult:'Age confirmation',adultCopy:'I confirm I am 18 or older.',confirm:'Confirm',join:'Entry and photo review',
  terms:'I am 18 or older, own the photos, and agree to publish approved photos and my ranking tier and enter global matching.',
  accept:'Accept participation terms',market:'Photo review',global:'Skip AI review',china:'Choose mainland China AI review',
  globalNote:'Global AI photo review is unavailable. You can still view standings and vote, or explicitly choose mainland China review to enter.',
  ai:'I agree to send these selected photos via Shineee’s Tencent Cloud service to Volcengine (Doubao) in mainland China for AI ranking review.',
  nickname:'Nickname',division:'Division',male:'Men',female:'Women',age:'Age',height:'Height (cm)',weight:'Weight (kg)',
  photos:'Your own JPEG photos (1–2, up to 5 MB each)',submit:'Submit for review',duel:'Judge a duel',leaderboard:'Leaderboard',support:'Support'
};
const chinese = Object.fromEntries([...document.querySelectorAll('[data-t]')].map(node => [node.dataset.t,node.textContent]));
let lang = 'zh-Hans';
let checking = false, registering = false, challenge, cooldown = 0;
const device = globalThis.crypto?.randomUUID?.();
const emailOf = form => form.elements.email.value.trim().toLowerCase();
let token, adult, participant, rank, match, controller;
let rows = [], busy = false, active = false, retryAt = 0, expires = 0, synced, matchURLs = [], notice;
const reviewed = new Set();
let duelUnavailable = false;
const say = (zh,en) => lang === 'en' ? en : zh;
const tr = key => (lang === 'en' ? english : chinese)[key];
const show = (id, yes) => { $(id).hidden = !yes; };
const msg = (zh,en) => { notice = [zh,en]; updateNotice(); };
const motion = matchMedia('(prefers-reduced-motion: reduce)');
function updateNotice() {
  const label = checking ? tr('connecting') : notice ? say(...notice) : active ?
    say('与昭禾 App 共用账号和排行榜。','Your account and standings are shared with the Shineee app.') :
    say('无法连接昭禾服务，请检查网络后重试。',english.offline);
  const el = $('notice');
  if (el.textContent !== label) {
    el.textContent = label;
    if (!motion.matches) el.animate([{opacity:.45,translate:'0 3px'},{opacity:1,translate:'0 0'}],{duration:180});
  }
  show('reconnect', !checking && !active);
  el.parentElement.dataset.state = checking ? 'checking' : active ? 'connected' : 'offline';
}
const consent = () => ({participationConsentVersion:1, participationConsentLanguage:lang});
// Only attach this to an explicit upload, entry or retry. Reads always stay global.
const reviewHeaders = {'X-Shineee-AI-Market':'cn','X-Shineee-AI-Consent-Version':'4'};
const query = (path, value) => path + '?' + new URLSearchParams(value);

const gateway = 'https://calorie-tracker-prod-d9acbac40c3.api.tcloudbasegateway.com';
const ranking = gateway + '/v1/cloudrun/calorie-tracker-ai/';
const bucket = '6361-calorie-tracker-prod-d9acbac40c3-1431402082';
const contract = 'public-rank-v5';
const adultPath = 'aesthetic/me/adult-attestation';
const mainland = new Set(['upload','aesthetic/participants','aesthetic/me/photos/review-again']);
const routes = new Map([
  ['GET '+adultPath,[]], ['POST '+adultPath,[]],
  ['GET aesthetic/me/participation',[]], ['POST aesthetic/me/participation-consent',[]],
  ['POST aesthetic/me/photos/discard-unclaimed',[]],
  ['GET aesthetic/leaderboard',['limit','gender']], ['GET aesthetic/me/rank',['gender']],
  ['GET aesthetic/feed/next',['timezoneOffsetMinutes']], ['GET aesthetic/photos/approved',['objectId']],
  ['POST aesthetic/matches/impression',[]], ['POST aesthetic/votes',[]],
  ...[...mainland].map(path => ['POST '+path,[]])
]);

class ServiceError extends Error {
  constructor(status, detail) {
    super(detail || 'HTTP '+status);
    this.status = status;
    this.detail = detail;
  }
}

function request(url, options) {
  return fetch(url, {
    credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
    signal:controller?.signal, ...options
  });
}

// CloudBase returns this specific challenge to a signed-out browser. No account,
// anonymous session, email or photo is needed to check connectivity.
async function checkConnection() {
  if (checking || token) return;
  checking = true;
  notice = null;
  render();
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 10000);
  try {
    const response = await request(gateway+'/auth/v1/user/me',{signal:timeout.signal});
    const result = await response.json();
    active = response.status === 401 && result.code === 'UNAUTHENTICATED';
  } catch {
    active = false;
  } finally {
    clearTimeout(timer);
    checking = false;
    render();
  }
}

function jsonBody(data, limit) {
  const body = JSON.stringify(data);
  if (new TextEncoder().encode(body).length > limit) throw new ServiceError(413);
  return body;
}

// Match CloudBaseService.defaultUsername, including Swift's UInt64 overflow.
function username(email) {
  const prefix = email.split('@')[0].replace(/[^a-z0-9_-]/gu,'_').replace(/^[_-]+|[_-]+$/g,'') || 'user';
  let hash = 5381n;
  for (const char of email) hash = BigInt.asUintN(64,hash * 33n + BigInt(char.codePointAt(0)));
  return ('u_'+prefix+'_'+hash.toString(16).slice(0,6)).slice(0,24);
}

async function authenticate(path, data) {
  const read = (key, min=1) => {
    if (typeof data?.[key] !== 'string' || data[key].length < min) throw new ServiceError(400);
    return data[key];
  };
  const email = read(path === 'auth/v1/signin' ? 'username' : 'email').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ServiceError(400);
  async function post(endpoint, fields) {
    const response = await request(gateway+'/auth/v1/'+endpoint, {
      method:'POST', body:jsonBody(fields,8192),
      headers:{Accept:'application/json','Content-Type':'application/json','X-Device-Id':device}
    });
    if (!response.ok) throw new ServiceError(response.status,endpoint+' failed');
    return response.json();
  }
  switch (path) {
    case 'auth/v1/verification': {
      const result = await post('verification',{email,target:'ANY'});
      if (result.is_user === true) throw new ServiceError(409);
      if (!result.verification_id) throw new ServiceError(502);
      return {verification_id:result.verification_id};
    }
    case 'auth/v1/signup': {
      const password = read('password',6);
      const proof = await post('verification/verify',{
        verification_id:read('verification_id'), verification_code:read('verification_code',6)
      });
      if (!proof.verification_token) throw new ServiceError(502);
      // Ignore the signup session. The UI signs in normally after registration.
      await post('signup',{email,password,username:username(email),verification_token:proof.verification_token});
      return;
    }
    case 'auth/v1/signin': {
      const session = await post('signin',{username:email,password:read('password')});
      if (typeof session.access_token !== 'string' || !/^[A-Za-z0-9._~+\/-]+=*$/.test(session.access_token)) {
        throw new ServiceError(502);
      }
      return {access_token:session.access_token};
    }
    default: throw new ServiceError(404);
  }
}

async function upload(photo, authorization) {
  if (!(photo instanceof Blob) || photo.type !== 'image/jpeg' || photo.size < 4 || photo.size > 5_000_000) {
    throw new ServiceError(400,'jpeg');
  }
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) {
    throw new ServiceError(400,'jpeg');
  }
  const image = new Image();
  image.src = URL.createObjectURL(photo);
  try { await image.decode(); }
  catch { throw new ServiceError(400,'jpeg'); }
  finally { URL.revokeObjectURL(image.src); }
  const identity = await request(gateway+'/auth/v1/user/me',{headers:{Authorization:authorization}});
  if (!identity.ok) throw new ServiceError(identity.status);
  const {sub} = await identity.json();
  if (typeof sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sub)) throw new ServiceError(403);
  const objectId = 'aesthetic-ranking/'+sub+'/'+crypto.randomUUID()+'.jpg';
  const response = await request(gateway+'/v1/storages/get-objects-upload-info',{
    method:'POST', headers:{Authorization:authorization,'Content-Type':'application/json'},
    body:JSON.stringify([{objectId}])
  });
  if (!response.ok) throw new ServiceError(response.status);
  const [info] = await response.json();
  if (!info || info.code || !info.authorization || !info.token || !info.cloudObjectMeta) throw new ServiceError(502);
  const url = new URL(info.uploadUrl);
  if (url.origin !== 'https://'+bucket+'.cos.ap-shanghai.myqcloud.com' ||
      url.username || url.password || url.pathname !== '/'+objectId) throw new ServiceError(502);
  // Never forward the user's access token to COS.
  const saved = await request(url,{method:'PUT',body:photo,headers:{
    Authorization:info.authorization,'X-Cos-Security-Token':info.token,'X-Cos-Meta-Fileid':info.cloudObjectMeta,
    'Content-Type':'image/jpeg','x-cos-forbid-overwrite':'true'
  }});
  if (!saved.ok) throw new ServiceError(502);
  const cloudId = 'cloud://calorie-tracker-prod-d9acbac40c3.'+bucket+'/'+objectId;
  return {objectId:info.cloudObjectId === cloudId ? cloudId : objectId};
}

async function api(route, {method='GET',data,headers={},binary=false}={}) {
  if (!active) throw new ServiceError(502);
  if (method === 'POST' && route.startsWith('auth/v1/')) return authenticate(route,data);
  const [path,search='',extra] = route.split('?');
  const allowed = routes.get(method+' '+path);
  if (!allowed) throw new ServiceError(404);
  const params = new URLSearchParams(search);
  if (route.includes('#') || extra !== undefined || search.length > 1499 ||
      [...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) {
    throw new ServiceError(400);
  }
  if (params.has('gender') && !['male','female'].includes(params.get('gender'))) throw new ServiceError(400);
  if (path === 'aesthetic/photos/approved' &&
      !/^match-photo-v1:[A-Za-z0-9_-]+:(left|right):[01]$/.test(params.get('objectId') ?? '')) {
    throw new ServiceError(400);
  }
  if (!token) throw new ServiceError(401);
  const review = mainland.has(path);
  if (review && Object.entries(reviewHeaders).some(([key,value]) => headers[key] !== value)) {
    throw new ServiceError(403);
  }
  if (review || path === 'aesthetic/me/participation-consent' || path === 'aesthetic/votes') {
    const state = await api(adultPath);
    if (state.required !== false || state.currentVersion !== 1) {
      adult = state;
      clearDuel();
      throw new ServiceError(428);
    }
  }
  const authorization = 'Bearer '+token;
  if (path === 'upload') return upload(data,authorization);
  params.set('rankingContract',contract);
  const auth = {
    Authorization:authorization,'X-CalorieTracker-Access-Token':token,'X-Shineee-Ranking-Contract':contract,
    'X-Shineee-AI-Market':'global',...(review ? reviewHeaders : {})
  };
  const options = {method,headers:auth};
  if (method === 'POST') {
    auth['Content-Type'] = 'application/json';
    options.body = jsonBody(data,32768);
  }
  const response = await request(ranking+path+'?'+params,options);
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok) {
    const detail = type === 'application/json' ? (await response.json().catch(() => null))?.detail : null;
    if (path === 'aesthetic/me/participation' && response.status === 404 && detail === '尚未参加排位') {
      throw new ServiceError(404,'participation-missing');
    }
    if (response.status === 503 && detail?.code === 'AI_REGION_UNAVAILABLE') throw new ServiceError(503,detail.code);
    throw new ServiceError(response.status);
  }
  if (binary && path === 'aesthetic/photos/approved' && ['image/jpeg','image/png','image/webp'].includes(type)) return response.blob();
  if (binary || type !== 'application/json') throw new ServiceError(502);
  return response.json();
}

async function nullable(promise) {
  try { return await promise; } catch (error) { if (error.status === 404) return null; throw error; }
}
const duelView = $('duel');
function photosReady() {
  return !!match && reviewed.size === match.left.photoURLs.length + match.right.photoURLs.length;
}
function clearDuel() {
  resetSwipe();
  match = null;
  reviewed.clear();
  $('duel').replaceChildren();
  for (const url of matchURLs) URL.revokeObjectURL(url);
  matchURLs = [];
}
function signOut() {
  token = adult = participant = rank = synced = undefined;
  rows = [];
  retryAt = 0;
  duelUnavailable = false;
  $('login').reset();
  resetRegistration();
  $('retry').reset();
  $('submit').reset();
  delete $('submit').dataset.participant;
  $('attest').reset();
  $('renew').reset();
  $('market').value = 'global';
  notice = null;
  clearDuel();
}
// Keep stable rank slots across polls. Only the changed rows need a paint.
function renderBoard() {
  const board = $('board');
  rows.forEach((row, index) => {
    let li = board.children[index];
    if (!li) {
      li = document.createElement('li');
      for (let i=0;i<3;i++) li.append(document.createElement('span'));
      board.append(li);
    }
    let changed = false;
    ['#'+row.rank,row.nickname ?? '',row.rankRating ?? ''].forEach((value,i) => {
      if (li.children[i].textContent === String(value)) return;
      li.children[i].textContent = value;
      changed = true;
    });
    if (changed && !motion.matches) li.animate(
      [{opacity:.4,translate:'0 5px'},{opacity:1,translate:'0 0'}],
      {duration:220,delay:Math.min(index,6)*18,fill:'backwards',easing:'ease-out'}
    );
  });
  while (board.children.length > rows.length) board.lastChild.remove();
}

// Animate between measured heights, including the shorter sign-in form on return.
const resizing = new Map();
function render() {
  const cards = motion.matches ? [] : [$('account'),$('entry'),$('standings')];
  const previous = cards.map(card => card.offsetHeight);
  const verified = !!token && adult?.required === false && adult.currentVersion === 1;
  if (!verified) {
    $('market').value = 'global';
    $('submit').elements.ai.checked = false;
    $('retry').elements.ai.checked = false;
  }
  const needsTerms = participant?.participationConsentRequired === true;
  const state = participant?.participationStatus;
  const eligible = verified && participant !== undefined && !needsTerms && (!participant || ['rejected_photo','rejected','needs_photo','not_participating'].includes(state));
  show('account-forms', !token); show('logout', !!token); show('own', !!token);
  show('login', !registering); show('register', registering);
  $('signin-tab').setAttribute('aria-pressed',String(!registering));
  $('signup-tab').setAttribute('aria-pressed',String(registering));
  show('adult', !!token && adult?.required === true && adult.currentVersion === 1);
  show('renew', verified && needsTerms);
  const pending = verified && !needsTerms && state === 'pending_photo';
  show('enrollment', eligible || pending);
  show('retry', pending && $('market').value === 'cn');
  show('global-note', $('market').value === 'global');
  show('submit', eligible && $('market').value === 'cn');
  for (const el of document.querySelectorAll('#account-forms input,.tabs button')) el.disabled = busy;
  $('login').querySelector('.primary').disabled = !active || busy;
  $('register').querySelector('.primary').disabled = !active || busy || !challenge;
  renderSend();
  $('logout').disabled = busy;
  for (const el of document.querySelectorAll('#attest button,#renew button,#submit button,#retry button,#market')) el.disabled = busy;
  const canVote = !busy && photosReady();
  for (const el of duelView.querySelectorAll('.vote-action')) el.disabled = !canVote;
  for (const el of duelView.querySelectorAll('.next-photo')) el.disabled = busy;
  updateNotice();
  const pendingRead = !synced && busy;
  const loading = pendingRead ? say('正在同步…','Syncing…') : say('尚未同步','Not synced yet');
  $('rank').textContent = !token ? '' : !synced ? loading : rank?.rank != null ? '#'+rank.rank+' / '+rank.total :
    rank?.participant?.isPlacement ? say('定级 ', 'Placement ') + rank.participant.placementProgress+'/'+rank.participant.placementGoal :
    say('暂无已公布名次','No published rank yet');
  $('sync').textContent = synced ? say('上次同步 ', 'Synced ') + new Date(synced).toLocaleTimeString(lang) : '';
  const states = {active:say('照片审核通过','Photos approved'),pending_photo:say('照片审核中','Photo review pending'),
    rejected_photo:say('照片未通过审核','Photos did not pass review'),needs_photo:say('需要提交照片','Photos required')};
  if (participant && $('submit').dataset.participant !== participant.id) {
    $('submit').dataset.participant = participant.id;
    for (const key of ['nickname','gender','age','heightCM','weightKG']) {
      if (participant[key] != null) $('submit').elements[key].value = participant[key];
    }
  }
  $('participation').textContent = !token ? say('登录并确认年满 18 岁后，可提交本人照片参赛。','Sign in and confirm you are 18 or older to enter with your own photos.') : participant === undefined ? loading :
    (states[state] ?? state ?? say('尚未参赛','No entry yet'));

  $('board-state').textContent = !token ? say('登录后查看最新全球排名。','Sign in to see the latest worldwide standings.') : !synced ? loading : rows.length ? '' : say('暂无已公布名次','No published standings yet');
  $('duel-state').textContent = !token ? say('登录后可为匿名对局投票，无需上传照片。','Sign in to judge anonymous duels without submitting photos.') : !adult ? loading : !verified ? say('请先确认年龄。','Confirm your age first.') :
    duelUnavailable ? say('暂时无法载入对局，稍后自动重试。','Duels unavailable. Retrying shortly.') :
    match && !photosReady() ? say('轻点切换照片，查看双方全部照片后再投票。','Tap to see all photos on both sides before voting.') :
    match ? '' : say('暂时没有可评审的对局。','No duel is available right now.');
  renderBoard();
  cards.forEach((card,i) => {
    resizing.get(card)?.cancel();
    resizing.delete(card);
    const target = card.offsetHeight;
    if (previous[i] === target) return;
    const animation = card.animate(
      [{height:previous[i]+'px',overflow:'clip'},{height:target+'px',overflow:'clip'}],
      {duration:240,easing:'cubic-bezier(.2,.75,.2,1)'}
    );
    resizing.set(card,animation);
    animation.onfinish = () => { if (resizing.get(card) === animation) resizing.delete(card); };
  });
}
async function duel() {
  if (adult?.required !== false || adult.currentVersion !== 1 || Date.now() < retryAt || (match && Date.now() < expires)) return;
  clearDuel();
  duelUnavailable = false;
  const feed = await api(query('aesthetic/feed/next',{timezoneOffsetMinutes:-new Date().getTimezoneOffset()}));
  if (feed.state === 'empty') { retryAt = Date.now() + (feed.retryAfterSeconds || 60)*1000; return; }
  const next = feed.match;
  if (!next || next.rankingContract !== contract) throw new Error('Unexpected duel contract');
  const sides = [next.left,next.right];
  if (sides.some(side => !side.photoURLs?.length || side.photoURLs.length > 2 ||
      side.photoURLs.some(ref => !ref.startsWith('match-photo-v1:')))) throw new Error('Unexpected photo contract');
  if (!Number.isFinite(next.expiresAt) || !Number.isFinite(feed.serverNow)) throw new Error('Invalid duel expiry');
  const pair = document.createElement('div');
  pair.className = 'duel-pair';
  try {
    const refs = sides.flatMap(side => side.photoURLs);
    const photos = await Promise.all(refs.map(objectId =>
      api(query('aesthetic/photos/approved',{objectId}),{binary:true})
    ));
    for (const [index,side] of sides.entries()) {
      const panel = $('duel-panel').content.firstElementChild.cloneNode(true);
      panel.querySelector('.vote-action').dataset.vote = index;
      panel.querySelector('.next-photo').hidden = side.photoURLs.length < 2;
      for (const i of side.photoURLs.keys()) {
        const photo = photos.shift();
        const img = new Image();
        img.draggable = false;
        img.hidden = i !== 0;
        img.src = URL.createObjectURL(photo);
        matchURLs.push(img.src);
        await img.decode();
        panel.append(img);
      }
      pair.append(panel);
    }
    await api('aesthetic/matches/impression',{method:'POST',data:{matchId:next.matchId}});
    match = next;
    expires = Date.now() + Math.max(0,next.expiresAt - feed.serverNow)*1000;
    const details = document.createElement('div');
    details.className = 'duel-details';
    const note = document.createElement('p');
    note.className = 'duel-note';
    const card = document.createElement('div');
    card.className = 'duel-card';
    card.append(pair,details,note);
    duelView.replaceChildren(card);
    for (const side of sides) reviewed.add(side.photoURLs[0]);
    localizeDuel();
  } catch (error) { clearDuel(); throw error; }
}
// Let both reads finish so a session expiry takes precedence over other errors.
async function readPair(first, second) {
  const results = await Promise.allSettled([first,second]);
  const expired = results.find(result => result.status === 'rejected' && result.reason.status === 401);
  if (expired) throw expired.reason;
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(result => result.value);
}
async function refresh() {
  if (!token) return;
  const [attestation,entry] = await readPair(
    api(adultPath),
    api('aesthetic/me/participation').then(value => value.participant).catch(error => {
      if (error.detail !== 'participation-missing') throw error;
      return null;
    })
  );
  const gender = entry?.gender;
  const scope = gender == null ? {limit:30} : {limit:30,gender};
  const [board,position] = await readPair(
    api(query('aesthetic/leaderboard',scope)),
    gender == null ? null : nullable(api(query('aesthetic/me/rank',{gender})))
  );
  const standings = board.items.filter(item => item.rank != null);
  adult = attestation;
  participant = entry;
  rows = standings;
  rank = position;
  if (adult?.required !== false || adult.currentVersion !== 1) clearDuel();
  synced = Date.now();
  render();
  // A temporarily unavailable match pool should not turn a successful login
  // or entry into an error, or block updated leaderboard data.
  try { await duel(); }
  catch (error) {
    if (error.status === 401 || error.name === 'AbortError') throw error;
    duelUnavailable = true;
    retryAt = Date.now() + 60000;
  }
}
// Background reads must not disable controls or race an explicit account action.
let polling;
async function run(action) {
  if (busy || !active) return;
  const background = action === refresh;
  busy = !background;
  if (polling) {
    controller.abort();
    await polling;
  }
  controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), background ? 20000 : 90000);
  if (!background) render();
  try {
    await action();
    if (background) notice = null;
  }
  catch (error) {
    if (background && busy) return;
    if (error.status === 401 && token) {
      signOut();
      msg('登录已过期，请重新登录。','Your session expired. Sign in again.');
    } else if (error.detail === 'AI_REGION_UNAVAILABLE') {
      msg('所选审核服务当前不可用。仍可看榜和投票。','Review unavailable. You can still view standings and vote.');
    } else if (error.status === 429) {
      msg('请求过于频繁，请稍后再试。','Too many requests. Please wait and try again.');
    } else if (error.detail === 'jpeg') {
      msg('请选择有效的 JPEG 照片。','Choose a valid JPEG photo.');
    } else if (error.status >= 500 || error.name === 'AbortError' || error instanceof TypeError) {
      msg('暂时无法连接服务，请检查网络后重试。','Service unreachable. Check your connection and try again.');
      if (!token) active = false;
    } else if (error.status === 428) {
      msg('排位条款或年龄要求已更新。请重新加载页面。','Ranking terms or age requirements changed. Reload the page.');
    } else {
      const code = error.status ? ' ('+error.status+')' : '';
      msg('操作未完成，请重试。'+code,'The request did not complete. Please try again.'+code);
    }
  } finally {
    clearTimeout(timeout);
    controller = undefined;
    if (background) polling = undefined;
    else busy = false;
    render();
  }
}
function onSubmit(id, action) {
  $(id).addEventListener('submit', event => {
    event.preventDefault();
    if (!busy && active) void run(() => action(event.currentTarget ?? $(id)));
  });
}
function resetRegistration() {
  challenge = null;
  registering = false;
  $('register').reset();
}
function renderSend() {
  const seconds = Math.max(0, Math.ceil((cooldown - Date.now()) / 1000));
  $('send').textContent = seconds ? seconds + ' s' : tr('send');
  $('send').disabled = !active || busy || seconds > 0;
}
function countdown() {
  renderSend();
  if (cooldown > Date.now()) setTimeout(countdown, 1000);
}
for (const id of ['signin-tab','signup-tab']) {
  $(id).addEventListener('click', () => {
    if (registering === (id === 'signup-tab')) return;
    const email = registering ? emailOf($('register')) : $('login').elements.username.value;
    resetRegistration();
    $('login').reset();
    registering = id === 'signup-tab';
    if (registering) $('register').elements.email.value = email;
    else $('login').elements.username.value = email;
    notice = null;
    render();
  });
}
$('register').elements.email.addEventListener('input', () => {
  challenge = null;
  $('register').elements.code.value = '';
  $('register').querySelector('.primary').disabled = true;
});
$('send').addEventListener('click', () => {
  const form = $('register');
  if (!form.elements.email.reportValidity() || !form.elements.password.reportValidity()) return;
  const email = emailOf(form);
  void run(async () => {
    challenge = null;
    form.elements.code.value = '';
    try {
      const result = await api('auth/v1/verification',{method:'POST',data:{email}});
      challenge = {email,id:result.verification_id};
      cooldown = Date.now() + 60000;
      countdown();
      msg('验证码已发送，请查收邮件。','Code sent. Check your inbox.');
    } catch (error) {
      if (error.status !== 409) throw error;
      msg('此邮箱已注册，请直接登录。','This email is registered. Please sign in.');
    }
  });
});
async function signIn(username,password,created=false) {
  let session;
  try {
    session = await api('auth/v1/signin',{method:'POST',data:{username,password}});
  } catch (error) {
    if (created) {
      msg('注册成功，请使用新账号登录。','Registered. Sign in with your new account.');
      return;
    }
    if (![400,401,403].includes(error.status)) throw error;
    msg('登录失败，请检查邮箱和密码。','Sign-in failed. Check your email and password.');
    return;
  }
  token = session.access_token;
  render();
  await refresh();
  msg(created ? '注册成功，已登录。' : '已登录昭禾账号。',created ? 'Registered and signed in.' : 'Signed in to Shineee.');
}
onSubmit('login', async form => {
  const password = form.elements.password.value;
  form.elements.password.value = '';
  await signIn(form.elements.username.value.trim(),password);
});
onSubmit('register', async form => {
  const email = emailOf(form);
  if (!challenge || challenge.email !== email) return;
  const password = form.elements.password.value;
  const code = form.elements.code.value.trim();
  try {
    await api('auth/v1/signup',{method:'POST',data:{email,password,
      verification_id:challenge.id,verification_code:code}});
  } catch (error) {
    if (error.detail === 'verification/verify failed' && [400,401,403].includes(error.status)) {
      msg('验证码有误或已过期，请重试。','Invalid or expired verification code. Try again.');
      return;
    }
    if (error.detail !== 'signup failed' || error.status >= 500) throw error;
    challenge = null;
    msg('注册未完成，请重新获取验证码或尝试登录。','Registration failed. Request a new code or try signing in.');
    return;
  } finally { form.elements.code.value = ''; }
  resetRegistration();
  $('login').elements.username.value = email;
  await signIn(email,password,true);
});
onSubmit('attest', async form => {
  if (adult?.currentVersion !== 1) return;
  adult = await api('aesthetic/me/adult-attestation',{method:'POST',data:{
    adultConfirmed:true,adultAttestationVersion:1,adultAttestationLanguage:lang}});
  form.reset();
  await refresh();
  msg('已保存年龄确认。','Age confirmation saved.');
});
onSubmit('renew', async form => {
  if (adult?.required !== false) return;
  await api('aesthetic/me/participation-consent',{method:'POST',data:consent()});
  form.reset();
  await refresh();
  msg('已保存参赛同意。','Participation consent saved.');
});
onSubmit('retry', async form => {
  if (form.hidden || adult?.required !== false || $('market').value !== 'cn' || !form.elements.ai.checked) return;
  form.reset();
  $('market').value = 'global';
  await api('aesthetic/me/photos/review-again',{method:'POST',headers:reviewHeaders,data:{}});
  await refresh();
  msg('已重新请求审核。','Another review was requested.');
});
onSubmit('submit', async form => {
  if ($('submit').hidden || adult?.required !== false || $('market').value !== 'cn') return;
  const fields = new FormData(form);
  const photos = fields.getAll('photos');
  if (photos.length < 1 || photos.length > 2 || photos.some(p => p.type !== 'image/jpeg' || !p.size || p.size > 5000000)) {
    msg('请选择 1–2 张符合大小限制的 JPEG 照片。','Choose 1–2 JPEG photos within the size limit.'); return;
  }
  const paths = [];
  const headers = reviewHeaders;
  const profile = {nickname:fields.get('nickname').trim(),gender:fields.get('gender'),age:Number(fields.get('age')),
    heightCM:Number(fields.get('heightCM')),weightKG:Number(fields.get('weightKG'))};
  if (!profile.nickname || !fields.get('ai') || !fields.get('terms')) return;
  form.elements.ai.checked = false;
  msg('正在上传并提交审核…','Uploading and submitting for review…');
  try {
    for (const photo of photos) {
      const {objectId} = await api('upload',{method:'POST',data:photo,headers});
      paths.push(objectId);
    }
    const result = await api('aesthetic/participants',{method:'POST',headers,data:{...profile,...consent(),
      photoURLs:paths,posePhotos:paths.map(objectURL => ({objectURL,poseType:'free_display'})),
      photoPortfolioContract:'one-or-two-v1',
      showsBodyPhotosOnProfile:participant?.showsBodyPhotosOnProfile ?? false,
      showsDietOnProfile:participant?.showsDietOnProfile ?? false,
      showsMeasurementsOnProfile:participant?.showsMeasurementsOnProfile ?? false,
      showsStrengthsOnProfile:participant?.showsStrengthsOnProfile ?? false,
      publicBodyPhotoCount:participant?.publicBodyPhotoCount ?? 0,
      measurements:participant?.measurements ?? [],strengths:participant?.strengths ?? []}});
    participant = result.participant;
  } finally {
    if (paths.length) await api('aesthetic/me/photos/discard-unclaimed',{method:'POST',data:{objectPaths:paths}}).catch(() => {});
  }
  form.reset();
  $('market').value = 'global';
  msg('已提交，请查看审核状态。','Submitted. See your photo review status.');
  await refresh();
});
$('logout').addEventListener('click', () => run(signOut));
$('market').addEventListener('change', () => { $('submit').reset(); $('retry').reset();
  delete $('submit').dataset.participant;
  render(); });

function vote(index) {
  if (busy || !photosReady()) return;
  const selectedMatch = match;
  void run(async () => {
    if (match !== selectedMatch) return;
    if (Date.now() >= expires) { clearDuel(); await refresh(); return; }
    const winner = index === '0' ? match.left : match.right;
    const loser = index === '0' ? match.right : match.left;
    try {
      await api('aesthetic/votes',{method:'POST',data:{matchId:match.matchId,winnerId:winner.id,loserId:loser.id,reviewedPhotoRefs:[...reviewed]}});
    } catch (error) {
      if (error.status === 409 || error.status === 404) clearDuel();
      throw error;
    }
    clearDuel();
    msg('投票已记录。','Vote recorded.');
    await refresh();
  });
}

const detailIcons = {
  contestant:'M3 4h18v16H3z M9 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 19c0-6 12-6 12 0',
  age:'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 14h2 M14 14h2 M8 17h2',
  height:'M2 16 16 2l6 6L8 22z M6 12l3 3 M10 8l3 3 M14 4l3 3',
  weight:'M5 3h14q3 0 3 3v12q0 3-3 3H5q-3 0-3-3V6q0-3 3-3 M6 9q6-5 12 0 M12 12l3-4',
  strength:'M2 10v4 M5 7v10 M8 5v14 M8 12h8 M16 5v14 M19 7v10 M22 10v4',
  measurement:'M3 7h18v10H3z M7 7v5 M12 7v3 M17 7v5'
};
function detailRow(icon,text) {
  const row = document.createElement(icon === 'contestant' ? 'h3' : 'li');
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',detailIcons[icon]);
  svg.append(path);
  row.append(svg,text);
  return row;
}

function contestantDetails(side,index) {
  const column = document.createElement('section');
  const list = document.createElement('ul');
  const name = index === 0 ? say('左侧选手','Left contestant') : say('右侧选手','Right contestant');
  column.append(detailRow('contestant',name),list);
  if (Number.isFinite(side.age)) list.append(detailRow('age',side.age+say(' 岁',' yrs')));
  if (Number.isFinite(side.heightCM)) list.append(detailRow('height',side.heightCM+' cm'));
  if (Number.isFinite(side.weightKG)) list.append(detailRow('weight',side.weightKG+' kg'));

  // Only the seven metrics shown by the app, with separate, explicit privacy flags.
  function addMetrics(icon,metrics,labels) {
    if (!Array.isArray(metrics)) return;
    for (const [zh,en,alias] of labels) {
      const metric = metrics.find(item => item?.title === zh || (alias && item?.title === alias));
      const value = typeof metric?.value === 'string' ? metric.value.trim() : '';
      if (value) list.append(detailRow(icon,say(zh,en)+' '+value));
    }
  }
  if (side.showsStrengthsOnProfile === true) addMetrics('strength',side.strengths,[
    ['卧推','Bench press'],['深蹲','Squat'],['硬拉','Deadlift']
  ]);
  if (side.showsMeasurementsOnProfile === true) addMetrics('measurement',side.measurements,[
    ['胸围','Chest'],['腰围','Waist'],['臀围','Hips'],['上臂围','Upper arm','臂围']
  ]);
  return column;
}

const dragLabel = index => index === 0 ? say('向右拖','Drag right') : say('向左拖','Drag left');
const chooseLabel = index => index === 0 ? say('选择左边','Choose left') : say('选择右边','Choose right');

function localizeDuel() {
  duelView.querySelectorAll('.candidate').forEach((panel,index) => {
    panel.querySelector('.swipe-hint').textContent = dragLabel(index);
    panel.querySelector('.vote-action').textContent = chooseLabel(index);
    const next = panel.querySelector('.next-photo');
    next.setAttribute('aria-label',index === 0 ? say('查看左侧下一张照片','Next left photo') : say('查看右侧下一张照片','Next right photo'));
    const images = panel.querySelectorAll('img');
    images.forEach((img,i) => {
      img.alt = index === 0 ? say('左侧参赛照片','Left entry photo') : say('右侧参赛照片','Right entry photo');
      if (!img.hidden) next.textContent = (i+1)+' / '+images.length;
    });
  });
  duelView.querySelector('.duel-details').replaceChildren(...[match.left,match.right].map(contestantDetails));
  duelView.querySelector('.duel-note').textContent = say('只按训练成果评审 · 不评价长相或个人价值',
    'Judge training results only · Never judge looks or personal worth');
}

// Decoding an alternate photo is not proof that it has been presented.
function nextPhoto(panel) {
  const images = panel.querySelectorAll('img');
  if (busy || !match || images.length < 2) return;
  const side = panel === panel.parentElement.firstElementChild ? match.left : match.right;
  const index = images[0].hidden ? 0 : 1;
  images.forEach((img,i) => { img.hidden = i !== index; });
  panel.querySelector('.next-photo').textContent = (index+1)+' / '+images.length;
  reviewed.add(side.photoURLs[index]);
  render();
}

duelView.addEventListener('click',event => {
  const button = event.target.closest('button');
  if (!button || button.disabled || swipe) return;
  if (button.classList.contains('next-photo')) nextPhoto(button.closest('.candidate'));
  else if (button.matches('.vote-action')) vote(button.dataset.vote);
});

function showPreference(choice,confirmed) {
  const key = choice === null ? '' : String(choice);
  if ((duelView.dataset.choice ?? '') === key && duelView.hasAttribute('data-confirm') === confirmed) return;
  if (key) duelView.dataset.choice = key;
  else delete duelView.dataset.choice;
  duelView.toggleAttribute('data-confirm',confirmed);
  duelView.querySelectorAll('.candidate').forEach((panel,index) => {
    const selected = index === choice;
    panel.classList.toggle('selected',selected);
    panel.querySelector('.swipe-hint').textContent = selected && confirmed ? chooseLabel(index) : dragLabel(index);
    const badge = panel.querySelector('.vote-badge');
    badge.hidden = !selected;
    if (selected) badge.textContent = confirmed ? say('松手确认','Release to confirm') : say('训练成果更强','Stronger training result');
  });
}

// Match the app's physical directions regardless of which photo the drag starts on.
const swipeThreshold = 96;
let swipe;
function resetSwipe() {
  if (!swipe) return;
  const {id} = swipe;
  swipe = null;
  if (duelView.hasPointerCapture(id)) duelView.releasePointerCapture(id);
  duelView.style.removeProperty('--drag');
  duelView.style.removeProperty('--badge-top');
  showPreference(null,false);
}
duelView.addEventListener('pointerdown', event => {
  if (swipe) { resetSwipe(); return; }
  if (!event.isPrimary || event.button !== 0 || !event.target.matches('.candidate img') || busy || !match) return;
  duelView.setPointerCapture(event.pointerId);
  swipe = {id:event.pointerId, x:event.clientX, y:event.clientY, horizontal:false, panel:event.target.closest('.candidate')};
});
function trackSwipe(event) {
  if (swipe?.id !== event.pointerId) return;
  const dx = event.clientX - swipe.x;
  const dy = event.clientY - swipe.y;
  const horizontal = Math.abs(dx) > 1.5 * Math.abs(dy);
  if (!swipe.horizontal && Math.max(Math.abs(dx),Math.abs(dy)) >= 8) {
    if (!horizontal || !photosReady()) { resetSwipe(); return; }
    swipe.horizontal = true;
    // Keep the outer corner badge below the sticky sync bar on a partially scrolled card.
    const top = swipe.panel.getBoundingClientRect().top;
    const bar = $('sync').parentElement.getBoundingClientRect();
    duelView.style.setProperty('--badge-top',Math.max(0,bar.bottom-top)+18+'px');
  }
  if (event.type === 'pointerup') {
    const commit = swipe.horizontal && horizontal && Math.abs(dx) >= swipeThreshold;
    const {horizontal:dragged,panel} = swipe;
    resetSwipe();
    if (commit) vote(dx > 0 ? '0' : '1');
    else if (!dragged) nextPhoto(panel);
  } else if (swipe.horizontal) {
    duelView.style.setProperty('--drag',dx+'px');
    showPreference(horizontal ? (dx > 0 ? 0 : 1) : null, horizontal && Math.abs(dx) >= swipeThreshold);
  }
}
duelView.addEventListener('pointermove',trackSwipe);
duelView.addEventListener('pointerup',trackSwipe);
for (const type of ['pointercancel','lostpointercapture']) {
  duelView.addEventListener(type,event => { if (event.pointerId === swipe?.id) resetSwipe(); });
}
window.addEventListener('blur',resetSwipe);
document.addEventListener('visibilitychange',resetSwipe);

$('language').addEventListener('click', () => {
  lang = lang === 'en' ? 'zh-Hans' : 'en';
  document.documentElement.lang = lang;
  document.querySelector('.menu').setAttribute('aria-label',say('菜单','Menu'));
  document.querySelector('.back').setAttribute('aria-label',say('返回顶部','Back to top'));
  document.querySelector('.down').setAttribute('aria-label',tr('enter'));
  $('language').textContent = lang === 'en' ? '简体中文' : 'English';
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = tr(el.dataset.t);
  resetSwipe();
  if (match) localizeDuel();
  render();
});
function poll() {
  if (document.hidden || busy || polling) return;
  if (token) polling = run(refresh);
  else if (!active) void checkConnection();
}
setInterval(poll,25000);
document.addEventListener('visibilitychange',poll);
$('market').value = 'global';
$('retry').reset();
$('submit').reset();
$('reconnect').addEventListener('click',checkConnection);
window.addEventListener('online',poll);
window.addEventListener('pageshow',event => { if (event.persisted) poll(); });
void checkConnection();
