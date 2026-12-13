const $ = id => document.getElementById(id);
const english = {
  nutrition:'Nutrition',strength:'Strength training',trends:'Body trends',overview:'Overview',
  accountLink:'Account',duelLink:'Duels',today:'Today ends in',subtitle:'Shineee · Compete and judge',enter:'Enter ranking',features:'Features',ranking:'Ranking',connecting:'Checking connection…',
  loginTab:'Sign in',signupTab:'Register',newPassword:'Set a password (6+ characters)',code:'Email code',
  send:'Send code',signup:'Register and sign in',retry:'Request another review',
  retryAI:'I agree to send my pending photos via Shineee’s Tencent Cloud service to Volcengine (Doubao) in mainland China for AI ranking review.',
  preview:'Unpublished preview',title:'Global Ranking',
  myRank:'My rank',offline:'Ranking service disconnected. This preview will not send credentials or photos.',
  account:'Shineee account',email:'Email',password:'Password',signIn:'Sign in',signOut:'Sign out',
  adult:'Age confirmation',adultCopy:'I confirm I am 18 or older.',confirm:'Confirm',join:'Entry and photo review',
  terms:'I am 18 or older, own the photos, and agree to publish approved photos and my ranking tier and enter global matching.',
  accept:'Accept participation terms',market:'Photo review',global:'Skip AI review',china:'Choose mainland China AI review',
  globalNote:'Global AI photo review is unavailable. You can still view standings and vote, or explicitly choose mainland China review to enter.',
  ai:'I agree to send these selected photos via Shineee’s Tencent Cloud service to Volcengine (Doubao) in mainland China for AI ranking review.',
  nickname:'Nickname',division:'Division',male:'Men',female:'Women',age:'Age',height:'Height (cm)',weight:'Weight (kg)',
  photos:'Your own JPEG photos (1–2, up to 5 MB each)',submit:'Submit for review',duel:'Judge a duel',leaderboard:'Leaderboard'
};
const chinese = Object.fromEntries([...document.querySelectorAll('[data-t]')].map(node => [node.dataset.t,node.textContent]));
let lang = 'zh-Hans';
let registering = false, challenge, cooldown = 0;
const device = globalThis.crypto?.randomUUID?.();
const emailOf = form => form.elements.email.value.trim().toLowerCase();
let token, adult, participant, rank, match, controller;
let rows = [], busy = false, active = false, retryAt = 0, expires = 0, synced, matchURLs = [], notice;
const reviewed = new Set();
let duelUnavailable = false;
const say = (zh,en) => lang === 'en' ? en : zh;
const tr = key => (lang === 'en' ? english : chinese)[key];
const show = (id, yes) => { $(id).hidden = !yes; };
const msg = (zh,en) => { notice = [zh,en]; $('notice').textContent = say(...notice); };
const consent = () => ({participationConsentVersion:1, participationConsentLanguage:lang});
// Only attach this to an explicit upload, entry or retry. Reads always stay global.
const reviewHeaders = {'X-Shineee-AI-Market':'cn','X-Shineee-AI-Consent-Version':'4'};
const query = (path, value) => path + '?' + new URLSearchParams(value);

async function api(path, {method='GET',data,headers={},binary=false}={}) {
  if (!active) throw new Error('Service disconnected');
  const response = await fetch('./api/' + path, {
    method, credentials:'omit', cache:'no-store', redirect:'error', signal:controller?.signal ?? AbortSignal.timeout(10000),
    headers:{...(device && path.startsWith('auth/') ? {'X-Device-Id':device} : {}),...(token ? {Authorization:'Bearer '+token} : {}), ...headers,
      ...(data ? {'Content-Type':data instanceof Blob ? 'image/jpeg' : 'application/json'} : {})},
    body:data instanceof Blob ? data : data ? JSON.stringify(data) : undefined
  });
  if (!response.ok) {
    const error = new Error('HTTP '+response.status);
    error.status = response.status;
    error.detail = (await response.json().catch(() => null))?.detail;
    throw error;
  }
  return binary ? response.blob() : response.json();
}
async function nullable(promise) {
  try { return await promise; } catch (error) { if (error.status === 404) return null; throw error; }
}
function clearDuel() {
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
function render() {
  const verified = !!token && adult?.required === false && adult.currentVersion === 1;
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
  for (const el of $('duel').querySelectorAll('button')) el.disabled = busy || reviewed.size !== match?.left.photoURLs.length + match?.right.photoURLs.length;
  $('notice').textContent = notice ? say(...notice) : active ?
    say('与 App 共用真实账号和榜单。','Uses real app accounts and standings.') :
    say('未连接排位服务。此预览不会发送账号或照片。',english.offline);
  $('rank').textContent = !token ? '' : rank?.rank != null ? '#'+rank.rank+' / '+rank.total :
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
  $('participation').textContent = !token ? say('登录并确认年满 18 岁后，可提交本人照片参赛。','Sign in and confirm you are 18 or older to enter with your own photos.') : participant === undefined ? say('正在读取参赛状态','Checking entry status') :
    (states[state] ?? state ?? say('尚未参赛','No entry yet'));

  $('board-state').textContent = !token ? say('登录后查看最新全球排名。','Sign in to see the latest worldwide standings.') : rows.length ? '' : say('暂无已公布名次','No published standings yet');
  $('duel-state').textContent = !token ? say('登录后可为匿名对局投票，无需上传照片。','Sign in to judge anonymous duels without submitting photos.') : !verified ? say('请先确认年龄。','Confirm your age first.') :
    duelUnavailable ? say('暂时无法载入对局，稍后自动重试。','Duels unavailable. Retrying shortly.') :
    match ? say('请查看双方照片后投票。','Review the photos on both sides before voting.') : say('暂时没有可评审的对局。','No duel is available right now.');
  $('board').replaceChildren(...rows.map(row => {
    const li = document.createElement('li');
    for (const text of ['#'+row.rank,row.nickname,row.rankRating ?? '']) {
      const span = document.createElement('span'); span.textContent = text; li.append(span);
    }
    return li;
  }));
}
async function duel() {
  if (adult?.required !== false || adult.currentVersion !== 1 || Date.now() < retryAt || (match && Date.now() < expires)) return;
  clearDuel();
  duelUnavailable = false;
  const feed = await api(query('aesthetic/feed/next',{timezoneOffsetMinutes:-new Date().getTimezoneOffset()}));
  if (feed.state === 'empty') { retryAt = Date.now() + (feed.retryAfterSeconds || 60)*1000; return; }
  const next = feed.match;
  if (!next || next.rankingContract !== 'public-rank-v5') throw new Error('Unexpected duel contract');
  const sides = [next.left,next.right];
  if (sides.some(side => !side.photoURLs?.length || side.photoURLs.length > 2 ||
      side.photoURLs.some(ref => !ref.startsWith('match-photo-v1:')))) throw new Error('Unexpected photo contract');
  if (!Number.isFinite(next.expiresAt) || !Number.isFinite(feed.serverNow)) throw new Error('Invalid duel expiry');
  const cards = [];
  try {
    for (const [index,side] of sides.entries()) {
      const card = document.createElement('article');
      for (const ref of side.photoURLs) {
        const photo = await api(query('aesthetic/photos/approved',{objectId:ref}),{binary:true});
        if (!['image/jpeg','image/png','image/webp'].includes(photo.type)) throw new Error('Unexpected photo type');
        const img = new Image();
        img.alt = index ? say('右侧参赛照片','Right-side entry photo') : say('左侧参赛照片','Left-side entry photo');
        img.src = URL.createObjectURL(photo);
        matchURLs.push(img.src);
        await img.decode();
        card.append(img);
        reviewed.add(ref);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'primary';
      button.dataset.vote = index;
      button.textContent = index ? say('投右侧','Vote right') : say('投左侧','Vote left');
      card.append(button);
      cards.push(card);
    }
    await api('aesthetic/matches/impression',{method:'POST',data:{matchId:next.matchId}});
    match = next;
    expires = Date.now() + Math.max(0,next.expiresAt - feed.serverNow)*1000;
    $('duel').replaceChildren(...cards);
  } catch (error) { clearDuel(); throw error; }
}
async function refresh() {
  if (!token) return;
  const results = await Promise.allSettled([
    api('aesthetic/me/adult-attestation').then(value => { adult = value; }),
    api('aesthetic/me/participation').then(value => { participant = value.participant; }).catch(error => {
      if (error.status !== 404 || error.detail !== 'participation-missing') throw error;
      participant = null;
    }),
    api('aesthetic/leaderboard?limit=25').then(value => { rows = value.items.filter(item => item.rank != null); })
  ]);
  const expired = results.find(result => result.status === 'rejected' && result.reason.status === 401);
  if (expired) throw expired.reason;
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  if (participant?.gender) rank = await nullable(api(query('aesthetic/me/rank',{gender:participant.gender})));
  else rank = null;
  synced = Date.now();
  render();
  // A temporarily unavailable match pool should not turn a successful login
  // or entry into an error, or block updated leaderboard data.
  try { await duel(); }
  catch (error) {
    if (error.status === 401) throw error;
    duelUnavailable = true;
    retryAt = Date.now() + 60000;
  }
}
async function run(action) {
  if (busy || !active) return;
  busy = true;
  controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  render();
  try {
    await action();
    if (action === refresh) notice = null;
  }
  catch (error) {
    if (error.status === 401 && token) {
      signOut();
      msg('登录已过期，请重新登录。','Your session expired. Sign in again.');
    } else if (error.detail === 'AI_REGION_UNAVAILABLE') {
      msg('所选审核服务当前不可用。仍可看榜和投票。','Review unavailable. You can still view standings and vote.');
    } else if (error.status === 429) {
      msg('请求过于频繁，请稍后再试。','Too many requests. Please wait and try again.');
    } else if (error.status === 502 || error.name === 'AbortError') {
      msg('暂时无法连接服务，请检查网络后重试。','Service unreachable. Check your connection and try again.');
    } else if (error.status === 428) {
      msg('排位条款或年龄要求已更新。请重新加载页面。','Ranking terms or age requirements changed. Reload the page.');
    } else {
      const code = error.status ? ' ('+error.status+')' : '';
      msg('操作未完成，请重试。'+code,'The request did not complete. Please try again.'+code);
    }
  } finally { clearTimeout(timeout); controller = undefined; busy = false; render(); }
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
  render();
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
  if (!session.access_token) throw new Error('Missing access token');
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
    if (error.detail === 'verification/verify failed') {
      msg('验证码有误或已过期，请重试。','Invalid or expired verification code. Try again.');
      return;
    }
    if (error.detail !== 'signup failed') throw error;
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
$('logout').addEventListener('click', () => { signOut(); render(); });
$('market').addEventListener('change', () => { $('submit').reset(); $('retry').reset();
  delete $('submit').dataset.participant;
  render(); });
$('duel').addEventListener('click', event => {
  const index = event.target.dataset.vote;
  if (index === undefined || !match || event.target.disabled) return;
  void run(async () => {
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
});
$('language').addEventListener('click', () => {
  lang = lang === 'en' ? 'zh-Hans' : 'en';
  document.documentElement.lang = lang;
  document.querySelector('.menu').setAttribute('aria-label',say('菜单','Menu'));
  document.querySelector('.back').setAttribute('aria-label',say('返回顶部','Back to top'));
  document.querySelector('.down').setAttribute('aria-label',tr('enter'));
  $('language').textContent = lang === 'en' ? '简体中文' : 'English';
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = tr(el.dataset.t);
  for (const img of $('duel').querySelectorAll('img')) img.alt = img.closest('article') === $('duel').firstChild ? say('左侧参赛照片','Left-side entry photo') : say('右侧参赛照片','Right-side entry photo');
  for (const el of $('duel').querySelectorAll('button')) el.textContent = el.dataset.vote === '0' ? say('投左侧','Vote left') : say('投右侧','Vote right');
  render();
});
const poll = () => {
  if (token && !document.hidden && !busy) void run(refresh);
};
setInterval(poll,25000);
document.addEventListener('visibilitychange',poll);
$('market').value = 'global';
$('retry').reset();
$('submit').reset();
try {
  const status = await fetch('./api/status',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
  active = status.ok && (await status.json()).enabled === true;
} catch { /* Static previews have no adapter. */ }
render();
