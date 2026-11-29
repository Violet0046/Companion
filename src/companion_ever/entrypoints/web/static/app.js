/* ============================================================
   Companion Ever Memory — PWA 前端逻辑
   ============================================================ */

const $ = (id) => document.getElementById(id);

const S = {
  user: null,
  persona: null,
  group: null,
  quote: null,
  mentions: [],
  account: null,
  ws: null,
  connected: false,
  sending: false,
  reconnectTimer: null,
  showThinking: true,
  info: null,
  streamEl: null,
  replyState: null,
  replyStatusEl: null,
  historyRequest: 0,
  /* 历史浏览 */
  messages: [],
  hasMore: true,
  loadingOlder: false,
  hasNewer: false,
  loadingNewer: false,
  locating: false,
  locationRequest: 0,
  quoteReturn: null,
  viewMode: 'live',      // live | jump | quote
  viewLabel: '',
  dates: [],
  /* 搜索 */
  searchScope: 'all',
  searchTimer: null,
  appH: 0,
  viewportH: 0,
  kbOpen: false,
  /* 新消息角标：用户往上翻时，新到的消息数 */
  newCount: 0,
  /* 当前视图：messages / contacts / me / chat / profile / memory */
  view: 'messages',
  /* 所有用户及其角色（/api/users） */
  users: [],
  /* 聊天列表数据 */
  convs: [],
  /* 各角色的汇总信息（note_count 等） */
  summaries: {},
  /* 正在看资料 / 记忆 / 关系状态的角色 */
  profilePersona: null,
  memoryPersona: null,
  relationPersona: null,
  /* 正在记录中的角色：key -> true（「记一次」按钮变「记录中…」） */
  recording: {},
  /* 本次手动记录还没回来的标记（WS 推送 record_done 时清掉） */
  recordPending: null,
  memoryNotes: [],
  memoryFilter: 'all',
  memoryAction: null,
  automaticMemory: true,
  /* 日历 */
  calUser: null,
  calPersona: null,
  calCurMonth: '',
  calMonths: [],      // 已加载的月份（从早到晚）
  calLoading: false,
  calDates: {},
  /* 本轮流式输出里收到的思考过程 */
  streamThinking: '',
  /* 距离上一条时间分隔条已经过了几条消息 */
  sinceLastSep: 0,
  /* 顶栏显示的名字（等回复时会临时变成"对方正在输入…"） */
  personaTitle: '',
  /* 正在等 TA 回复 */
  typing: false,
  /* 发送看门狗的定时器 */
  sendTimer: null,
  debug: new URLSearchParams(location.search).has('debug'),
};

const PAGE = 50;
let bootRequest = 0;
let viewRequest = 0;
let wasAtBottom = true;
let keyboardStickUntil = 0;
let chatScrollEpoch = 0;
let groupPresence=null;
let groupPresenceTimer=null;
let chatGesture=null,chatScrollHoldUntil=0,viewportFrame=null;

/* ---------- 工具 ---------- */

function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  // 对话框开着时提示挪到顶部——否则被面板挡在下面，根本看不见
  const dlg = $('dialog-persona');
  el.classList.toggle('toast-top', !!(dlg && !dlg.classList.contains('hidden')));
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escRe(s) {
  return esc(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function dayLabel(day) {
  const today = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const t = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  if (day === t) return '今天';
  const y = new Date(today.getTime() - 86400000);
  const yStr = `${y.getFullYear()}-${p(y.getMonth() + 1)}-${p(y.getDate())}`;
  if (day === yStr) return '昨天';
  const parts = day.split('-');
  return `${parts[0]}年${parts[1]}月${parts[2]}日`;
}

async function api(path, opts = {}) {
  const actor = S.account?.csrf_token;
  const headers = Object.assign({}, opts.headers || {});
  if (S.account && opts.method && !['GET','HEAD'].includes(opts.method.toUpperCase())) headers['X-CSRF-Token'] = S.account.csrf_token;
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),opts.timeout || 15000);
  try {
    const res = await fetch(path, Object.assign({cache:'no-store', credentials:'same-origin'}, opts, { headers, signal:opts.signal || controller.signal }));
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (e) { /* ignore */ }
      const err = new Error(detail);
      err.status = res.status;
      if (res.status === 401 && !['/api/auth/login','/api/auth/me'].includes(path) && (!actor || actor === S.account?.csrf_token)) {
        invalidateAccess();
      }
      throw err;
    }
    const data = await res.json();
    const endingOwnSession = !S.account && ['/api/auth/password','/api/auth/logout'].includes(path);
    if (actor && actor !== S.account?.csrf_token && !endingOwnSession) throw new Error('登录身份已变更');
    return data;
  } finally { clearTimeout(timer); }
}

const base = () => S.group ? `/api/groups/${S.group.id}` : `/api/persona/${encodeURIComponent(S.user)}/${encodeURIComponent(S.persona)}`;
const mediaComposer=CompanionMedia.init({api,toast,send,identity:()=>S.account?.csrf_token || '',
  onVoiceState:(mid,state)=>{const message=S.messages.find(m=>m.id===mid);if(message)message.voice=state;},
  onCapabilities:()=>{for(const el of $('chat').querySelectorAll('.msg[data-id]')){const message=S.messages.find(m=>String(m.id)===el.dataset.id);if(message)mediaComposer.renderVoice(el,message);}},
  onVoiceReady:(mid,asset)=>{const message=S.messages.find(m=>m.id===mid);if(!message)return;message.voice={status:'ready',asset};message.attachments=[...(message.attachments || []).filter(a=>!a.generated),asset];cacheChatWindow();if(wasAtBottom)requestAnimationFrame(()=>anchorBottom());}});
const voicePicker=CompanionVoices.init({toast,identity:()=>S.account?.csrf_token || ''});

/* ============================================================
   页面层：消息 / 通讯录 / 我 / 会话 / 角色资料 / TA 的记忆
   页面入口与渲染
   ============================================================ */

const TAB_VIEWS = ['messages', 'contacts', 'me'];
const enc = (s) => encodeURIComponent(s);
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
const pkey = (user, persona) => `${user}/${persona}`;

const conversationCache = window.CompanionConversationCache || {
  peek:()=>null, get:async()=>null, put:()=>{}, remove:()=>{}, clear:()=>{},
};
const personaScope = (user,persona) => `/api/persona/${enc(user)}/${enc(persona)}`;
const cacheOwner = () => S.account?.user_id;
const historyLoads = new Map();
let convsLoad = null;
let accessCacheCleanup = Promise.resolve();

function rememberPersona(user, persona, info) {
  const current = S.summaries[pkey(user,persona)];
  if ((current?.definition_revision || 0) > (info.definition_revision || 0)) return current;
  S.summaries[pkey(user,persona)] = info;
  if(user===cacheOwner()) {
    const {persona_basics,definition_revision,message_count,note_count,session_count} = info;
    conversationCache.put(cacheOwner(),personaScope(user,persona),{
      info:{persona_basics,definition_revision,message_count,note_count,session_count},
    });
  }
  return info;
}

function cacheChatWindow() {
  if (!cacheOwner() || S.user!==cacheOwner() || !S.historyReady || S.viewMode!=='live' || S.locating) return;
  conversationCache.put(cacheOwner(),base(),{messages:S.messages,hasMore:S.hasMore});
}

function updateChatSync() {
  const el=$('chat-sync');
  el.classList.toggle('hidden',!S.historyError || S.viewMode!=='live');
  $('chat-sync-label').textContent=S.historyReady ? '暂未同步最新消息' : '暂时无法读取消息';
}

async function restoreChatWindow() {
  const scope=base(),owner=cacheOwner(),actor=S.account?.csrf_token,navigation=S.targetRequest;
  const version=S.chatVersion;
  const apply=cached=>{
    if (!cached || !Array.isArray(cached.messages) || owner!==cacheOwner() || actor!==S.account?.csrf_token
      || scope!==base() || navigation!==S.targetRequest || version!==S.chatVersion || S.viewMode!=='live' || S.locating) return;
    // Pending input belongs to the durable outbox, never to a saved snapshot.
    if(S.streamEl || S.typing || S.messages.some(m=>m.pending || m.localOnly))return;
    S.messages=cached.messages;S.hasMore=!!cached.hasMore;S.historyReady=true;
    renderChat();anchorBottom();updateJumpButton();updateChatSync();
    return true;
  };
  if(apply(conversationCache.peek(owner,scope)))return;
  apply(await conversationCache.get(owner,scope));
}

function rejectCachedTarget(scope) {
  conversationCache.remove(cacheOwner(),scope);
  if(scope!==base())return;
  disconnectTarget();S.targetRequest=(S.targetRequest || 0)+1;
  $('dialog-group-settings').classList.add('hidden');
  S.user=null;S.persona=null;S.group=null;S.info=null;S.personaTitle='';
  clearComposerContext();$('input').value='';resetChatView();
  showView('messages');loadConvs();toast('该会话已不可用');
}

/** 切换视图。子页面（会话/资料/记忆）不显示底部 tab */
function showView(name) {
  voicePicker.close(true);
  viewRequest++;closeCreateMenu();closeArchivedActions();
  if(name!=='chat'){
    closeMentionPicker(false);chatGesture=null;
    if(document.activeElement===$('input'))$('input').blur();
  }
  if(name!=='chat' && S.locating)cancelLocation();
  S.view = name;
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === 'view-' + name);
  });
  $('tabbar').classList.toggle('hidden', !TAB_VIEWS.includes(name));
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.view === name);
  });
  if (name === 'chat' && S.viewMode==='live' && !S.locating) anchorBottom();
  if (name === 'me') { window.CompanionNotifications?.refresh(); refreshUsage(); }
  syncGroupPresence();
}

function releaseGroupPresence() {
  clearInterval(groupPresenceTimer);groupPresenceTimer=null;
  if(groupPresence){const id=groupPresence.id;groupPresence=null;api(`/api/groups/${id}/presence`,{method:'POST',body:JSON.stringify({visible:false}),keepalive:true}).catch(()=>{});}
}
function syncGroupPresence() {
  const current=S.account && S.group && S.view==='chat' && document.visibilityState==='visible' ? S.group : null;
  if(groupPresence && (!current || groupPresence.id!==current.id))releaseGroupPresence();
  if(!current)return;
  const id=current.id;
  api(`/api/groups/${id}/presence`,{method:'POST',body:JSON.stringify({visible:true})}).catch(()=>{});
  if(!groupPresence){groupPresence={id};groupPresenceTimer=setInterval(syncGroupPresence,20000);groupPresenceTimer?.unref?.();}
}

/* ---------- 角色清单 ---------- */

async function loadUsers() {
  const request=S.usersRequest=(S.usersRequest || 0)+1;
  try {
    const users=await api('/api/users');
    if(request!==S.usersRequest)return;
    S.users = users;
  } catch (e) {
    if(request!==S.usersRequest)return;
    S.users = [];
  }
  S.archived = [];
  if (S.user) {
    try {
      const archived=await api(`/api/archived-personas/${enc(S.user)}`);
      if(request!==S.usersRequest)return;
      S.archived = archived;
    } catch (e) { /* 已删除清单拿不到就先不显示 */ }
  }
}

function allPersonas() {
  const out = [];
  (S.users || []).forEach((u) => {
    (u.personas || []).forEach((p) => out.push({ user: u.id, persona: p, name: u.persona_names?.[p] || p }));
  });
  return out;
}

// IDs route requests and caches; names are presentation only, including @ text.
function personaName(user,id) {
  return S.users.find(u=>u.id===user)?.persona_names?.[id]
    || S.group?.members?.find(m=>m.persona_id===id)?.name
    || S.summaries[pkey(user,id)]?.persona_basics?.name || id;
}
function memberName(id) { return personaName(S.user,id); }
function conversationOrder(a,b) {
  return Number(!!b.pinned)-Number(!!a.pinned)
    || (Date.parse(b.last?.created_at) || 0)-(Date.parse(a.last?.created_at) || 0)
    || (b.last?.id || 0)-(a.last?.id || 0)
    || String(a.group_id || a.persona).localeCompare(String(b.group_id || b.persona));
}

/** 已读标记：记住每个角色读到哪条，用来算未读数 */
function readMark(user, persona, groupId = persona == null ? S.group?.id : null) {
  const v = localStorage.getItem('ce_read_' + (groupId ? `group/${user}/${groupId}` : pkey(user, persona)));
  return v == null ? null : Number(v);
}
function setReadMark(user, persona, id, groupId = persona == null ? S.group?.id : null) {
  if (Number.isSafeInteger(id) && id >= 0 && id > (readMark(user,persona,groupId) ?? -1)) {
    localStorage.setItem('ce_read_' + (groupId ? `group/${user}/${groupId}` : pkey(user, persona)), String(id));
  }
}

function markVisibleChatRead() {
  if (S.view !== 'chat' || document.visibilityState !== 'visible' || S.viewMode !== 'live' || S.locating || !wasAtBottom) return;
  const replies = S.messages.filter(m => m.role === 'assistant' && Number.isSafeInteger(m.id) && !m.localOnly);
  if (!replies.length) return;
  setReadMark(S.user,S.persona,Math.max(...replies.map(m => m.id)));
  const mark = readMark(S.user,S.persona);
  reportRead(S.user,S.persona,mark);
  const conv = S.convs.find(c => c.user === S.user && c.persona === S.persona && (c.group_id || null) === (S.group?.id || null));
  if (conv && (conv.unreadThrough ?? conv.last?.id ?? 0) <= mark) {
    conv.unread = 0;
    renderConvs();
  }
}

const readReceipts = new Map();
function reportRead(user,persona,id) {
  const scope=base(), key=scope, state=readReceipts.get(key)||{sent:0,busy:false};
  readReceipts.set(key,state);
  if (state.busy || id<=state.sent) return;
  state.busy=true;
  api(`${scope}/read`,{method:'POST',body:JSON.stringify({message_id:id})})
    .then(()=>{state.sent=Math.max(state.sent,id);})
    .catch(()=>{})
    .finally(()=>{state.busy=false;if (state.sent===id && base()===scope) markVisibleChatRead();});
}

async function fetchUnread(user,persona) {
  // Read position can advance while the request is in flight. Recheck against
  // the current cursor so a late count cannot resurrect already read badges.
  for (;;) {
    const after = readMark(user,persona) ?? 0;
    const result = await api(`/api/persona/${enc(user)}/${enc(persona)}/unread-count?after_id=${after}`);
    const current = readMark(user,persona) ?? 0;
    if (current >= result.latest_id) return {count:0,latest_id:result.latest_id};
    if (current === after) return result;
  }
}

/** 按名字散列出一个稳定的头像配色 */
function avaClass(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return ['ava-s1', 'ava-s2', 'ava-s3'][h % 3];
}

/** 列表上的时间：今天显示时刻，昨天显示"昨天 21:30"，一周内显示星期 */
function fmtConvTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${p(d.getHours())}:${p(d.getMinutes())}`;
  if (now - d < 7 * 86400000) return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** "多久之前" */
function fmtAgo(iso) {
  if (!iso) return '还没有记录过';
  const d = new Date(String(iso).replace(' ', 'T'));
  if (isNaN(d)) return '还没有记录过';
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 只刷新一个角色的会话摘要（收到新消息时用） */
async function refreshConv(user, persona) {
  if(persona==null){await loadConvs();return;}
  const idx = S.convs.findIndex((x) => x.user === user && x.persona === persona);
  if (idx < 0) return;
  const actor=S.account?.csrf_token,item=S.convs[idx];
  const fresh=await fetchConv(item);
  const current=S.convs.indexOf(item);
  if(actor!==S.account?.csrf_token || current<0)return;
  fresh.pinned=!!S.convs[current].pinned;
  S.convs[current] = fresh;
  renderConvs();
}

/* ---------- "对方正在输入" + 发送看门狗 ---------- */

/**
 * 顶栏中间的提示。
 *
 * 以前是往聊天区里插一个空气泡 + 闪烁光标（微信不是这么干的，
 * 那个框一直跳很吵），现在改成微信那种：顶栏名字变成"对方正在输入…"。
 */
function setTyping(on) {
  S.typing = !!on;
  const el = $('persona-name');
  if (!el) return;
  if (on && !S.group) {
    el.innerHTML = '对方正在输入<span class="dots"><i></i><i></i><i></i></span>';
  } else {
    el.textContent = S.personaTitle || S.persona || '';
  }
  updateContinueButton();
}

/** 回复等待超时后恢复连接与回复状态。 */
const SEND_WATCHDOG_MS = 120000;

function startSendWatchdog() {
  stopSendWatchdog();
  S.sendTimer = setTimeout(() => {
    S.sendTimer = null;
    if (S.sending) {
      S.sending = false;
      setTyping(false);
      recoverReply(true);
    }
  }, SEND_WATCHDOG_MS);
}

function stopSendWatchdog() {
  if (S.sendTimer) { clearTimeout(S.sendTimer); S.sendTimer = null; }
}

/** 恢复"可以发送"的状态（连接断了 / 出错了 / 超时了都走这里） */
function resetSending() {
  S.sending = false;
  stopSendWatchdog();
  setTyping(false);
}

/* ---------- 消息（Tab 1） ---------- */

/** 取一个角色的会话摘要：最后一条消息 + 汇总 + 未读数 */
async function fetchConv(p) {
  const actor=S.account?.csrf_token;
  const item = {
    user: p.user, persona: p.persona, name: p.name || personaName(p.user,p.persona), pinned: !!p.pinned, last: null, unread: 0, summary: null, error: null,
  };
  // 两个请求**各自独立**失败 —— 以前用 Promise.all，一个挂了另一个也白费，
  // 结果错误被吞掉，界面上显示成"还没有聊过"（其实是有记录的）。
  const [msgs, sum] = await Promise.allSettled([
    api(`/api/persona/${enc(p.user)}/${enc(p.persona)}/history?limit=1&include_thinking=0`),
    api(`/api/persona/${enc(p.user)}/${enc(p.persona)}`),
  ]);
  if (msgs.status === 'fulfilled') {
    const list = msgs.value;
    item.last = list.length ? list[list.length - 1] : null;
    if (readMark(p.user,p.persona) == null) setReadMark(p.user,p.persona,item.last?.id ?? 0);
    try {
      const unread = await fetchUnread(p.user,p.persona);
      item.unread = unread.count;
      item.unreadThrough = unread.latest_id;
    } catch (_) {
      // Preserve the last known count on a failed count request.
      item.unread = p.unread || 0;
      item.unreadThrough = p.unreadThrough;
    }
  } else {
    item.error = (msgs.reason && msgs.reason.message) || '加载失败';
    console.error('会话加载失败', p, msgs.reason);
  }
  if (sum.status === 'fulfilled') {
    item.summary = sum.value;
    if(actor===S.account?.csrf_token && allPersonas().some(x=>x.user===p.user && x.persona===p.persona)) {
      item.summary = rememberPersona(p.user,p.persona,sum.value);
      item.name = item.summary.persona_basics?.name || personaName(p.user,p.persona);
    }
  } else {
    console.error('角色汇总加载失败', p, sum.reason);
  }
  return item;
}

async function loadConvs() {
  const actor=S.account?.csrf_token,roster=JSON.stringify(allPersonas());
  if(convsLoad && convsLoad.actor===actor && convsLoad.roster===roster && convsLoad.request===S.convsRequest)return convsLoad.promise;
  const promise=fetchConvs();convsLoad={actor,roster,promise,request:S.convsRequest};
  try{return await promise;}finally{if(convsLoad?.promise===promise)convsLoad=null;}
}

async function fetchConvs() {
  const pinRevision=S.pinRevision || 0;
  const request=S.convsRequest=(S.convsRequest || 0)+1;
  const accountUser=S.account?.user_id || S.user,actor=S.account?.csrf_token;
  const ps = allPersonas();
  const previousGroups=S.convs.filter(c=>c.group_id);
  const [privates,groups,pins] = await Promise.all([Promise.all(ps.map(fetchConv)),api('/api/groups').catch(()=>previousGroups.map(c=>({id:c.group_id,name:c.name}))),api('/api/conversation-pins').catch(()=>null)]);
  const grouped = await Promise.all((Array.isArray(groups) ? groups : []).map(async g => {
    const scope=`/api/groups/${g.id}`;
    const previous=previousGroups.find(c=>c.group_id===g.id);
    const [history,unread]=await Promise.allSettled([api(`${scope}/history?limit=1&messages_only=1`),api(`${scope}/unread-count`)]);
    return {user:accountUser,persona:null,group_id:g.id,name:g.name,
      last:history.status==='fulfilled' ? history.value[0]||null : previous?.last,
      unread:unread.status==='fulfilled' ? unread.value.count : previous?.unread || 0,
      unreadThrough:unread.status==='fulfilled' ? unread.value.latest_id : previous?.unreadThrough,
      error:history.status==='rejected' ? '加载失败' : null};
  }));
  if(request!==S.convsRequest || accountUser!==(S.account?.user_id || S.user) || actor!==S.account?.csrf_token)return;
  // The group list already includes its members. Keep that metadata instead
  // of requiring another round trip just to open the group or its settings.
  for(const group of Array.isArray(groups) ? groups : []){
    if(group.user_id===accountUser && Array.isArray(group.members) && group.id!==S.group?.id)
      conversationCache.put(cacheOwner(),`/api/groups/${group.id}`,{group});
  }
  const previous=S.convs;
  S.convs = privates.concat(grouped).map(c=>{
    const pin=(Array.isArray(pins) ? pins : []).find(p=>c.group_id ? p.conversation_id===c.group_id : p.persona_id===c.persona);
    const known=!!previous.find(p=>p.user===c.user && p.persona===c.persona && p.group_id===c.group_id)?.pinned;
    return {...c,pinned:pin && pinRevision===(S.pinRevision || 0) ? pin.enabled : known};
  });
  renderConvs();
  renderMe();
  // 有加载失败的（比如服务器刚重启时请求打不通）→ 自动重试
  if (S.convs.some((c) => c.error)) {
    S.convRetry = (S.convRetry || 0) + 1;
    if (S.convRetry <= 5) {
      setTimeout(() => loadConvs(), 2000);
    } else {
      S.convRetry = 0;
    }
  } else {
    S.convRetry = 0;
  }
}

function renderConvs() {
  const box = $('conv-list');
  if (!box) return;
  for (const c of S.convs) {
    if (Number.isSafeInteger(c.unreadThrough) && (readMark(c.user,c.persona,c.group_id) ?? -1) >= c.unreadThrough) c.unread = 0;
  }
  const items = [...S.convs].sort(conversationOrder);
  if (!items.length) {
    box.innerHTML = '<div class="empty">还没有角色</div>';
    return;
  }
  box.innerHTML = items.map((c) => {
    const last = c.last;
    const preview = c.error
      ? '加载失败，正在重试…'
      : (last ? (last.role === 'user' ? '我：' : '') + displayMessage(last) : '还没有聊过');
    const badge = c.unread
      ? `<span class="badge">${c.unread > 99 ? '99+' : c.unread}</span>`
      : '<span style="height:18px"></span>';
    const title=c.name || c.persona;
    return `<div class="cell${c.pinned ? ' conversation-pinned' : ''}" data-user="${escAttr(c.user)}" data-persona="${escAttr(c.persona || '')}" data-group="${c.group_id || ''}">
      <div class="ava ${avaClass(title)}">${c.group_id ? '群' : esc(title.slice(0, 1))}</div>
      <div class="cell-body">
        <div class="cell-title">${esc(title)}</div>
        <div class="cell-sub">${esc(preview)}</div>
      </div>
      <div class="cell-meta"><span class="cell-time">${fmtConvTime(last && last.created_at)}</span>${badge}</div>
    </div>`;
  }).join('');
  box.querySelectorAll('.cell').forEach((el) => {
    el.onclick = () => el.dataset.group ? openGroup(Number(el.dataset.group)) : openChat(el.dataset.user, el.dataset.persona);
  });

  // 底部 Tab 的角标 = 所有角色未读回复的总数
  const total = S.convs.reduce((a, c) => a + (c.unread || 0), 0);
  const tb = $('tab-badge-msg');
  if (tb) {
    tb.textContent = total > 99 ? '99+' : String(total);
    tb.classList.toggle('hidden', total <= 0);
  }
}

/* ---------- 通讯录（Tab 2） ---------- */

/**
 * 通讯录里显示的角色简介。
 *
 * 注意：**不显示最后一条消息** —— 那是「消息」页的事。
 * 通讯录要的就是一份干净的角色清单（微信的通讯录也是这个路子），
 * 这里显示角色自己的设定（身份 / 性格 / 关系）。
 */
function personaTag(p) {
  const sum = S.summaries[pkey(p.user, p.persona)];
  const b = (sum && sum.persona_basics) || {};
  if (b.identity) return String(b.identity);
  if (Array.isArray(b.personality) && b.personality.length) return b.personality.join('、');
  if (b.relationship) return String(b.relationship);
  if (typeof b.tag === 'string' && b.tag.trim()) return b.tag.trim();
  return 'AI 伴侣';
}

function renderContacts() {
  closeArchivedActions();
  const box = $('contact-list');
  if (!box) return;
  const ps = allPersonas();
  let html = '';
  if (ps.length) {
    html += '<div class="group-label">角色</div>';
    html += ps.map((p) => `<div class="cell" data-user="${escAttr(p.user)}" data-persona="${escAttr(p.persona)}">
      <div class="ava ${avaClass(p.name)}">${esc(p.name.slice(0, 1))}</div>
      <div class="cell-body"><div class="cell-title">${esc(p.name)}</div>
      <div class="cell-sub">${esc(personaTag(p))}</div></div>
    </div>`).join('');
  }
  const archived = S.archived || [];
  if (archived.length) {
    html += '<div class="group-label">已删除的角色</div>';
    html += archived.map((p) => `<div class="cell" data-archived="${escAttr(p.persona_id)}">
      <div class="ava" style="background:var(--surface-2);color:var(--text-muted)">${esc(p.name.slice(0, 1))}</div>
      <div class="cell-body"><div class="cell-title">${esc(p.name)}</div><div class="cell-sub">${esc(p.identity || '已删除')}</div></div>
      <button class="archived-more" data-archived="${escAttr(p.persona_id)}" type="button" aria-label="管理${escAttr(p.name)}" aria-haspopup="menu" aria-expanded="false" aria-controls="archived-actions"><span aria-hidden="true">⋯</span></button>
    </div>`).join('');
  }
  html += '<div class="group-label">功能</div>';
  html += `<div class="cell" id="cell-new-persona"><div class="ava" style="background:var(--surface-2);color:var(--text-muted)">+</div>
    <div class="cell-body"><div class="cell-title">新建角色</div><div class="cell-sub">创建一个新的 AI 伴侣</div></div></div>`;
  html += `<div class="cell" id="cell-group-chat"><div class="ava" style="background:var(--surface-2);color:var(--text-muted)">群</div>
    <div class="cell-body"><div class="cell-title">群聊</div><div class="cell-sub">多个角色在同一个房间里聊天</div></div></div>`;
  box.innerHTML = html;
  box.querySelectorAll('.cell[data-persona]').forEach((el) => {
    el.onclick = () => openProfile(el.dataset.user, el.dataset.persona);
  });
  const nb = $('cell-new-persona');
  if (nb) nb.onclick = () => openCreatePersona();
  const gb = $('cell-group-chat');
  if (gb) gb.onclick = openCreateGroup;
  box.querySelectorAll('.archived-more').forEach(el=>{
    el.onclick=event=>{event.stopPropagation();openArchivedActions(S.user,el.dataset.archived,el);};
    el.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();openArchivedActions(S.user,el.dataset.archived,el);}};
  });
}

let archivedActionTarget=null;
function closeArchivedActions(focus=false) {
  const target=archivedActionTarget;archivedActionTarget=null;
  $('archived-actions')?.classList.add('hidden');
  target?.trigger?.setAttribute('aria-expanded','false');
  if(focus && target?.trigger?.isConnected)target.trigger.focus({preventScroll:true});
}
function openArchivedActions(user,persona,trigger) {
  const same=archivedActionTarget?.trigger===trigger;
  closeArchivedActions();closeCreateMenu();
  if(same)return;
  const role=(S.archived || []).find(p=>p.persona_id===persona);
  if(!role || !S.account || S.account.user_id!==user)return;
  archivedActionTarget={user,persona,trigger,actor:S.account.csrf_token};
  const menu=$('archived-actions');
  menu.setAttribute('aria-label',role.name+'的操作');trigger.setAttribute('aria-expanded','true');
  menu.classList.remove('hidden','is-above');
  const rect=trigger.getBoundingClientRect(),width=menu.offsetWidth,height=menu.offsetHeight;
  const left=Math.max(8,Math.min(window.innerWidth-width-8,rect.right-width));
  const above=rect.bottom+10+height>window.innerHeight-8;
  const top=Math.max(8,above ? rect.top-height-10 : rect.bottom+10);
  menu.classList.toggle('is-above',above);menu.style.left=left+'px';menu.style.top=top+'px';
  menu.style.setProperty('--menu-arrow-left',Math.max(12,Math.min(width-20,rect.left+rect.width/2-left-4))+'px');
  $('archived-restore').focus({preventScroll:true});
}

async function runArchivedAction(kind) {
  const target=archivedActionTarget;
  if(!target || target.actor!==S.account?.csrf_token)return closeArchivedActions();
  closeArchivedActions(true);
  target.trigger.disabled=true;
  try {
    if(kind==='restore')await restorePersona(target.user,target.persona);
    else await purgePersona(target.user,target.persona,target.trigger);
  } finally {if(target.trigger.isConnected)target.trigger.disabled=false;}
}

/* ---------- 新建 / 删除角色 ---------- */

const PF = { fields: [], templates: [], activeTemplate: '', session: null };

function closeCreateMenu(focus=false) {
  $('create-menu').classList.add('hidden');
  $('btn-new-conv').setAttribute?.('aria-expanded','false');
  if(focus)$('btn-new-conv').focus({preventScroll:true});
}
function toggleCreateMenu() {
  const opening=$('create-menu').classList.contains('hidden');
  closeCreateMenu();
  if(opening){
    $('create-menu').classList.remove('hidden');
    $('btn-new-conv').setAttribute('aria-expanded','true');
    $('create-persona-action').focus({preventScroll:true});
  }
}

function beginPersonaForm(target = null) {
  closeCreateMenu();
  const dlg = $('dialog-persona');
  const session = {target, actor:S.account?.csrf_token, user:target?.user || S.user,
    ready:false, busy:false, original:{}, revision:null,voices:[],voice_id:null};
  PF.session = session;
  PF.activeTemplate = '';
  PF.fields = [];
  $('persona-form-title').textContent = target ? '修改设定' : '新建角色';
  $('persona-template-options').classList.toggle('hidden', !!target);
  $('persona-edit-hint').classList.toggle('hidden', !target);
  $('persona-voice-field').classList.toggle('hidden',!!target);
  $('persona-voice-name').textContent='选择音色并试听';
  $('btn-persona-voice').disabled=true;
  $('persona-form-error').classList.add('hidden');
  $('persona-form-error').textContent = '';
  $('pf-fields').innerHTML = '<div class="empty">载入设定中…</div>';
  $('tpl-list').innerHTML = '';
  $('btn-persona-save').textContent = target ? '保存' : '创建';
  $('btn-persona-save').disabled = true;
  $('btn-persona-cancel').disabled = false;
  dlg.classList.remove('hidden');
  dlg.querySelector('.dlg-body').scrollTop = 0;
  return session;
}

function currentPersonaForm(session) {
  return PF.session === session && session.actor === S.account?.csrf_token;
}

function closePersonaDialog(force = false) {
  if (PF.session?.busy && !force) return;
  voicePicker.close(true);
  if (document.activeElement && $('dialog-persona').contains(document.activeElement)) document.activeElement.blur();
  PF.session = null;
  $('dialog-persona').classList.add('hidden');
  $('pf-fields').innerHTML = '';
}

async function openCreatePersona() {
  const session = beginPersonaForm();
  try {
    const [data,catalogue] = await Promise.all([api('/api/persona-templates'),api('/api/media/voices')]);
    if (!currentPersonaForm(session)) return;
    PF.fields = data.fields || [];
    PF.templates = data.templates || [];
    session.voices=catalogue.voices || [];
    $('btn-persona-voice').disabled=!session.voices.length;
    renderTemplateCards();
    renderPersonaFields();
    session.ready = true;
    $('btn-persona-save').disabled = false;
  } catch (error) {
    if (currentPersonaForm(session)) showPersonaFormError('读取创建资料失败：' + error.message);
  }
}

function choosePersonaVoice(){
  const session=PF.session;
  if(!session || !currentPersonaForm(session) || session.busy || !session.voices.length)return;
  voicePicker.open({voices:session.voices,selected:session.voice_id,current:()=>currentPersonaForm(session),
    onSelect:async id=>{
      if(!currentPersonaForm(session))return;
      session.voice_id=id;$('persona-voice-name').textContent=session.voices.find(v=>v.id===id)?.name || '已选择';
    }});
}

async function openEditPersona(user, persona) {
  const session = beginPersonaForm({user,persona});
  try {
    const [data, definition] = await Promise.all([
      api('/api/persona-templates'), api(personaScope(user,persona) + '/definition'),
    ]);
    if (!currentPersonaForm(session)) return;
    session.original = definition.fields;
    session.revision = definition.revision;
    // Keep imported fields with unusual types intact instead of coercing them.
    PF.fields = (data.fields || []).filter(field => {
      const value = definition.fields[field.key];
      return value == null || typeof value === 'string'
        || (field.type === 'list' && Array.isArray(value) && value.every(item => typeof item === 'string'));
    }).map(field => ({...field, required:field.key === 'name'}));
    if (typeof definition.fields._raw === 'string') {
      PF.fields.push({key:'_raw',label:'原有设定',type:'text'});
    }
    renderPersonaFields();
    fillPersonaFields(definition.fields);
    session.ready = true;
    $('btn-persona-save').disabled = false;
  } catch (error) {
    if (currentPersonaForm(session)) showPersonaFormError('读取设定失败：' + error.message);
  }
}

function showPersonaFormError(message) {
  const error = $('persona-form-error');
  error.textContent = message;
  error.classList.remove('hidden');
}

function renderTemplateCards() {
  const box = $('tpl-list');
  if (!box) return;
  box.innerHTML = PF.templates.map((t) => `
    <button type="button" class="tpl-card" data-tpl="${escAttr(t.id)}">
      <div class="tpl-name">${esc(t.name)}</div>
      <div class="tpl-id">${esc(t.identity || t.id)}</div>
    </button>`).join('');
  box.querySelectorAll('.tpl-card').forEach((el) => {
    el.onclick = () => pickTemplate(el.dataset.tpl);
  });
}

/** 模板内容 → 表单值。列表字段给数组，文本字段给字符串。纯函数，不碰 DOM。 */
function templateValues(fields, template) {
  const values = {};
  fields.forEach((f) => {
    const v = template ? template[f.key] : null;
    values[f.key] = f.type === 'list'
      ? (Array.isArray(v) ? v.slice() : [])
      : (v == null ? '' : String(v));
  });
  return values;
}

/** 表单值 → persona_basics。空值不写进去。纯函数，不碰 DOM。 */
function buildDefinition(fields, values) {
  const out = {};
  fields.forEach((f) => {
    const raw = values[f.key];
    if (f.type === 'list') {
      const items = (Array.isArray(raw) ? raw : []).map((s) => String(s).trim()).filter(Boolean);
      if (items.length) out[f.key] = items;
      return;
    }
    const text = (raw == null ? '' : String(raw)).trim();
    if (text) out[f.key] = text;
  });
  return out;
}

/** 选模板：把模板内容填进表单；没填过的字段清空，避免残留上一个模板。 */
function pickTemplate(id) {
  const tpl = PF.templates.find((t) => t.id === id);
  if (!tpl) return;
  PF.activeTemplate = id;
  document.querySelectorAll('#tpl-list .tpl-card').forEach((el) => {
    el.classList.toggle('is-active', el.dataset.tpl === id);
  });
  fillPersonaFields(tpl.fields || {});
}

function fillPersonaFields(definition) {
  const values = templateValues(PF.fields, definition);
  PF.fields.forEach((f) => {
    const el = $('pf-' + f.key);
    if (!el) return;
    if (f.type === 'list') {
      const value = definition[f.key];
      setChips(el, typeof value === 'string' ? splitEntries(value) : values[f.key]);
    }
    else { el.value = values[f.key]; autoGrow(el); }
  });
}

/* --- 列表字段：一条一个标签，输入回车成标签 --- */

/** 一行里粘了好几条：按、分隔拆开。纯函数。 */
function splitEntries(raw) {
  return (raw || '').split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
}

function addChip(box, value) {
  const chip = document.createElement('span');
  chip.className = 'chip-item';
  chip.dataset.value = value;
  const text = document.createElement('span');
  text.textContent = value;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'chip-x';
  x.textContent = '×';
  x.setAttribute('aria-label', '删除 ' + value);
  chip.appendChild(text);
  chip.appendChild(x);
  box.insertBefore(chip, box.querySelector('.chip-entry'));
}

function setChips(box, values) {
  box.querySelectorAll('.chip-item').forEach((c) => c.remove());
  (values || []).forEach((v) => addChip(box, v));
}

function chipValues(box) {
  return Array.from(box.querySelectorAll('.chip-item')).map((c) => c.dataset.value);
}

function initChipInput(box) {
  const entry = box.querySelector('.chip-entry');
  if (!entry) return;
  const commit = () => {
    const items = splitEntries(entry.value);
    if (!items.length) return;
    items.forEach((v) => addChip(box, v));
    entry.value = '';
  };
  entry.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Backspace' && !entry.value) {
      const chips = box.querySelectorAll('.chip-item');
      if (chips.length) chips[chips.length - 1].remove();
    }
  });
  entry.addEventListener('blur', commit);
  box.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip-x')) {
      e.target.closest('.chip-item').remove();
    } else if (e.target === box) {
      entry.focus();
    }
  });
}

/** 长文本随内容长高（CSS 的 max-height 兜底，超了内部滚动）。 */
function autoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

function renderPersonaFields() {
  const box = $('pf-fields');
  if (!box) return;
  box.innerHTML = PF.fields.map((f) => {
    const label = `<label class="dlg-field-label" for="pf-${escAttr(f.key)}">${esc(f.label)}${f.required ? ' *' : ''}</label>`;
    if (f.type === 'list') {
      return label + `<div class="chip-input" id="pf-${escAttr(f.key)}">`
        + `<input class="chip-entry" placeholder="输入一条，回车添加" autocomplete="off"></div>`;
    }
    return label
      + `<textarea id="pf-${escAttr(f.key)}" class="dlg-textarea" rows="1" autocomplete="off"></textarea>`;
  }).join('');
  PF.fields.forEach((f) => {
    const el = $('pf-' + f.key);
    if (!el) return;
    if (f.type === 'list') initChipInput(el);
    else el.addEventListener('input', () => autoGrow(el));
  });
}

/** 表单 → persona_basics。 */
function collectPersonaDefinition() {
  const values = {};
  PF.fields.forEach((f) => {
    const el = $('pf-' + f.key);
    if (!el) return;
    if (f.type === 'list') {
      values[f.key] = chipValues(el).concat(splitEntries(el.querySelector('.chip-entry').value));
    } else values[f.key] = el.value || '';
  });
  const definition = {...(PF.session?.original || {})};
  PF.fields.forEach(field => delete definition[field.key]);
  return {...definition, ...buildDefinition(PF.fields, values)};
}

async function savePersona() {
  const session = PF.session;
  if (!session || !currentPersonaForm(session) || !session.ready || session.busy) return;
  const definition = collectPersonaDefinition();
  if (!definition.name) { toast('给角色起个名字'); return; }
  if (!session.target && !definition.identity) { toast('写一句这个角色是谁'); return; }
  if (!session.target && !session.voice_id) { toast('先为角色选择音色，可以试听后再决定');choosePersonaVoice();return; }
  // 表单提交显示名；服务器生成独立的不可变角色 ID。
  const personaId = String(definition.name).trim();
  if (personaId.includes(',')) { toast('名字里不能有逗号'); return; }
  const user = session.user;
  session.busy = true;
  $('btn-persona-save').disabled = true;
  $('btn-persona-cancel').disabled = true;
  $('btn-persona-save').textContent = session.target ? '保存中…' : '创建中…';
  $('persona-form-error').classList.add('hidden');
  try {
    if (session.target) {
      const result = await api(personaScope(user,session.target.persona) + '/definition', {
        method:'PUT', body:JSON.stringify({fields:definition,revision:session.revision}),
      });
      if (!currentPersonaForm(session)) return;
      applyPersonaDefinition(user, session.target.persona, result);
      closePersonaDialog(true);
      toast('设定已保存');
      return;
    }
    const created=await api(`/api/persona/${enc(user)}`, {
      method: 'POST',
      body: JSON.stringify({ persona_id: personaId, definition: JSON.stringify(definition),voice_id:session.voice_id }),
    });
    if (!currentPersonaForm(session)) return;
    closePersonaDialog(true);
    toast('角色已创建');
    await loadUsers();
    if (session.actor !== S.account?.csrf_token) return;
    await loadConvs();
    if (session.actor !== S.account?.csrf_token) return;
    renderContacts();
    await openChat(user, created.persona_id);
  } catch (e) {
    if (currentPersonaForm(session)) showPersonaFormError((session.target ? '保存失败：' : '创建失败：') + e.message);
  } finally {
    session.busy = false;
    if (currentPersonaForm(session)) {
      $('btn-persona-save').disabled = false;
      $('btn-persona-cancel').disabled = false;
      $('btn-persona-save').textContent = session.target ? '保存' : '创建';
    }
  }
}

function applyPersonaDefinition(user, persona, definition) {
  S.usersRequest = (S.usersRequest || 0) + 1;
  S.convsRequest = (S.convsRequest || 0) + 1;
  S.profileRequest = (S.profileRequest || 0) + 1;
  const owner = S.users.find(item => item.id === user);
  if (owner) {
    owner.persona_names = {...owner.persona_names, [persona]:definition.fields.name};
  }
  const info = rememberPersona(user,persona,{
    ...(S.summaries[pkey(user,persona)] || conversationCache.peek(cacheOwner(),personaScope(user,persona))?.info || {}),
    persona_basics:definition.fields, definition_revision:definition.revision,
  });
  for (const item of S.convs) {
    if (item.user === user && item.persona === persona) {
      item.name = definition.fields.name;
      item.summary = info;
    }
    if (item.group_id) {
      const scope = `/api/groups/${item.group_id}`;
      const group = conversationCache.peek(cacheOwner(),scope)?.group;
      const member = group?.members?.find(member => member.persona_id === persona);
      if (member) {
        member.name = definition.fields.name;
        conversationCache.put(cacheOwner(),scope,{group});
      }
    }
  }
  const groupMember = S.group?.members?.find(member => member.persona_id === persona);
  if (groupMember) groupMember.name = definition.fields.name;
  if (S.user === user && S.persona === persona && !S.group) {
    S.info = info;
    S.personaTitle = definition.fields.name;
    $('btn-avatar').textContent = S.personaTitle.slice(0,1);
    setTyping(S.typing);
  }
  renderContacts();
  renderConvs();
  renderProfileIfOpen(user,persona);
  if (S.memoryPersona?.user === user && S.memoryPersona.persona === persona) {
    $('memory-title').textContent = definition.fields.name + '的记忆';
  }
}

/** 删除角色 = 停用：撤销访问，记忆和聊天记录都留着，可以恢复。 */
async function deletePersona(user, persona) {
  if (!confirm(`删除角色「${personaName(user,persona)}」？\n\n记忆和聊天记录都会保留，之后可以在「已删除的角色」里恢复。`)) return;
  const actor=S.account?.csrf_token,navigation=viewRequest;
  const returnView=S.profileFrom==='contacts' ? 'contacts' : 'messages';
  const current=()=>S.user===user && S.persona===persona && !S.group;
  const deletingCurrent=current();
  if(deletingCurrent)disconnectTarget();
  try {
    await api(`/api/persona/${enc(user)}/${enc(persona)}`, { method: 'DELETE' });
    if(actor!==S.account?.csrf_token)return;
    const pointsToDeleted=target=>target?.user===user && target.persona===persona;
    const invalidView=S.view==='chat' && current() || S.view==='profile' && pointsToDeleted(S.profilePersona)
      || S.view==='memory' && pointsToDeleted(S.memoryPersona) || S.view==='relation' && pointsToDeleted(S.relationPersona);
    toast('角色已删除');
    S.usersRequest=(S.usersRequest || 0)+1;S.convsRequest=(S.convsRequest || 0)+1;
    S.users=S.users.map(u=>u.id===user ? {...u,personas:(u.personas || []).filter(p=>p!==persona)} : u);
    S.convs=S.convs.filter(c=>c.user!==user || c.persona!==persona);
    delete S.summaries[pkey(user,persona)];
    conversationCache.remove(cacheOwner(),personaScope(user,persona));
    if(current()){
      disconnectTarget();S.targetRequest=(S.targetRequest || 0)+1;
      composerDrafts.delete(base());writeOutbox({},user,persona);
      S.persona=null;S.info=null;S.personaTitle='';
      S.latestClientMessageId=null;S.generationId=null;S.replyState=null;
      $('input').value='';clearComposerContext();resetChatView();
      $('persona-name').textContent='';localStorage.removeItem('ce_persona');
    }
    if(pointsToDeleted(S.profilePersona)){
      S.profilePersona=null;$('profile-body').innerHTML='';S.profileFrom=returnView;
    }
    if(pointsToDeleted(S.memoryPersona)){S.memoryPersona=null;S.memoryNotes=[];$('memory-list').innerHTML='';}
    if(pointsToDeleted(S.relationPersona)){S.relationPersona=null;$('relation-body').innerHTML='';}
    renderConvs();renderContacts();renderMe();
    if(navigation===viewRequest || invalidView)showView(returnView);
    await loadUsers();await loadConvs();renderContacts();
  } catch (e) {
    if(actor===S.account?.csrf_token){
      toast('删除失败：' + e.message);
      if(deletingCurrent && current())connect();
    }
  }
}

function disconnectTarget() {
  stopReplyRecovery();clearTimeout(S.reconnectTimer);
  const ws=S.ws;S.ws=null;S.connected=false;
  if(ws){try{ws.close();}catch(_){}}
  resetSending();
}

async function restorePersona(user, persona) {
  const actor=S.account?.csrf_token;
  try {
    await api(`/api/persona/${enc(user)}/${enc(persona)}/restore`, { method: 'POST' });
    if(actor!==S.account?.csrf_token)return;
    toast('已恢复');
    await loadUsers();
    if(actor!==S.account?.csrf_token)return;
    renderContacts();
    await loadConvs();
  } catch (e) {
    toast('恢复失败：' + e.message);
  }
}

/* ---------- 我（Tab 3） ---------- */

function renderMe() {
  if (!$('me-name')) return;
  const user=S.account?.user_id || S.user;
  const overview=usageSnapshot && usageSnapshot.user===user ? usageSnapshot.value.overview : null;
  let notes = 0, msgs = 0;
  S.convs.filter(c=>c.user===user).forEach((c) => {
    if (!c.summary) return;
    notes += c.summary.note_count || 0;
    msgs += c.summary.message_count || 0;
  });
  renderAccountAvatar();
  $('me-name').textContent = S.account?.username || '我';
  const roles=allPersonas().filter(p=>p.user===user).length,groups=S.convs.filter(c=>c.group_id && c.user===user).length;
  $('me-sub').textContent = `${roles} 个角色 · ${groups} 个群聊 · ${overview?.message_count ?? msgs} 条消息`;
  $('me-memory-sub').textContent = `${overview?.extraction_count ?? '—'} 次整理 · 共 ${overview?.note_count ?? notes} 条记忆`;
  $('me-server').textContent = location.host;
  $('me-version').textContent = 'v0.3.0';
}

function renderAccountAvatar() {
  const initial=Array.from(S.account?.username || '·')[0];
  $('me-avatar').textContent=initial;
  if(S.account){
    $('gate-avatar').textContent=initial;
    $('gate-avatar').classList.add('ava-s3');
  }
}

let usageRequest = 0;
let usageSnapshot = null;
async function refreshUsage() {
  if (!S.account) return;
  const request = ++usageRequest, user = S.account.user_id;
  const box = $('usage-stats');
  const button = $('usage-refresh');
  button.disabled = true; button.textContent = '刷新中'; button.classList.add('is-loading');
  box.setAttribute('aria-busy', 'true');
  box.querySelector('[data-usage-error]')?.remove();
  if (usageSnapshot?.user !== user) {
    box.innerHTML = ['已发消息','正在回复','已记录模型调用','输入 / 输出 token','其中缓存输入','模型累计耗时']
      .map(label=>`<div class="row"><span>${label}</span><span class="usage-skeleton" aria-hidden="true"></span></div>`).join('');
  }
  try {
    const usage = await api('/api/usage');
    if (request !== usageRequest || user !== S.account?.user_id) return;
    usageSnapshot = {user, value: usage};
    renderMe();
    const messages = usage.messages, replies = usage.replies, calls = usage.calls;
    const number = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : '—';
    const tokens = key => calls[key] == null ? '—' : number(calls[key]) + (calls[key + '_reported_calls'] < calls.calls ? '（部分）' : '');
    const row = (label, value) => `<div class="row"><span>${esc(label)}</span><span class="row-val">${esc(value)}</span></div>`;
    box.innerHTML = row('已发消息', `${messages.used} / ${messages.limit || '不限'} 条`)
      + row('正在回复', `${replies.active} / ${replies.limit || '不限'} 个${replies.waiting ? ` · 等待 ${replies.waiting} 个` : ''}`)
      + row('已记录模型调用', usage.read_error ? '暂不可用' : `${calls.calls} 次 · 失败 ${calls.errors} 次`)
      + row('输入 / 输出 token', `${tokens('input_tokens')} / ${tokens('output_tokens')}`)
      + row('其中缓存输入', tokens('cached_input_tokens'))
      + row('模型累计耗时', usage.read_error ? '—' : `${(calls.elapsed_ms / 1000).toFixed(1)} 秒`);
    if(usage.media){
      box.innerHTML+=row('语音识别',`${Math.ceil(usage.media.audio_seconds)} / ${usage.media.audio_limit} 秒`)
        +row('图片说明',`${usage.media.image_calls} / ${usage.media.image_limit} 次`)
        +row('语音合成',`${usage.media.tts_characters || 0} / ${usage.media.tts_limit || 0} 计费字符`);
    }
    const hint = document.createElement('div'); hint.className = 'usage-notes';
    const lines = [];
    if(usage.layers.media?.calls)lines.push(`图片与语音处理 ${usage.layers.media.calls} 次。成功后复用结果，失败重试也占额度。`);
    if(usage.media)lines.push('语音合成中汉字按2个计费字符计，重复播放不消耗合成额度。');
    if (!usage.read_error) lines.push(`已记录调用：聊天 ${usage.layers.chat.calls} · 整理 ${usage.layers.extraction.calls} · 摘要 ${usage.layers.summary.calls}${usage.layers.coordination?.calls ? ` · 协调 ${usage.layers.coordination.calls}` : ''}`);
    lines.push(`消息额度每天 ${fmtTime(usage.resets_at).slice(-5)} 重置。`);
    lines.push('Token 仅汇总已上报用量，缺失项以「—」或「部分」标注。');
    if (usage.read_error) lines.push('暂时无法读取模型用量，消息额度正常计数。');
    else if (!usage.recording_enabled) lines.push('调用日志当前已关闭，模型用量记录可能不完整。');
    else if (usage.write_error) lines.push('调用日志曾写入失败，模型用量可能不完整。');
    hint.innerHTML = lines.map(text=>`<p>${esc(text)}</p>`).join('');
    box.appendChild(hint);
  } catch (_) {
    if (request === usageRequest && user === S.account?.user_id) {
      const error = '<p class="usage-notes" data-usage-error role="status">暂时无法更新用量，请稍后刷新。</p>';
      if (usageSnapshot?.user === user) box.insertAdjacentHTML('beforeend', error);
      else box.innerHTML = error;
    }
  } finally {
    if (request === usageRequest && user === S.account?.user_id) {
      button.disabled = false; button.textContent = '刷新'; button.classList.remove('is-loading');
      box.setAttribute('aria-busy', 'false');
    }
  }
}

/* ---------- 切换角色 / 打开会话 ---------- */

async function switchTarget(user, persona, opts={}) {
  const changed = !!S.group || (user !== S.user) || (persona !== S.persona);
  if(!changed)return;
  cacheChatWindow();releaseGroupPresence();
  S.targetRequest=(S.targetRequest || 0)+1;
  if(changed)stashComposerDraft();
  S.group=null;
  if(changed)clearComposerContext();
  $('btn-search').classList.remove('hidden');
  $('btn-avatar').classList.remove('hidden');
  $('btn-group-settings').classList.add('hidden');
  S.user = user; S.persona = persona;
  if(changed)restoreComposerDraft();
  localStorage.setItem('ce_user', user);
  localStorage.setItem('ce_persona', persona);
  S.personaTitle = personaName(user,persona);
  S.info=S.summaries[pkey(user,persona)] || conversationCache.peek(cacheOwner(),personaScope(user,persona))?.info || null;
  S.personaTitle=S.info?.persona_basics?.name || personaName(user,persona);
  $('persona-name').textContent = S.personaTitle;
  $('btn-avatar').textContent = S.personaTitle.slice(0,1);
  if (changed) {
    stopReplyRecovery();
    S.latestClientMessageId = null; S.generationId = null; S.replyState = null;
    resetChatView(!opts.skipHistory);
    const cached=opts.skipHistory ? Promise.resolve() : restoreChatWindow();
    connect();               // WS 的 URL 里带 user/persona，换角色必须重连
    await Promise.all([loadPersona(),cached,!opts.skipHistory ? loadHistory(true) : Promise.resolve()]);
  }
}

async function openChat(user, persona) {
  const loading=switchTarget(user, persona);
  showView('chat');
  await loading;
}

function resetChatView(loading=false) {
  chatGesture=null;chatScrollHoldUntil=0;
  S.chatVersion=(S.chatVersion || 0)+1;
  S.historyReady=false;S.historyLoading=loading;S.historyError=false;
  cancelLocation();S.quoteReturn=null;S.hasNewer=false;S.loadingNewer=false;
  S.messages=[];S.hasMore=true;S.loadingOlder=false;
  S.viewMode='live';S.viewLabel='';S.newCount=0;S.sinceLastSep=0;S.streamThinking='';
  if(S.streamEl){S.streamEl.remove();S.streamEl=null;}
  $('load-more-hint').classList.add('hidden');
  resetSending();updateHistoryBar();renderChat();updateJumpButton();updateChatSync();
}

async function openGroup(id) {
  if(S.group?.id===id){showView('chat');return;}
  cacheChatWindow();
  const request=S.targetRequest=(S.targetRequest || 0)+1,actor=S.account?.csrf_token;
  const scope=`/api/groups/${id}`,owner=cacheOwner();
  const cached=conversationCache.peek(owner,scope)?.group;
  const item=S.convs.find(c=>c.group_id===id);
  releaseGroupPresence();stashComposerDraft();
  stopReplyRecovery();clearComposerContext();
  S.group=cached || {id,user_id:owner || S.user,name:item?.name || '群聊',members:[]};
  S.user=S.group.user_id;S.persona=null;S.personaTitle=S.group.name;
  restoreComposerDraft();
  S.generationId=null;S.latestClientMessageId=null;S.replyState=null;
  $('persona-name').textContent=S.personaTitle;
  $('btn-avatar').classList.add('hidden');$('btn-search').classList.add('hidden');
  $('btn-group-settings').classList.remove('hidden');
  resetChatView(true);
  const restoring=restoreChatWindow();
  showView('chat');connect();
  const current=()=>actor===S.account?.csrf_token && request===S.targetRequest && base()===scope;
  let groupFresh=false;
  const details=(async()=>{
    const stored=await conversationCache.get(owner,scope);
    if(current() && !groupFresh && !cached && stored?.group){S.group=stored.group;S.personaTitle=S.group.name;$('persona-name').textContent=S.personaTitle;}
  })();
  try {
    await Promise.all([restoring,details,loadHistory(true),api(scope).then(group=>{
      if(!current())return;
      groupFresh=true;
      S.group=group;S.personaTitle=group.name;$('persona-name').textContent=group.name;
      conversationCache.put(owner,scope,{group});
    }).catch(error=>{if(current() && [403,404].includes(error.status))rejectCachedTarget(scope);})]);
  } catch(error){if(current())toast(error.message);}
}

let groupMemberEdit=null;
function currentMemberEdit(state) {
  return groupMemberEdit===state && state.actor===S.account?.csrf_token && state.scope===base() && S.group?.id===state.id;
}
function renderGroupMembers() {
  const state=groupMemberEdit;if(!state || !currentMemberEdit(state))return;
  const members=S.group.members || [],box=$('group-settings-members');box.innerHTML='';
  $('group-members-label').textContent=`群成员（${members.length}/8）`;
  $('group-members-add').disabled=!state.ready || state.busy || members.length>=8;
  $('group-delete').disabled=!state.ready || state.busy;
  $('group-member-picker').classList.toggle('hidden',!state.adding);
  $('group-settings-options').classList.toggle('hidden',!!state.adding);
  $('group-members-add').classList.toggle('hidden',!!state.adding);
  $('group-members-save').classList.toggle('hidden',!state.adding);
  $('group-members-hint').textContent=state.busy ? '正在保存成员变更…' : !state.ready ? '正在同步成员…'
    : state.error || (members.length<=2 ? '群聊至少保留两位角色，可先添加成员再移出。' : '移出仅退出本群，角色和已有聊天记录会保留。');
  for(const member of members){
    const row=document.createElement('div');row.className='group-member-row';
    const name=document.createElement('span');name.className='group-member-name';name.textContent=member.name || memberName(member.persona_id);
    const button=document.createElement('button');button.type='button';button.className='group-member-action group-member-remove';
    button.textContent='移出';button.setAttribute('aria-label','移出'+(member.name || memberName(member.persona_id)));
    button.disabled=!state.ready || state.busy || state.adding || members.length<=2;
    button.onclick=()=>{
      if(!confirm(`将${member.name || memberName(member.persona_id)}移出本群？角色、私聊和已有记忆都会保留。`))return;
      changeGroupMembers('DELETE',member.persona_id);
    };
    row.append(name,button);box.appendChild(row);
  }
  if(state.adding){
    const candidates=allPersonas().filter(p=>p.user===S.user && !members.some(m=>m.persona_id===p.persona));
    const list=$('group-member-candidates');list.innerHTML='';
    for(const person of candidates){
      const label=document.createElement('label');label.className='member-option';
      const check=document.createElement('input');check.type='checkbox';check.checked=state.selected.has(person.persona);
      check.disabled=state.busy || !check.checked && members.length+state.selected.size>=8;
      check.onchange=()=>{check.checked ? state.selected.add(person.persona) : state.selected.delete(person.persona);renderGroupMembers();};
      const name=document.createElement('span');name.textContent=person.name;label.append(check,name);list.appendChild(label);
    }
    if(!candidates.length){const empty=document.createElement('p');empty.className='group-members-hint';empty.textContent='其他角色都已在群里，可先到通讯录新建角色。';list.appendChild(empty);}
    $('group-members-save').textContent=state.selected.size ? `添加（${state.selected.size}）` : '添加';
    $('group-members-save').disabled=state.busy || !state.selected.size;
    $('group-members-cancel').disabled=state.busy;
  }
}
async function changeGroupMembers(method,persona=null) {
  const state=groupMemberEdit;if(!state || !currentMemberEdit(state) || !state.ready || state.busy)return;
  state.busy=true;state.error='';renderGroupMembers();
  try {
    const group=await api(`/api/groups/${state.id}/members${persona ? '/'+enc(persona) : ''}`,{
      method,...(method==='POST' ? {body:JSON.stringify({persona_ids:[...state.selected]})} : {})});
    if(!currentMemberEdit(state))return;
    S.group=group;state.adding=false;state.selected.clear();
    const before=S.mentions.length;S.mentions=S.mentions.filter(m=>group.members.some(p=>p.persona_id===m.persona_id));
    if(before!==S.mentions.length)toast('已移出角色的 @ 提醒已取消');
    conversationCache.put(cacheOwner(),state.scope,{group});updateContinueButton();
    await loadHistory(true,{keepScroll:!wasAtBottom});
    if(currentMemberEdit(state)){recoverReply();loadConvs();}
  } catch(error){if(currentMemberEdit(state))state.error=error.message;}
  finally{state.busy=false;if(currentMemberEdit(state))renderGroupMembers();}
}
async function openGroupSettings() {
  if(!S.group)return;
  const id=S.group.id,scope=base(),actor=S.account?.csrf_token;
  const panel=$('dialog-group-settings'),toggle=$('group-proactive-enabled');
  const request=S.groupSettingsRequest=(S.groupSettingsRequest || 0)+1;
  const state=groupMemberEdit={id,scope,actor,ready:false,busy:false,adding:false,selected:new Set(),error:''};
  panel.dataset.group=id;
  $('group-settings-title').textContent=S.group.name;
  renderGroupMembers();
  toggle.checked=!!S.group.proactive_enabled;toggle.disabled=true;
  panel.classList.remove('hidden');panel.focus({preventScroll:true});
  bindPin($('group-pinned'),S.user,null,id);
  const current=()=>currentMemberEdit(state) && request===S.groupSettingsRequest && !panel.classList.contains('hidden');
  try {
    const [group,setting]=await Promise.all([api(`/api/groups/${id}`),api(`/api/groups/${id}/proactive`)]);
    if(!current())return;
    S.group=group;S.group.proactive_enabled=setting.enabled;
    conversationCache.put(cacheOwner(),scope,{group:S.group});
    $('group-settings-title').textContent=group.name;
    state.ready=true;renderGroupMembers();
    toggle.checked=setting.enabled;toggle.disabled=false;
  } catch(error){if(current()){state.error='群设置暂未同步，请关闭后重试';$('group-members-hint').textContent=state.error;}}
}

async function deleteGroup() {
  const state=groupMemberEdit;
  if(!state || !currentMemberEdit(state) || !state.ready || state.busy)return;
  const id=state.id,user=S.user,name=S.group.name,actor=S.account?.csrf_token;
  if(!confirm(`删除群聊「${name}」？\n\n群聊与聊天记录将永久删除，无法恢复。角色及已经形成的记忆仍保留。`))return;
  state.busy=true;renderGroupMembers();
  try {
    await api(`/api/groups/${id}`,{method:'DELETE'});
    if(actor!==S.account?.csrf_token)return;
    S.convsRequest=(S.convsRequest || 0)+1;
    S.convs=S.convs.filter(c=>c.group_id!==id);
    conversationCache.remove(cacheOwner(),state.scope);composerDrafts.delete(state.scope);
    localStorage.removeItem(outboxKey(user,null,id));localStorage.removeItem(`ce_group_continue:${user}:${id}`);
    localStorage.removeItem('ce_read_'+`group/${user}/${id}`);
    if(groupMemberEdit===state){S.groupSettingsRequest=(S.groupSettingsRequest || 0)+1;groupMemberEdit=null;$('dialog-group-settings').classList.add('hidden');}
    if(S.group?.id===id){
      releaseGroupPresence();disconnectTarget();S.targetRequest=(S.targetRequest || 0)+1;
      S.group=null;S.persona=null;S.info=null;S.personaTitle='';S.generationId=null;S.replyState=null;S.latestClientMessageId=null;
      $('input').value='';clearComposerContext();resetChatView();$('persona-name').textContent='';
      showView('messages');
    }
    renderConvs();renderMe();toast('群聊已删除');loadConvs();
  } catch(error){if(currentMemberEdit(state)){state.busy=false;renderGroupMembers();toast('删除失败：'+error.message);}}
}

async function saveGroupProactive() {
  const toggle=$('group-proactive-enabled'),id=Number($('dialog-group-settings').dataset.group),enabled=toggle.checked;
  toggle.disabled=true;
  const actor=S.account?.csrf_token;
  try {
    await api(`/api/groups/${id}/proactive`,{method:'PUT',body:JSON.stringify({enabled})});
    if(actor===S.account?.csrf_token && S.group?.id===id){
      S.group.proactive_enabled=enabled;conversationCache.put(cacheOwner(),`/api/groups/${id}`,{group:S.group});
    }
  }
  catch(error){toggle.checked=!enabled;toast(error.message);}
  finally{toggle.disabled=false;}
}

function openCreateGroup() {
  closeCreateMenu();
  const people=allPersonas().filter(p=>p.user===S.account?.user_id);
  if(people.length<2){toast('先创建至少两个角色，再一起聊天');return;}
  $('group-name').value='';
  const box=$('group-member-options');box.innerHTML='';
  people.forEach(p=>{
    const label=document.createElement('label');label.className='member-option';
    const check=document.createElement('input');check.type='checkbox';check.value=p.persona;
    const name=document.createElement('span');name.textContent=p.name;
    label.appendChild(check);label.appendChild(name);box.appendChild(label);
  });
  $('dialog-group').classList.remove('hidden');$('group-title').focus({preventScroll:true});
}

async function createGroup() {
  const button=$('group-save');button.disabled=true;
  try {
    const persona_ids=Array.from($('group-member-options').querySelectorAll('input:checked')).map(el=>el.value);
    const group=await api('/api/groups',{method:'POST',body:JSON.stringify({name:$('group-name').value.trim(),persona_ids})});
    S.convsRequest=(S.convsRequest || 0)+1;
    conversationCache.put(cacheOwner(),`/api/groups/${group.id}`,{group});
    $('dialog-group').classList.add('hidden');await openGroup(group.id);loadConvs();
  } catch(error){toast(error.message);}
  finally{button.disabled=false;}
}

const composerDrafts=new Map();
function stashComposerDraft() {
  if(S.user)composerDrafts.set(base(),{text:$('input').value,quote:S.quote,mentions:S.mentions.map(m=>({...m}))});
}
function restoreComposerDraft() {
  const draft=composerDrafts.get(base());
  $('input').value=draft?.text || '';S.inputBefore=$('input').value;
  S.quote=draft?.quote || null;S.mentions=draft?.mentions?.map(m=>({...m})) || [];renderComposerQuote();
  $('input').style.height='auto';
  mediaComposer.setScope(S.account?.user_id || S.user,base());
}
function displayMessage(message){
  const text=message?.display_content ?? message?.content ?? '';
  return text || (message?.attachments || message?.media_drafts || []).map(a=>a.kind==='audio'?'[语音]':'[图片]').join(' ');
}
function quoteLabel(message) { return message.role==='user' ? '我' : (message.sender_name || (message.sender_id && personaName(S.user,message.sender_id)) || S.personaTitle || '对方'); }
function renderComposerQuote() {
  const box=$('composer-quote');box.classList.toggle('hidden',!S.quote);
  $('composer-quote-text').textContent=S.quote ? quoteLabel(S.quote)+'：'+S.quote.content : '';
}
function clearComposerContext() {
  S.quote=null;S.mentions=[];mentionDeletion=null;S.inputBefore=$('input').value;
  renderComposerQuote();closeMessageActions();closeMentionPicker(false);
}
function selectQuote(message) {
  S.quote={id:message.id,content:displayMessage(message),role:message.role,sender_id:message.sender_id,sender_name:message.sender_name};
  renderComposerQuote();closeMessageActions();$('input').focus();
  if(wasAtBottom)requestAnimationFrame(()=>anchorBottom());
}

let messageActionTarget=null,messageActionEl=null,messageSelectedText='';
let activePressCancel=null;
function closeMessageActions() {
  $('message-actions').classList.add('hidden');
  const selection=window.getSelection?.(),body=messageActionEl?.querySelector('.body');
  if(selection && body?.contains(selection.anchorNode))selection.removeAllRanges();
  messageActionEl?.classList.remove('message-selected');messageActionEl=null;messageActionTarget=null;messageSelectedText='';
}
function positionMessageActions(x=20,y=80) {
  const menu=$('message-actions'),rect=menu.getBoundingClientRect(),viewport=window.visualViewport;
  const width=viewport?.width || window.innerWidth || 390,top=viewport?.offsetTop || 0,height=viewport?.height || window.innerHeight || 700;
  const bubble=messageActionEl?.getBoundingClientRect();
  if(bubble){x=bubble.left+bubble.width/2-rect.width/2;y=bubble.top-rect.height-12;if(y<top+8)y=bubble.bottom+12;}
  menu.style.left=Math.max(8,Math.min(x,width-rect.width-8))+'px';
  menu.style.top=Math.max(top+8,Math.min(y,top+height-rect.height-8))+'px';
}
function openMessageActions(message,x,y,element=null,keyboard=false) {
  if(!Number.isSafeInteger(message.id) || message.localOnly || message.pending)return;
  message={...message,...S.messages.find(m=>m.id===message.id)};
  closeMessageActions();messageActionTarget=message;
  messageActionEl=element || Array.from($('chat').querySelectorAll('.msg[data-id]')).find(el=>el.dataset.id===String(message.id));
  if(document.activeElement===$('input'))$('input').blur();
  messageActionEl?.classList.add('message-selected');
  if(messageActionEl)messageActionEl.dataset.voicePressUntil=String(Date.now()+700);
  const body=messageActionEl?.querySelector('.body'),selection=window.getSelection?.();
  const voiceOnly=messageActionEl?.classList.contains('voice-only');
  messageSelectedText=(voiceOnly ? mediaComposer.transcriptText(messageActionEl) : body?.innerText) || displayMessage(message);
  if(body && !voiceOnly && selection && document.createRange){const range=document.createRange();range.selectNodeContents(body);selection.removeAllRanges();selection.addRange(range);}
  const mention=$('message-mention-action');
  mention.classList.toggle('hidden',!S.group || message.role!=='assistant' || !S.group.members?.some(m=>m.persona_id===message.sender_id));
  const voice=mediaComposer.voiceAction(message,messageActionEl),speak=$('message-voice-action');
  speak.classList.toggle('hidden',!voice);speak.disabled=!!voice?.disabled;speak.querySelector('span').textContent=voice?.label || '听语音';
  const transcript=$('message-transcript-action');transcript.classList.toggle('hidden',!mediaComposer.canTranscribe(messageActionEl));
  transcript.querySelector('span').textContent=mediaComposer.transcriptShown(messageActionEl)?'收起文字':'转文字';
  $('message-voice-error-action').classList.toggle('hidden',!mediaComposer.speechState(message)?.error);
  const menu=$('message-actions');menu.classList.remove('hidden');
  menu.style.setProperty('--menu-columns',Math.min(4,Array.from(menu.children).filter(el=>!el.classList.contains('hidden')).length));
  positionMessageActions(x,y);
  if(keyboard)$('message-copy-action').focus({preventScroll:true});
}
function bindMessageActions(el,message) {
  el.tabIndex=0;el.setAttribute?.('aria-label',(message.role==='user'?'我的消息':'角色消息')+'，长按或按菜单键操作');
  let timer=null,start=null;
  const cancel=()=>{clearTimeout(timer);timer=null;if(activePressCancel===cancel)activePressCancel=null;};
  el.addEventListener('pointerdown',event=>{
    if(event.button!==0 || event.target.closest?.('button:not(.voice-bubble),a,input'))return;
    if(messageActionEl===el)return; // Keep the native text selection handles usable.
    activePressCancel?.();activePressCancel=cancel;
    start={x:event.clientX,y:event.clientY};
    timer=setTimeout(()=>{timer=null;openMessageActions(message,start.x,start.y,el);},480);
  });
  el.addEventListener('pointermove',event=>{if(start && Math.hypot(event.clientX-start.x,event.clientY-start.y)>8)cancel();});
  el.addEventListener('pointerup',()=>{if(messageActionEl===el)el.dataset.voicePressUntil=String(Date.now()+700);});
  for(const event of ['pointerup','pointercancel','pointerleave'])el.addEventListener(event,cancel);
  el.addEventListener('contextmenu',event=>{event.preventDefault();cancel();if(messageActionEl!==el)openMessageActions(message,event.clientX,event.clientY,el);});
  el.addEventListener('keydown',event=>{
    if(event.key==='ContextMenu' || (event.shiftKey && event.key==='F10')){
      event.preventDefault();const rect=el.getBoundingClientRect();openMessageActions(message,rect.left,rect.top,el,true);
    }
  });
}
async function copyMessage() {
  const message=messageActionTarget;if(!message)return;
  const selection=window.getSelection?.(),body=messageActionEl?.querySelector('.body');
  const text=selection && !selection.isCollapsed && body?.contains(selection.anchorNode) && body.contains(selection.focusNode) ? selection.toString() : messageSelectedText || displayMessage(message);
  try {
    if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
    else {
      const field=document.createElement('textarea');field.value=message.content;
      field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.value=text;field.select();
      const ok=document.execCommand('copy');field.remove();if(!ok)throw new Error('copy');
    }
    toast('已复制');
  } catch(_){toast('复制失败，请稍后重试');}
  finally{closeMessageActions();}
}

let mentionRange=null,mentionDeletion=null,mentionState=null;
function updateMentions(next, edit=null) {
  const prev=S.inputBefore || '';let left=0,right=0;
  while(left<prev.length && left<next.length && prev[left]===next[left])left++;
  while(right<prev.length-left && right<next.length-left && prev[prev.length-right-1]===next[next.length-right-1])right++;
  if(edit)left=edit.start;
  const oldEnd=edit ? edit.end : prev.length-right,delta=next.length-prev.length;
  S.mentions=S.mentions.flatMap(m=>m.end<=left ? [m] : m.start>=oldEnd ? [{...m,start:m.start+delta,end:m.end+delta}] : [])
    .filter(m=>next.slice(m.start,m.end)==='@'+memberName(m.persona_id) && !/[\p{L}\p{N}_]/u.test(next[m.end] || ''));
  S.inputBefore=next;
}
function mentionInput(event) {
  const input=$('input');const prev=S.inputBefore || '';
  // Some mobile keyboards deliver a non-cancelable beforeinput. Expand the
  // resulting deletion here as well, so a mention cannot be left half removed.
  if(S.group && event.inputType?.startsWith('delete')){
    let start=0,end=prev.length,tail=input.value.length;
    while(start<end && start<tail && prev[start]===input.value[start])start++;
    while(end>start && tail>start && prev[end-1]===input.value[tail-1]){end--;tail--;}
    if(mentionDeletion?.prev===prev){start=mentionDeletion.start;end=mentionDeletion.end;}
    if(tail===start || mentionDeletion?.prev===prev)deleteMentionRange(start,end,false);
  }
  mentionDeletion=null;
  updateMentions(input.value);
  const cursor=input.selectionStart;
  if(S.group && !event.isComposing && !event.inputType?.startsWith('delete') && input.value[cursor-1]==='@' && input.value!==prev){
    mentionRange={start:cursor-1,end:cursor};openMentionPicker();
  }
}
function deleteMentionRange(start,end,notify=true) {
  const input=$('input'),prev=S.inputBefore || '';
  const tokens=S.mentions.map(m=>({...m,end:m.end+(prev[m.end]===' ' ? 1 : 0)}));
  const touched=tokens.filter(m=>start<m.end && end>m.start);
  if(!touched.length)return false;
  start=Math.min(start,...touched.map(m=>m.start));end=Math.max(end,...touched.map(m=>m.end));
  const next=prev.slice(0,start)+prev.slice(end);
  updateMentions(next,{start,end});input.value=next;input.setSelectionRange(start,start);
  if(notify)input.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
}
function mentionBeforeInput(event) {
  mentionDeletion=null;
  if(!S.group || !event.inputType?.startsWith('delete') || event.isComposing)return;
  const input=$('input');let start=input.selectionStart,end=input.selectionEnd;
  if(start===end){
    if(event.inputType==='deleteContentBackward')start=Math.max(0,start-1);
    else if(event.inputType==='deleteContentForward')end++;
    else return;
  }
  if(!event.cancelable){mentionDeletion={prev:input.value,start,end};return;}
  if(deleteMentionRange(start,end))event.preventDefault();
}
function openMentionPicker() {
  if(!S.group)return;
  const range=mentionRange;
  if(mentionState)closeMentionPicker(false);
  mentionRange=range;
  // An input event can precede the queued viewport frame after iOS resumes.
  // Snapshot the current keyboard height, not the last background layout.
  syncViewport();
  const input=$('input'),id=S.group.id,actor=S.account?.csrf_token;
  const state=mentionState={scope:base(),phase:'opening',multi:false,selected:new Set(),
    text:input.value,follow:wasAtBottom,keyboardWasOpen:S.kbOpen,restingHeight:S.viewportH || window.innerHeight};
  const heightValue=($('app').getBoundingClientRect().height || S.appH || window.innerHeight)+'px';
  document.documentElement.style.setProperty('--app-h',heightValue);S.viewportHeightValue=heightValue;
  keyboardStickUntil=0;chatScrollEpoch++;
  const sheet=$('mention-sheet');sheet.classList.remove('hidden','is-closing');sheet.classList.add('is-opening');
  $('mention-search').value='';renderMentionMembers();
  input.blur();syncViewport();settleMentionTransition();
  state.fallback=setTimeout(()=>finishMentionTransition(state),650);
  api(`/api/groups/${id}`).then(group=>{
    if(mentionState===state && S.group?.id===id && actor===S.account?.csrf_token){S.group=group;renderMentionMembers();}
  }).catch(()=>{});
}
function closeMentionPicker(focus=true) {
  mentionRange=null;
  const state=mentionState;
  if(!state){$('mention-sheet').classList.add('hidden');return;}
  clearTimeout(state.timer);clearTimeout(state.fallback);
  if(!focus || state.scope!==base()){
    mentionState=null;$('mention-sheet').classList.add('hidden');$('mention-sheet').classList.remove('is-opening','is-closing');
    queueViewportSync();return;
  }
  state.phase='closing';state.closedAt=Date.now();
  $('mention-sheet').classList.remove('is-opening');$('mention-sheet').classList.add('is-closing');
  // Focus must stay inside the user's tap for iOS to reopen its keyboard.
  $('input').focus({preventScroll:true});settleMentionTransition();
  state.fallback=setTimeout(()=>finishMentionTransition(state),650);
}
function settleMentionTransition() {
  const state=mentionState;
  if(!state || state.phase==='open')return;
  clearTimeout(state.timer);
  state.timer=setTimeout(()=>{
    if(mentionState!==state)return;
    const height=window.visualViewport?.height || window.innerHeight;
    if(state.keyboardWasOpen){
      const open=state.restingHeight-height>120;
      if(state.phase==='opening' && open || state.phase==='closing' && !open)return;
    }
    finishMentionTransition(state);
  },100);
}
function finishMentionTransition(state) {
  if(mentionState!==state)return;
  clearTimeout(state.timer);clearTimeout(state.fallback);
  if(state.phase==='opening'){
    state.phase='open';$('mention-sheet').classList.remove('is-opening');
    // No search autofocus: the keyboard first goes away, then the sheet opens.
    $('mention-sheet').focus({preventScroll:true});
    return;
  }
  if(state.phase!=='closing')return;
  if(Date.now()-state.closedAt<160){state.timer=setTimeout(()=>finishMentionTransition(state),160-(Date.now()-state.closedAt));return;}
  mentionState=null;$('mention-sheet').classList.add('hidden');$('mention-sheet').classList.remove('is-closing');
  wasAtBottom=state.follow;syncViewport();
  if(state.follow)anchorBottom();
}
function renderMentionMembers() {
  const box=$('mention-members');box.innerHTML='';
  const state=mentionState;
  if(!state)return;
  const multiple=$('mention-multi');multiple.textContent=state.multi ? `完成(${state.selected.size})` : '多选';
  multiple.disabled=state.multi && !state.selected.size;
  multiple.setAttribute('aria-label',state.multi ? `完成选择，已选${state.selected.size}位` : '多选成员');
  const query=$('mention-search').value.toLowerCase();
  const members=(S.group?.members || []).filter(m=>(m.name || memberName(m.persona_id)).toLowerCase().includes(query));
  const add=(name,id,all=false)=>{
    const button=document.createElement('button');button.type='button';button.className='mention-member'+(all?' mention-all':'');
    button.setAttribute('aria-label',name);
    const label=document.createElement('span');label.textContent=name;button.appendChild(label);
    if(state.multi){
      const selected=all ? S.group.members.every(m=>state.selected.has(m.persona_id)) : state.selected.has(id);
      button.setAttribute('aria-pressed',String(selected));
      const check=document.createElement('i');check.className='mention-check'+(selected?' is-checked':'');check.setAttribute('aria-hidden','true');button.appendChild(check);
    }
    button.onclick=()=>{
      const ids=all ? S.group.members.map(m=>m.persona_id) : [id];
      if(!state.multi){pickMentions(ids);return;}
      const remove=ids.every(p=>state.selected.has(p));
      ids.forEach(p=>remove ? state.selected.delete(p) : state.selected.add(p));renderMentionMembers();
    };
    box.appendChild(button);
  };
  if(!query && S.group?.members?.length)add('全部成员',null,true);
  for(const member of members){
    add(member.name || memberName(member.persona_id),member.persona_id);
  }
  if(!members.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='没有匹配的成员';box.appendChild(empty);}
}
function pickMention(persona) {
  pickMentions([persona]);
}
function pickMentions(personas) {
  if(!mentionRange || !S.group)return;
  const input=$('input'),range=mentionRange;
  if(mentionState && (mentionState.scope!==base() || mentionState.text!==input.value)){closeMentionPicker(false);return;}
  const existing=new Set(S.mentions.filter(m=>m.end<=range.start || m.start>=range.end).map(m=>m.persona_id));
  const ids=[...new Set(personas)].filter(p=>!existing.has(p) && S.group.members?.some(m=>m.persona_id===p));
  if(existing.size+ids.length>8){toast('一次最多 @ 八位角色');return;}
  const prefix=range.space && range.start && !/\s/u.test(input.value[range.start-1]) ? ' ' : '';
  const inserted=prefix+ids.map(p=>'@'+memberName(p)+' ').join('');
  const next=input.value.slice(0,range.start)+inserted+input.value.slice(range.end);
  updateMentions(next,{start:range.start,end:range.end});input.value=next;
  let cursor=range.start+prefix.length;
  for(const persona of ids){S.mentions.push({persona_id:persona,start:cursor,end:cursor+memberName(persona).length+1});cursor+=memberName(persona).length+2;}
  S.mentions.sort((a,b)=>a.start-b.start);
  input.setSelectionRange(range.start+inserted.length,range.start+inserted.length);
  if(mentionState)closeMentionPicker();else{mentionRange=null;input.focus({preventScroll:true});}
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
function insertMentionShortcut(personas) {
  if(!S.group || S.locating)return;
  const input=$('input');
  mentionRange={start:input.selectionStart ?? input.value.length,end:input.selectionEnd ?? input.value.length,space:true};
  pickMentions(personas);
}
function sendMentions(text) {
  return S.group ? S.mentions.map(m=>({persona_id:m.persona_id,start:Array.from(text.slice(0,m.start)).length,end:Array.from(text.slice(0,m.end)).length})) : [];
}

/* ---------- 日历（按日期回溯） ---------- */

/** 一次加载几个月的日历 */
const CAL_SPAN = 3;

async function openCalendar(user, persona) {
  S.calUser = user; S.calPersona = persona;
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  S.calDates = {};
  S.calMonths = [];
  // 先给前面几个月，这样一打开就能往上滑
  for (let i = CAL_SPAN; i >= 1; i--) S.calMonths.push(monthShift(cur, -i));
  S.calMonths.push(cur);
  S.calCurMonth = cur;
  S.calLoading = false;
  $('calendar-panel').classList.remove('hidden');
  const scroll = $('cal-scroll');
  scroll.innerHTML = '';
  try {
    const dates = await api(`/api/persona/${enc(user)}/${enc(persona)}/dates`);
    dates.forEach((d) => { S.calDates[d.date] = d; });
  } catch (e) { /* ignore */ }
  renderCalendar();
  // 打开时停在本月（而不是最底下，本月是最后一块，停最底会把它切一半）
  const curBlock = scroll.querySelector(`.cal-month[data-month="${S.calCurMonth}"]`);
  if (curBlock) scroll.scrollTop = curBlock.offsetTop;
  updateCalTitle();
}

function closeCalendar() {
  $('calendar-panel').classList.add('hidden');
}

/** 月份偏移：'2026-10' 加 -1 -> '2026-09' */
function monthShift(key, delta) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 渲染所有已加载的月份（越往上越早，可以一直往上滑） */
function renderCalendar() {
  const scroll = $('cal-scroll');
  scroll.innerHTML = S.calMonths.map(monthHtml).join('');
  scroll.querySelectorAll('.cal-day.has').forEach((el) => {
    el.onclick = async () => {
      const info = S.calDates[el.dataset.date];
      const date = el.dataset.date;
      closeCalendar();
      const user=S.calUser,persona=S.calPersona;
      const switching=switchTarget(user,persona,{skipHistory:true});
      showView('chat');
      const jump=jumpToDate(date,info && info.first_id);
      await Promise.all([switching,jump]);
    };
  });
}

/** 某个月的格子 */
function monthHtml(key) {
  const [y, m] = key.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const lead = new Date(y, m - 1, 1).getDay();
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let html = `<div class="cal-month" data-month="${key}">`
    + `<div class="cal-month-title">${y}年${m}月</div>`
    + '<div class="cal-week"><span>日</span><span>一</span><span>二</span><span>三</span>'
    + '<span>四</span><span>五</span><span>六</span></div><div class="cal-days">';
  for (let i = 0; i < lead; i++) html += '<div class="cal-day empty"></div>';
  for (let d = 1; d <= days; d++) {
    const dk = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const has = !!S.calDates[dk];
    const cls = ['cal-day', has ? 'has' : 'empty'];
    const isToday = dk === todayKey;
    if (isToday) cls.push('today');
    // 今天的数字包一层 span（圆形用 span 画，才不会被网格拉变形）
    const inner = isToday ? `<span>${d}</span>` : String(d);
    html += `<div class="${cls.join(' ')}"${has ? ` data-date="${dk}"` : ''}>${inner}</div>`;
  }
  return html + '</div></div>';
}

/** 滑到顶就加载更早的月份 */
function loadOlderMonths() {
  if (S.calLoading || !S.calMonths.length) return;
  S.calLoading = true;
  const scroll = $('cal-scroll');
  const prevH = scroll.scrollHeight;
  const prevTop = scroll.scrollTop;
  const first = S.calMonths[0];
  const added = [];
  for (let i = CAL_SPAN; i >= 1; i--) added.push(monthShift(first, -i));
  S.calMonths = added.concat(S.calMonths);
  renderCalendar();
  // 顶部插了内容，滚动位置要补偿，不然会跳
  scroll.scrollTop = prevTop + (scroll.scrollHeight - prevH);
  S.calLoading = false;
}

/** 标题跟着当前看到的月份走 */
function updateCalTitle() {
  const scroll = $('cal-scroll');
  const box = scroll.getBoundingClientRect();
  const mid = box.top + box.height / 2;   // 用视口中间判断，比"最上面那个"更符合直觉
  let cur = null;
  scroll.querySelectorAll('.cal-month').forEach((m) => {
    if (cur === null && m.getBoundingClientRect().bottom > mid) cur = m.dataset.month;
  });
  if (!cur) cur = S.calMonths[0] || '';
  const [y, m] = cur.split('-').map(Number);
  $('cal-title').textContent = `${y}年${m}月`;
  $('btn-cal-today').classList.toggle('hidden', cur === S.calCurMonth);
  const inMonth = Object.keys(S.calDates).filter((k) => k.startsWith(cur));
  const msgs = inMonth.reduce((a, k) => a + (S.calDates[k].count || 0), 0);
  $('cal-foot').textContent = inMonth.length
    ? `${m}月有 ${inMonth.length} 天聊过天，共 ${msgs} 条消息`
    : `${m}月还没有聊天记录`;
}

/**
 * 只加载目标附近的两页，后续随滚动分页，避免拉取整段历史。
 */
async function loadAround(firstId) {
  const scope=base();
  // 注意：before_id 是**排他**的（id < X），所以要传 firstId + 1
  // 才能把目标消息本身也包含进来（否则定位不到它）
  const [older,newer]=await Promise.all([
    api(`${scope}/history?before_id=${firstId + 1}&limit=${PAGE}`),
    api(`${scope}/history?after_id=${firstId}&limit=${PAGE}`),
  ]);
  return { older, newer };
}

/* ---------- 角色资料 ---------- */

async function openProfile(user, persona) {
  const request=S.profileRequest=(S.profileRequest || 0)+1;
  const actor=S.account?.csrf_token,owner=cacheOwner(),scope=personaScope(user,persona);
  S.profilePersona = { user, persona };
  // 记住来路：返回时回原处。通讯录点开的就回通讯录，聊天页点开的就回聊天页——
  // 打开资料页不改变当前聊天角色（那是 openChat 的事），所以固定回聊天页会串台。
  if(S.view!=='profile')S.profileFrom = S.view;
  showView('profile');
  renderProfile(user,persona,S.summaries[pkey(user,persona)] || conversationCache.peek(owner,scope)?.info);
  const current=()=>actor===S.account?.csrf_token && request===S.profileRequest && S.profilePersona?.user===user && S.profilePersona.persona===persona;
  let fresh=false;
  conversationCache.get(owner,scope).then(cached=>{if(current() && !fresh && cached?.info)updateProfileInfo(persona,cached.info);});
  try {
    const info = await api(scope);
    if(!current())return;
    fresh=true;updateProfileInfo(persona,rememberPersona(user,persona,info));
  } catch (e) {
    if(current() && [403,404].includes(e.status)){
      conversationCache.remove(owner,scope);delete S.summaries[pkey(user,persona)];
      S.profilePersona=null;$('profile-body').innerHTML='';showView('contacts');toast('该角色已不可用');
    }
  }
}

function updateProfileInfo(persona, info) {
  const known = S.summaries[pkey(S.profilePersona?.user,persona)];
  if ((known?.definition_revision || 0) > (info.definition_revision || 0)) info = known;
  const field=id=>$('profile-body').querySelector('#'+id);
  if(!field('profile-name'))return;
  const name=info.persona_basics?.name || personaName(S.profilePersona?.user,persona),tag=info.persona_basics?.tag || info.persona_basics?.description || '';
  field('profile-name').textContent=name;field('profile-initial').textContent=name.slice(0,1);
  field('profile-tag').textContent=tag;field('profile-tag').classList.toggle('hidden',!tag);
  for(const name of ['message_count','note_count','session_count'])field('profile-'+name).textContent=info[name] ?? '—';
  field('profile-memory-count').textContent=info.note_count==null ? '' : info.note_count+' 条 ';
}

function renderProfile(user, persona, info) {
  const body = $('profile-body');
  if (!body) return;
  const basics = (info && info.persona_basics) || {};
  const name = basics.name || personaName(user,persona);
  const tag = basics.tag || basics.description || '';
  body.innerHTML = `
    <div class="profile-hero">
      <div id="profile-initial" class="ava ava-xl ${avaClass(persona)}">${esc(name.slice(0, 1))}</div>
      <div class="profile-name" id="profile-name">${esc(name)}</div>
      <div id="profile-tag" class="profile-sub ${tag ? '' : 'hidden'}">${esc(tag)}</div>
    </div>
    <div class="stats">
      <div><div class="stat-num" id="profile-message_count">${info?.message_count ?? '—'}</div><div class="stat-label">条消息</div></div>
      <div><div class="stat-num" id="profile-note_count">${info?.note_count ?? '—'}</div><div class="stat-label">条记忆</div></div>
      <div><div class="stat-num" id="profile-session_count">${info?.session_count ?? '—'}</div><div class="stat-label">次记录</div></div>
    </div>
    <div class="group">
      <div class="row" id="row-chat"><span>继续聊天</span><span class="row-val">现在就开始 <span class="chev">›</span></span></div>
      <div class="row" id="row-edit-persona"><span>修改设定</span><span class="row-val"><span class="chev">›</span></span></div>
      <div class="row" id="row-memory"><span>TA 的记忆</span><span class="row-val"><span id="profile-memory-count">${info?.note_count==null ? '' : info.note_count+' 条 '}</span><span class="chev">›</span></span></div>
      <div class="row" id="row-dates"><span>聊天记录</span><span class="row-val">按日期回溯 <span class="chev">›</span></span></div>
      <div class="row"><span>置顶聊天</span><label class="switch-row switch-inline"><input type="checkbox" id="profile-pin" role="switch" aria-label="置顶聊天"><i class="switch" aria-hidden="true"></i></label></div>
      <div class="row"><span>主动联系</span><label class="switch-row switch-inline"><input type="checkbox" id="btn-proactive" role="switch" aria-label="主动联系" aria-busy="true" disabled><i class="switch" aria-hidden="true"></i></label></div>
      <div class="row"><span>语音回复<small class="voice-setting-hint" id="voice-setting-hint">新回复自动合成，点击播放</small></span><label class="switch-row switch-inline"><input type="checkbox" id="profile-voice" role="switch" aria-label="语音回复" disabled><i class="switch" aria-hidden="true"></i></label></div>
      <button class="row voice-choice-row" id="profile-voice-choice" type="button" disabled><span>角色音色</span><span class="row-val"><span id="profile-voice-name">加载中…</span><span class="chev" aria-hidden="true">›</span></span></button>
      ${S.debug ? '<div class="row" id="row-relation"><span>后台记忆</span><span class="row-val">任务状态 <span class="chev">›</span></span></div>' : ''}
    </div>
    <div class="dlg-danger">
      <button class="dlg-danger-btn" id="btn-persona-delete">删除角色</button>
    </div>
  `;
  const q = (id) => body.querySelector('#' + id);
  q('row-chat').onclick = () => openChat(user, persona);
  q('row-edit-persona').onclick = () => openEditPersona(user, persona);
  q('row-memory').onclick = () => openMemory(user, persona);
  q('row-dates').onclick = () => openCalendar(user, persona);
  const maintenance = q('row-relation');
  if (S.debug && maintenance) maintenance.onclick = () => openRelation(user, persona);
  q('btn-persona-delete').onclick = () => deletePersona(user, persona);
  bindPin(q('profile-pin'),user,persona);
  bindVoiceSetting(q('profile-voice'),q('voice-setting-hint'),q('profile-voice-choice'),q('profile-voice-name'),user,persona);
  const initiative=q('btn-proactive');
  if (initiative) {
    const owner=cacheOwner(),actor=S.account?.csrf_token;
    const scope=personaScope(user,persona),request=S.profileRequest;
    const current=()=>actor===S.account?.csrf_token && request===S.profileRequest && S.profilePersona?.user===user && S.profilePersona.persona===persona;
    const path=`/api/persona/${enc(user)}/${enc(persona)}/proactive`;
    const cached=conversationCache.peek(owner,scope)?.proactive;
    if(cached)initiative.checked=!!cached.enabled;
    api(path).then(state=>{
      if(!current())return;
      conversationCache.put(owner,scope,{proactive:state});
      let enabled=state.enabled;
      initiative.checked=enabled;initiative.disabled=false;initiative.setAttribute('aria-busy','false');
      initiative.onclick=async()=>{
        initiative.checked=enabled;initiative.disabled=true;initiative.setAttribute('aria-busy','true');
        try {
          const next=await api(path,{method:'PUT',body:JSON.stringify({enabled:!enabled})});
          enabled=next.enabled;
          if(current())conversationCache.put(owner,scope,{proactive:next});
          toast(enabled?'已允许 TA 在白天主动联系，每天最多一次':'已关闭主动联系');
        } catch(error) {toast(error.message||'设置失败');}
        finally {initiative.checked=enabled;initiative.disabled=false;initiative.setAttribute('aria-busy','false');}
      };
    }).catch(()=>{initiative.title='主动联系设置暂不可用';initiative.setAttribute('aria-busy','false');});
  }
}

function bindVoiceSetting(toggle,hint,choice,name,user,persona){
  const actor=S.account?.csrf_token,request=S.profileRequest,path=personaScope(user,persona)+'/voice';
  const current=()=>actor===S.account?.csrf_token && request===S.profileRequest && toggle.isConnected;
  let saved=null;
  function apply(state){
    if(!current())return;saved=state;toggle.checked=state.enabled;toggle.disabled=!state.enabled && (!state.configured || !state.voice_available);
    hint.textContent=!state.voice_available?'请重新选择角色音色':state.configured?'新回复自动合成，点击播放':'语音服务暂未开启，可先选择音色';
    name.textContent=state.voice_name;choice.disabled=!state.voices?.length;
  }
  async function save(payload){
    toggle.disabled=true;choice.disabled=true;
    try{
      const next=await api(path,{method:'PUT',body:JSON.stringify(payload)});
      if(!current())return;apply(next);
      toast('voice_id' in payload?'音色已更新，已保存的语音保留原音色':next.enabled?'已开启，此后新回复会自动生成语音':'已关闭自动语音，可对单条回复点“听语音”');
    }catch(error){if(current()){if(saved)apply(saved);throw error;}}
  }
  toggle.onchange=()=>save({enabled:toggle.checked}).catch(error=>toast(error.message || '设置失败'));
  choice.onclick=()=>{if(saved)voicePicker.open({voices:saved.voices,selected:saved.voice_id,current,
    onSelect:async id=>{if(id!==saved.voice_id)await save({voice_id:id});}});};
  api(path).then(apply).catch(()=>{if(current()){hint.textContent='语音设置暂不可用';name.textContent='暂不可用';}});
}

/* ---------- 后台记忆任务（仅调试入口） ---------- */
async function openRelation(user, persona) {
  if (!S.debug) return;
  S.relationPersona = { user, persona };
  showView('relation');
  const body = $('relation-body');
  if (!body) return;
  body.innerHTML = '<div class="empty">载入中…</div>';
  let info = null;
  try {
    info = await api(`/api/persona/${enc(user)}/${enc(persona)}`);
    info = rememberPersona(user,persona,info);
  } catch (e) { /* ignore */ }
  renderRelationPage(user, persona, info);
}

/** 只显示后台任务状态，不展示画像、关系摘要或事实引文。 */
function renderRelationPage(user, persona, info) {
  if (!S.debug) return;
  const body = $('relation-body');
  if (!body) return;
  const basics = (info && info.persona_basics) || {};
  const name = basics.name || personaName(user,persona);
  const key = pkey(user, persona);
  // 「记录中」两个来源：本地刚点的 / 服务器说正在记
  const recording = !!S.recording[key] || !!(info && info.recording);
  const lastRec = info && info.last_record_at;
  const meta = (info && info.summary_meta) || {};
  const summaryBusy = ['queued','running'].includes(meta.job_status);
  body.innerHTML = `
    <div class="profile-hero">
      <div class="ava ava-xl ${avaClass(persona)}">${esc(name.slice(0, 1))}</div>
      <div class="profile-name">${esc(name)}</div>
      <div class="profile-sub">后台记忆任务</div>
    </div>
    <div class="hint">${meta.current ? '摘要已与事实操作同步。' : meta.document ? '摘要更新期间，对话继续沿用上次成功摘要。' : '尚未生成独立摘要，后台将从事实建立。'}${meta.pending_changes ? ` 尚有 ${meta.pending_changes} 条事实操作待处理。` : ''}</div>
    <div class="group">
      <div class="row"><span>摘要更新</span><span class="row-val"><button class="btn-mini" id="btn-summary-refresh" ${summaryBusy ? 'disabled' : ''}>${summaryBusy ? '更新中…' : meta.job_status === 'failed' ? '重试更新' : meta.legacy ? '从事实生成' : '更新摘要'}</button></span></div>
      ${meta.generated_at ? `<div class="row"><span>摘要更新时间</span><span class="row-val">${esc(fmtTime(meta.generated_at))}</span></div>` : ''}
    </div>
    ${meta.last_error ? `<div class="hint">摘要暂未完成：${esc(taskFailureText(meta.last_error))}${meta.retry_scheduled ? '（已安排重试）' : '（当前快速重试已暂停，可查看后台执行记录）'}</div>` : ''}
    <div class="group">
      <div class="row"><span>上次记录</span>
        <span class="row-val col">
          <span id="last-record-val">${esc(fmtAgo(lastRec))}</span>
          ${lastRec ? `<span class="dim-sm">${esc(fmtTime(lastRec))}</span>` : ''}
        </span></div>
      <div class="row"><span>手动记一次</span>
        <span class="row-val"><span class="btn-mini${recording ? ' is-busy' : ''}" id="btn-record-now">${recording ? '记录中…' : '记一次'}</span></span></div>
    </div>
    ${info && info.memory_meta && info.memory_meta.last_error ? `<div class="hint">记一次未完成：${esc(taskFailureText(info.memory_meta.last_error))}${info.memory_meta.retry_at ? '（已安排重试）' : '（当前快速重试已暂停）'}</div>` : ''}
    <div class="hint">${S.automaticMemory ? '对话积累一定内容或满足空闲条件后，会自动记下值得保留的事。' : '自动记录已关闭。'}<br/>想现在记也可以手动触发，记录完这里会自动刷新。</div>
    <button class="btn-mini" id="btn-task-attempts">查看后台执行记录</button><pre id="task-attempts"></pre>
  `;
  const btn = body.querySelector('#btn-record-now');
  if (btn && !recording) btn.onclick = (e) => recordNow(user, persona, e.target);
  const summaryBtn = body.querySelector('#btn-summary-refresh');
  if (summaryBtn && !summaryBusy) summaryBtn.onclick = () => refreshFactSummaries(user,persona);
  const attemptsBtn = body.querySelector('#btn-task-attempts');
  if (S.debug && attemptsBtn) attemptsBtn.onclick = () => loadTaskAttempts(user,persona);
  if (summaryBusy || (meta.stale && (!meta.job_status || meta.retry_scheduled))) watchFactSummaries(user,persona);
}

async function loadTaskAttempts(user,persona) {
  try {
    const records=await api(`/api/persona/${enc(user)}/${enc(persona)}/task-attempts`);
    const target=S.relationPersona;
    if (!S.debug || S.view!=='relation' || !target || target.user!==user || target.persona!==persona) return;
    const box=$('task-attempts');
    if (box) box.textContent=JSON.stringify(records,null,2);
  } catch (e) { toast('读取执行记录失败：'+e.message); }
}

const summaryWatchers = new Set();
async function refreshFactSummaries(user,persona) {
  const key = pkey(user,persona);
  try {
    const result = await api(`/api/persona/${enc(user)}/${enc(persona)}/summaries/refresh`, {method:'POST'});
    toast(result.status === 'unchanged' ? '事实没有变化，摘要已是最新' : '开始更新摘要，你可以继续聊天',2500);
    const info = await api(`/api/persona/${enc(user)}/${enc(persona)}`);
    rememberPersona(user,persona,info); renderRelationIfOpen(user,persona); renderProfileIfOpen(user,persona);
  } catch (e) { toast('摘要更新失败：' + e.message,4000); }
}

async function watchFactSummaries(user,persona) {
  const key = pkey(user,persona);
  if (summaryWatchers.has(key)) return;
  summaryWatchers.add(key);
  try {
    for (let i=0;i<160;i++) {
      await new Promise(resolve => setTimeout(resolve,3000));
      const target = S.relationPersona;
      if (S.view !== 'relation' || !target || target.user !== user || target.persona !== persona || document.visibilityState !== 'visible') return;
      let info;
      try { info = await api(`/api/persona/${enc(user)}/${enc(persona)}`); } catch (_) { continue; }
      if (S.view !== 'relation' || S.relationPersona !== target) return;
      rememberPersona(user,persona,info); renderRelationIfOpen(user,persona); renderProfileIfOpen(user,persona);
      const meta = info.summary_meta || {};
      if (meta.current || (meta.job_status === 'failed' && !meta.retry_scheduled)) return;
    }
  } finally { summaryWatchers.delete(key); }
}

/** 关系状态页当前是开着这个角色的话，就地重画（不跳页、不打断） */
function renderRelationIfOpen(user, persona) {
  const rp = S.relationPersona;
  if (!rp || rp.user !== user || rp.persona !== persona) return;
  if (S.view !== 'relation') return;
  renderRelationPage(user, persona, S.summaries[pkey(user, persona)]);
}

/** 资料页开着这个角色的话，也顺手重画（关系阶段可能变了） */
function renderProfileIfOpen(user, persona) {
  const pp = S.profilePersona;
  if (!pp || pp.user !== user || pp.persona !== persona) return;
  if (S.view !== 'profile') return;
  renderProfile(user, persona, S.summaries[pkey(user, persona)]);
}

/**
 * 手动触发一次记录。
 *
 * **不等**：抽取是一次完整 LLM 调用（几十秒），
 * 所以后端丢到后台跑，这里立刻返回，用户可以继续聊天。
 *
 * 记完之后怎么知道？**服务端会主动推 record_done**（WS）——
 * 所以关系状态页会自己刷新，不用退出重进。
 * 万一 WS 断了，还有 pollRecordDone 兜底。
 */
async function recordNow(user, persona, btn) {
  const key = pkey(user, persona);
  const before = (S.summaries[key] || {}).last_record_at || null;
  if (btn) { btn.textContent = '记录中…'; btn.classList.add('is-busy'); btn.style.pointerEvents = 'none'; }
  S.recording[key] = true;
  S.recordPending = { user, persona, before, key };
  try {
    const res = await api('/api/session/close', {
      method: 'POST',
      body: JSON.stringify({ user_id: user, persona_id: persona }),
    });
    if (res && res.started === false) {
      toast('已经在记录中了', 2500);
      S.recording[key] = false;
      S.recordPending = null;
      restoreRecordBtn(btn);
      return;
    }
    toast('开始记录，你可以继续聊', 2200);
    pollRecordDone(user, persona, before);   // 兜底（WS 正常时它会自己退出）
  } catch (e) {
    toast('记录失败：' + (e.message || ''), 4000);
    S.recording[key] = false;
    S.recordPending = null;
    restoreRecordBtn(btn);
  }
}

function restoreRecordBtn(btn) {
  if (!btn) return;
  btn.textContent = '记一次';
  btn.classList.remove('is-busy');
  btn.style.pointerEvents = '';
}

/**
 * 兜底轮询：WS 没推 record_done（比如断线了）时，靠它发现记录完成。
 *
 * 成功时间变化和 worker 结束之外，还必须确认没有失败/未完成的批次。
 * 判定完成的两个条件：
 *   1. last_record_at 变了 —— 至少一个持久任务已成功提交
 *   2. recording 变回 false —— 抽取真的跑完了
 * 只看 1 会**提前误判**成「记好了」（那时候记忆还没抽出来）。
 */
async function pollRecordDone(user, persona, before, tries = 40) {
  const key = pkey(user, persona);
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    // 已经被 WS 推送处理过了 → 不用管
    if (!S.recordPending || S.recordPending.key !== key) return;
    let info = null;
    let jobs = [];
    try {
      const scope = `/api/persona/${enc(user)}/${enc(persona)}`;
      [info, jobs] = await Promise.all([api(scope), api(`${scope}/memory-jobs`)]);
    } catch (e) { continue; }
    if (!S.recordPending || S.recordPending.key !== key) return;
    const failed = jobs.find(j => j.status === 'failed');
    if (failed && !info.recording) {
      finishRecord(user, persona, info, false);
      toast('记忆整理未完成，可点「记一次」重试：' + (failed.last_error || ''), 5000);
      return;
    }
    if (jobs.some(j => j.status === 'queued' || j.status === 'running')) continue;
    if (info && info.last_record_at && info.last_record_at !== before && !info.recording) {
      finishRecord(user, persona, info, true);
      return;
    }
  }
  // 超时：记录可能还在跑，把按钮恢复
  S.recording[key] = false;
  if (S.recordPending && S.recordPending.key === key) S.recordPending = null;
  renderRelationIfOpen(user, persona);
  restoreRecordBtn($('btn-record-now'));
  toast('记录还没完成，过一会儿再看', 3000);
}

/** 记录完成后的收尾：更新缓存 + 重画关系状态页 + 刷新会话列表 */
function finishRecord(user, persona, info, toastIt) {
  const key = pkey(user, persona);
  S.recording[key] = false;
  if (S.recordPending && S.recordPending.key === key) S.recordPending = null;
  if (info) rememberPersona(user,persona,info);
  renderRelationIfOpen(user, persona);
  renderProfileIfOpen(user, persona);
  restoreRecordBtn($('btn-record-now'));
  if (toastIt) toast('记好了', 2000);
  loadConvs();
}

/* ---------- TA 的记忆 ---------- */

async function openMemory(user, persona) {
  const target = { user, persona };
  S.memoryPersona = target;
  S.memoryAction = null;
  S.memoryNotes = [];
  showView('memory');
  $('memory-title').textContent = personaName(user, persona) + '的记忆';
  const box = $('memory-list');
  box.innerHTML = '<div class="empty">载入中…</div>';
  try {
    const notes = await api(`/api/persona/${enc(user)}/${enc(persona)}/notes?limit=200`);
    if (S.memoryPersona !== target) return;
    S.memoryNotes = notes;
  } catch (e) {
    if (S.memoryPersona !== target) return;
    S.memoryNotes = [];
  }
  renderMemory();
}

function renderMemory() {
  const notes = S.memoryNotes || [];
  const chips = $('memory-filters');
  const box = $('memory-list');
  if (!chips || !box) return;
  const counts = {};
  notes.forEach((n) => { counts[n.kind] = (counts[n.kind] || 0) + 1; });
  const types = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  chips.innerHTML = '<button class="chip' + (S.memoryFilter === 'all' ? ' active' : '') + '" data-t="all">全部</button>'
    + types.map((t) => `<button class="chip${S.memoryFilter === t ? ' active' : ''}" data-t="${escAttr(t)}">${t === 'episode' ? '经历' : '事实'} ${counts[t]}</button>`).join('');
  chips.querySelectorAll('.chip').forEach((c) => {
    c.onclick = () => { S.memoryFilter = c.dataset.t; renderMemory(); };
  });
  const filtered = S.memoryFilter === 'all' ? notes : notes.filter((n) => n.kind === S.memoryFilter);
  if (!filtered.length) { box.innerHTML = '<div class="empty">还没有这类记忆</div>'; return; }
  const action = S.memoryAction;
  box.innerHTML = filtered.map((n) => {
    const active = action && action.id === n.id;
    let controls = `<div class="note-actions"><button class="note-edit" data-id="${escAttr(n.id)}" ${action ? 'disabled' : ''}>编辑</button><button class="note-delete" data-id="${escAttr(n.id)}" ${action ? 'disabled' : ''}>删除</button></div>`;
    if (active) {
      const disabled = action.busy ? 'disabled' : '';
      controls = action.kind === 'edit'
        ? `<textarea class="note-editor" data-note-editor aria-label="编辑记忆内容" ${disabled}>${esc(action.draft)}</textarea><div class="note-actions"><button class="note-cancel" ${disabled}>取消</button><button class="note-save" ${disabled}>${action.busy ? '保存中…' : '保存'}</button></div>`
        : `<div class="note-confirm">删除这条记忆？聊天记录会保留。</div><div class="note-actions"><button class="note-cancel" ${disabled}>取消</button><button class="note-save danger" ${disabled}>${action.busy ? '删除中…' : '确认删除'}</button></div>`;
      if (action.error) controls += `<div class="note-error" role="alert">${esc(action.error)}</div>`;
    }
    return `
    <div class="note" data-kind="${escAttr(n.kind)}">
      <div class="note-head"><span class="note-type">${n.kind === 'episode' ? '经历' : '事实'}</span>
      <span class="note-imp">重要度 ${(n.importance || 0).toFixed(2)}</span></div>
      ${active && action.kind === 'edit' ? '' : `<div class="note-content">${esc(n.content)}</div>`}
      ${n.reality === 'shared_fiction' ? '<div class="dim-sm">共同想象</div>' : ''}
        ${(n.source_conversations || []).filter(c=>c.kind==='group').map(c=>`<div class="dim-sm">来自群聊 · ${esc(c.name)}</div>`).join('')}
      <div class="note-bar"><i style="width:${Math.round((n.importance || 0) * 100)}%"></i></div>
      ${controls}
    </div>`;
  }).join('');
  for (const kind of ['edit', 'delete']) box.querySelectorAll('.note-' + kind).forEach(button => {
    button.onclick = () => startMemoryAction(button.dataset.id, kind);
  });
  box.querySelectorAll('.note-cancel').forEach(button => button.onclick = () => { S.memoryAction = null; renderMemory(); });
  box.querySelectorAll('.note-save').forEach(button => button.onclick = saveMemoryAction);
  const editor = box.querySelector('[data-note-editor]');
  if (editor && action) editor.oninput = () => {
    action.draft = editor.value;
    const save = box.querySelector('.note-save');
    if (save) save.disabled = action.busy || !action.draft.trim();
  };
}

function startMemoryAction(id, kind) {
  if (S.memoryAction) return;
  const note = S.memoryNotes.find(note => note.id === id);
  if (!note || !S.memoryPersona) return;
  S.memoryAction = {id, kind, scope:S.memoryPersona, revision:note.revision, draft:note.content, busy:false, error:''};
  renderMemory();
}

async function saveMemoryAction() {
  const action = S.memoryAction;
  if (!action || action.busy) return;
  if (action.kind === 'edit' && !action.draft.trim()) {
    action.error = '记忆内容不能为空'; renderMemory(); return;
  }
  const {user,persona} = action.scope;
  action.busy = true; action.error = ''; renderMemory();
  try {
    const path = `/api/persona/${enc(user)}/${enc(persona)}/notes/${enc(action.id)}`;
    const result = action.kind === 'edit'
      ? await api(path, {method:'PATCH',body:JSON.stringify({content:action.draft.trim(),revision:action.revision})})
      : await api(`${path}?revision=${action.revision}`, {method:'DELETE'});
    if (S.memoryPersona !== action.scope || S.memoryAction !== action) return;
    S.memoryNotes = action.kind === 'edit'
      ? S.memoryNotes.map(note => note.id === action.id ? result : note)
      : S.memoryNotes.filter(note => note.id !== action.id);
    S.memoryAction = null; renderMemory();
    toast(action.kind === 'edit' ? '已保存修改' : '已删除记忆');
    try {
      rememberPersona(user,persona,await api(`/api/persona/${enc(user)}/${enc(persona)}`));
      renderProfileIfOpen(user,persona);
    } catch (_) { /* 稍后重新打开资料时同步计数 */ }
  } catch (error) {
    if (S.memoryPersona !== action.scope || S.memoryAction !== action) return;
    action.busy = false; action.error = error.message; renderMemory();
  }
}

/* ---------- 视口：用 visualViewport 精确跟随「实际可见区域」 ---------- */

/**
 * 为什么不能只用 100dvh：
 * - iOS 键盘弹起时，**布局视口不变，可见视口变小**。
 *   所以固定底部的输入栏会被键盘盖住，中间那块地方全浪费。
 * - Alook 这类浏览器自带工具栏，布局视口也可能大于真实可见区域。
 *
 * 解法：用 visualViewport.height 直接定位 app 的高度。
 * 键盘弹起 → app 缩短 → 输入栏自动升到键盘上方，聊天区占满余下的空间。
 */
function syncViewport() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const standalone = navigator.standalone === true || !!window.matchMedia?.('(display-mode: standalone)').matches;
  const dynamicHeight = standalone && !!window.CSS?.supports('height', '100dvh');

  // Freeze the conversation's height, not iOS focus panning. A resumed keyboard
  // can leave offsetTop nonzero; that offset must unwind as the keyboard closes.
  const visibleHeight=vv?.height || window.innerHeight;
  const layoutHeight=Math.max(mentionState?.restingHeight || 0,window.innerHeight,root.clientHeight || 0);
  const mentionTop=Math.max(0,Math.min(vv?.offsetTop || 0,layoutHeight-visibleHeight));
  root.style.setProperty('--mention-h',(vv?.height || window.innerHeight)+'px');
  root.style.setProperty('--mention-top',mentionTop+'px');
  if(mentionState){
    const topValue=Math.round(mentionTop)+'px';
    if(S.viewportTopValue!==topValue){root.style.setProperty('--vv-top',topValue);S.viewportTopValue=topValue;}
    settleMentionTransition();updateDebug();return;
  }

  if (!vv) {
    // 不支持 visualViewport：退回到布局视口
    root.style.setProperty('--app-h', dynamicHeight ? '100dvh' : window.innerHeight + 'px');
    root.style.setProperty('--vv-top', '0px');
    updateDebug();
    return;
  }

  // 可见视口的底边（client 坐标）
  const vvBottom = Math.round(vv.offsetTop + vv.height);
  const active = document.activeElement;
  const editing = active && (['INPUT','TEXTAREA'].includes(active.tagName) || active.isContentEditable);
  if (!editing && !S.kbOpen) S.viewportH = vv.height;
  const restingHeight = S.viewportH || Math.max(window.innerHeight, root.clientHeight || 0);
  // offsetTop is iOS focus panning, not keyboard height. innerHeight can shrink
  // together with visualViewport, so retain the last unobscured visible height.
  const kb = Math.max(restingHeight, window.innerHeight, root.clientHeight || 0) - vv.height;
  const kbOpen = editing ? kb > 120 : S.kbOpen && restingHeight - vv.height > 120;
  const keepLatest = shouldFollowLatest();
  const wasKeyboardOpen = S.kbOpen;

  const prev = S.appH || 0;
  let h, top;
  if (kbOpen) {
    // 有键盘：app 缩到键盘上方。
    // 底边紧贴可见视口底边，顶边跟随 offsetTop。
    // 这样无论 iOS 是「缩小视口」还是「滚动视口」，app 都不会偏。
    h = Math.max(1, Math.round(vvBottom - vv.offsetTop));
    top = Math.round(vv.offsetTop);
  } else {
    // 没键盘：app 铺满整个 web 视图。
    // 取 max 是防某些浏览器的 vv.height 比布局视口小、直接用它会留白。
    h = Math.round(Math.max(vv.height, window.innerHeight));
    top = Math.max(0, vvBottom - h);
  }

  const heightValue=dynamicHeight && !kbOpen ? '100dvh' : h+'px';
  const topValue=dynamicHeight && !kbOpen ? '0px' : top+'px';
  if(S.viewportHeightValue!==heightValue){root.style.setProperty('--app-h',heightValue);S.viewportHeightValue=heightValue;}
  if(S.viewportTopValue!==topValue){root.style.setProperty('--vv-top',topValue);S.viewportTopValue=topValue;}
  S.appH = h;
  S.kbOpen = kbOpen;

  if (prev && (prev !== h || wasKeyboardOpen !== kbOpen) && keepLatest) anchorBottom();
  if(messageActionTarget)positionMessageActions();

  updateDebug();
}

function queueViewportSync() {
  if(viewportFrame!==null)return;
  viewportFrame=requestAnimationFrame(()=>{viewportFrame=null;syncViewport();});
}

/* ---------- debug 面板（访问页面加 ?debug=1） ---------- */

function updateDebug() {
  if (!S.debug) return;
  const vv = window.visualViewport;
  const app = document.querySelector('.app');
  const rect = app ? app.getBoundingClientRect() : null;
  const dvhTest = (function () {
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;height:100dvh;visibility:hidden';
    document.body.appendChild(d);
    const h = Math.round(d.getBoundingClientRect().height);
    d.remove();
    return h;
  })();
  const vvBottom = vv ? Math.round(vv.offsetTop + vv.height) : null;
  const appBottom = rect ? Math.round(rect.bottom) : null;
  const gap = (vvBottom != null && appBottom != null) ? vvBottom - appBottom : null;
  const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : null;
  const lines = [
    '--- KEY ---',
    'kb           ' + (kb != null ? Math.round(kb) : '-') + (kb > 120 ? '  (键盘开)' : '  (键盘关)'),
    'vv bottom    ' + vvBottom,
    'app bottom   ' + appBottom,
    'GAP          ' + gap + (gap === 0 ? '   OK' : '   <<<< 不对齐!'),
    '--- raw ---',
    'innerHeight  ' + window.innerHeight,
    'innerWidth   ' + window.innerWidth,
    'vv.height    ' + (vv ? Math.round(vv.height) : '-'),
    'vv.offsetTop ' + (vv ? Math.round(vv.offsetTop) : '-'),
    'scrollY      ' + window.scrollY,
    'app height   ' + (rect ? Math.round(rect.height) : '-'),
    'app top      ' + (rect ? Math.round(rect.top) : '-'),
    'screen       ' + window.screen.width + 'x' + window.screen.height,
    '100dvh       ' + dvhTest,
  ];
  const el = $('debug-panel');
  if (el) {
    el.classList.remove('hidden');
    el.textContent = lines.join('\n');
  }
}

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', queueViewportSync);
  window.visualViewport.addEventListener('scroll', queueViewportSync);
}
window.addEventListener('resize', queueViewportSync);
window.addEventListener('orientationchange', () => { S.viewportH = 0; setTimeout(syncViewport, 250); });
window.addEventListener('load', () => setTimeout(syncViewport, 100));
window.addEventListener('pageshow', () => setTimeout(syncViewport, 100));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') setTimeout(syncViewport, 120);
});

/* ---------- 启动 ---------- */

localStorage.removeItem('ce_pin');

function invalidateAccess() {
  const mediaCleanup=mediaComposer.clear();
  closeArchivedActions();
  accessCacheCleanup=Promise.all([mediaCleanup,cacheOwner() ? conversationCache.clear(cacheOwner()) : null]);
  ++usageRequest; usageSnapshot = null;
  $('usage-stats').innerHTML='';$('usage-stats').setAttribute('aria-busy','false');
  $('usage-refresh').disabled=false;$('usage-refresh').textContent='刷新';$('usage-refresh').classList.remove('is-loading');
  closeCreateMenu();
  S.usersRequest=(S.usersRequest || 0)+1;S.convsRequest=(S.convsRequest || 0)+1;
  releaseGroupPresence();
  cancelLocation();S.quoteReturn=null;S.viewMode='live';S.hasNewer=false;
  ++bootRequest;
  S.account = null;
  clearTimeout(S.reconnectTimer);
  stopReplyRecovery();
  const ws = S.ws;
  S.ws = null; S.connected = false; S.user = null; S.persona = null;
  S.group=null;clearComposerContext();$('input').value='';S.inputBefore='';
  S.targetRequest=(S.targetRequest || 0)+1;composerDrafts.clear();
  $('dialog-group').classList.add('hidden');$('group-member-options').innerHTML='';$('group-name').value='';
  $('dialog-group-settings').classList.add('hidden');$('group-settings-members').textContent='';
  if (ws) { try { ws.close(); } catch (_) {} }
  resetSending();
  S.messages = []; S.convs = []; S.users = []; S.memoryNotes = []; S.summaries = {};
  for (const id of ['chat','conv-list','contact-list','profile-body','relation-body','memory-list']) $(id).innerHTML = '';
  closePersonaDialog(true);
  $('login-form').classList.remove('hidden');
  $('password-form').classList.add('hidden');
  $('gate-title').textContent = '登录同行';
  $('gate-avatar').innerHTML = '<img src="/icon.png" alt="同行">';
  $('gate-avatar').classList.remove('ava-s3');
  $('login-password').value = $('password-current').value = $('password-new').value = $('password-confirm').value = '';
  $('gate-hint').textContent = '和熟悉的 TA 继续聊';
  $('gate-error').textContent = '请登录后继续';
  showGate();
  return accessCacheCleanup;
}

function showPasswordForm(required = false) {
  viewRequest++;
  S.passwordFrom=S.view;
  renderAccountAvatar();
  showGate();
  $('login-form').classList.add('hidden');
  $('password-form').classList.remove('hidden');
  $('gate-title').textContent = required ? '设置自己的密码' : '修改密码';
  $('gate-hint').textContent = required ? '首次登录，请更换初始密码' : '修改后，需要在各设备重新登录';
  $('gate-error').textContent = '';
  $('password-current').value = $('password-new').value = $('password-confirm').value = '';
}

function cancelPasswordForm() {
  if(S.account?.must_change_password)return logout();
  if(!S.account){invalidateAccess();return;}
  $('password-current').value=$('password-new').value=$('password-confirm').value='';
  $('gate-error').textContent='';$('password-form').classList.add('hidden');$('login-form').classList.remove('hidden');
  $('gate').classList.add('hidden');$('app').classList.remove('hidden');
  showView(S.passwordFrom || 'me');syncViewport();
}

async function boot() {
  const request = ++bootRequest;
  const navigation=viewRequest;
  try {
    const account = await api('/api/auth/me');
    if (request !== bootRequest) return;
    S.account = account;
    if (account.must_change_password) { showPasswordForm(true); return; }
    const health = await api('/api/health');
    if (request !== bootRequest) return;
    S.automaticMemory = health.auto_memory !== false;
  } catch (e) {
    if (request !== bootRequest) return;
    if (e.status === 401) invalidateAccess();
    else showGate(true);
    return;
  }
  if($('password-form').classList.contains('hidden')){
    $('gate').classList.add('hidden');$('app').classList.remove('hidden');
  }
  await resolveTarget(navigation!==viewRequest);
  if(request!==bootRequest)return;
  mediaComposer.setScope(S.account.user_id,base());
  if (S.debug) {
    $('call-log-link').classList.remove('hidden');
    $('call-log-link').href = `/calls.html?user=${enc(S.user)}${S.group ? "" : "&persona="+enc(S.persona)}`;
    $('call-log-link').onclick = () => {
      $('call-log-link').href = `/calls.html?user=${enc(S.user)}${S.group ? "" : "&persona="+enc(S.persona)}`;
    };
  }
  // 先读设置（show_thinking）再拉历史 —— 并行的话不知道该不该带 think
  if(!S.group && S.persona)await loadSettings();
  if(request!==bootRequest)return;
  loadUsers().then(()=>renderContacts());
  // Opening the shell/list must not wait for the initially selected chat.
  if(S.persona || S.group){
    if($('chat').dataset.scope!==base())resetChatView(true);
    restoreChatWindow();
    if(!S.group)loadPersona();
    loadHistory(true);
  }
  const launch = new URLSearchParams(location.search);
  const launchGroup=Number(launch.get('conversation_id'));
  const initialView = launch.get('open') === 'chat' && (!launch.has('persona') || launch.get('persona') === S.persona)
    && S.users.some(u => u.id === S.user && (u.personas || []).includes(S.persona)) ? 'chat' : 'messages';
  if(navigation===viewRequest){
    showView(initialView);
    if(launch.get('open')==='chat' && Number.isSafeInteger(launchGroup) && launchGroup>0)await openGroup(launchGroup);
  }
  window.CompanionNotifications?.init({api, toast,
    target: () => ({user_id: S.user, persona_id: S.persona || S.users.find(u=>u.id===S.user)?.personas?.[0] || ''}),
    active: () => S.view === 'me' && !$('app').classList.contains('hidden')});
  if(!S.group)connect();
  loadConvs();          // 聊天列表比较慢，放后台拉
}

function showGate(networkError) {
  closeCreateMenu();
  $('gate').classList.remove('hidden');
  $('app').classList.add('hidden');
  $('login-retry').classList.toggle('hidden', !networkError);
  if (networkError) $('gate-error').textContent = '暂时连不上，请检查网络后重试';
}

async function resolveTarget(preserveTarget=false) {
  if(preserveTarget && S.group?.user_id===S.account?.user_id)return;
  const request=bootRequest,actor=S.account?.csrf_token,navigation=S.targetRequest;
  const params = new URLSearchParams(location.search);
  let users = [];
  try { users = await api('/api/users'); } catch (e) { /* ignore */ }
  if(request!==bootRequest || actor!==S.account?.csrf_token || navigation!==S.targetRequest)return;
  if (!users.length) { $('persona-sub').textContent = '库里还没有用户，先跑 setup'; return; }
  const u = S.account.user_id;
  S.users=users;
  const person = users.find((x) => x.id === u) || users[0];
  const wanted = preserveTarget ? S.persona || localStorage.getItem('ce_persona') : params.get('persona') || localStorage.getItem('ce_persona');
  const p = (person.personas || []).includes(wanted) ? wanted : (person.personas[0] || '');
  S.user = u; S.persona = p;
  localStorage.setItem('ce_user', u);
  localStorage.setItem('ce_persona', p);
  const initial = (p || '·').slice(0, 1);
  $('btn-avatar').textContent = initial;
  $('persona-name').textContent = p || '未设置角色';
}

/* ---------- 数据加载 ---------- */

async function loadPersona() {
  try {
    const scope=base(),navigation=S.targetRequest,actor=S.account?.csrf_token;
    let info=await api(scope);
    if(scope!==base() || S.group || navigation!==S.targetRequest || actor!==S.account?.csrf_token)return;
    info=rememberPersona(S.user,S.persona,info);
    S.info = info;
    const basics = S.info.persona_basics || {};
    if (basics.name) {
      S.personaTitle = basics.name;
      $('persona-name').textContent = basics.name;
    }
    $('btn-avatar').textContent = (basics.name || S.persona || '·').slice(0, 1);
  } catch (e) { /* ignore */ }
}

async function loadSettings() {
  try {
    const s = await api(`/api/settings/${encodeURIComponent(S.user)}/${encodeURIComponent(S.persona)}`);
    S.showThinking = s.show_thinking !== false;
    $('toggle-thinking').checked = S.showThinking;
  } catch (e) { /* ignore */ }
}

async function loadHistory(reset, opts) {
  opts=opts || {};
  if(S.locating || S.viewMode!=='live')return;
  const key=JSON.stringify([S.account?.csrf_token,base(),S.targetRequest,S.latestClientMessageId,opts.withThinking ?? S.showThinking]);
  if(historyLoads.has(key))return historyLoads.get(key);
  const promise=fetchHistory(reset,opts);historyLoads.set(key,promise);
  try{return await promise;}finally{if(historyLoads.get(key)===promise)historyLoads.delete(key);}
}

async function fetchHistory(reset, opts) {
  opts = opts || {};
  if(S.locating || S.viewMode!=='live')return;
  const scope = base(), clientId = S.latestClientMessageId;
  const actor=S.account?.csrf_token,navigation=S.targetRequest;
  const current=()=>scope===base() && clientId===S.latestClientMessageId && actor===S.account?.csrf_token
    && navigation===S.targetRequest && request===S.historyRequest && S.viewMode==='live' && !S.locating;
  const request = ++S.historyRequest;
  S.historyLoading=true;S.historyError=false;updateChatSync();
  const box = $('chat');
  let prevH = box.scrollHeight;
  let prevTop = box.scrollTop;
  try {
    // 显式告诉服务端要不要带 think，别依赖服务端自己的设置（两边可能不一致）
    const wantThinking = opts.withThinking !== undefined ? opts.withThinking : S.showThinking;
    const q = new URLSearchParams({ limit: String(PAGE) });
    q.set('include_thinking', wantThinking ? '1' : '0');
    const msgs = await api(`${scope}/history?${q}`);
    if (!current()) return;
    // Capture at response time: cached content may have appeared, and the user
    // may have scrolled while the request was in flight.
    prevH=box.scrollHeight;prevTop=box.scrollTop;
    const keepScroll=opts.keepScroll || !wasAtBottom;
    const anchor=keepScroll ? Array.from(box.querySelectorAll('.msg[data-id]')).find(el=>el.offsetTop>=prevTop) : null;
    const anchorId=anchor?.dataset.id,anchorOffset=anchor ? anchor.offsetTop-prevTop : 0;
    S.chatVersion=(S.chatVersion || 0)+1;S.historyReady=true;S.historyLoading=false;
    // A history snapshot may predate a websocket message received while fetch
    // was in flight. Preserve the confirmed live tail and unacknowledged input.
    const ids = new Set(msgs.map(m => m.id));
    const clients = new Set(msgs.map(m => m.client_message_id).filter(Boolean));
    const latest = Math.max(0, ...msgs.map(m => m.id));
    const tail = S.messages.filter(m => !ids.has(m.id) && !clients.has(m.client_message_id)
      && (m.pending || m.rejected || (Number.isSafeInteger(m.id) && !m.localOnly && m.id > latest)));
    const previousMessages=S.messages;
    S.messages = msgs.concat(tail);
    const pending = readOutbox();
    for (const id of clients) delete pending[id];
    writeOutbox(pending);
    for (const [id, entry] of Object.entries(pending)) {
      if (typeof entry !== 'object' || !entry || (!entry.error && !entry.media_drafts?.length) || S.messages.some(m => m.client_message_id === id)) continue;
      S.messages.push({id:'unsent-'+id, role:'user', content:entry.content, created_at:entry.created_at,
        client_message_id:id, rejected:entry.error, pending:!entry.error, localOnly:true,quoted_message_id:entry.quoted_message_id,quoted_message:entry.quoted_message,mentions:entry.mentions,media_drafts:entry.media_drafts,attachments:entry.attachments});
    }
    S.hasMore = msgs.length >= PAGE;
    S.hasNewer=false;
    S.viewMode = 'live';
    S.viewLabel = '';
    S.newCount = 0;
    updateHistoryBar();
    const stamp=list=>JSON.stringify(list.map(m=>[m.id,m.role,m.content,S.showThinking ? m.thinking || '' : '',!!m.rejected,m.rejected || '',!!m.localOnly,
      S.group && m.role==='assistant' ? m.sender_id : '',m.quoted_message?.id,m.quoted_message?.content,m.quoted_message?.role==='assistant' ? m.quoted_message?.sender_id : '',
      Math.floor(Date.parse(m.created_at)/60000),m.voice?.status,m.voice?.asset?.id,m.attachments?.map(a=>a.id).join(',')]));
    const renderedIds=new Set(Array.from(box.querySelectorAll('.msg[data-id]')).map(el=>el.dataset.id));
    if(S.messages.length && !S.streamEl && box.dataset.scope===scope && renderedIds.size===S.messages.length && stamp(previousMessages)===stamp(S.messages) && S.messages.every(m=>renderedIds.has(String(m.id)))){
      renderReplyStatus();markVisibleChatRead();
    } else renderChat();
    if (keepScroll) {
      // 保持用户正在看的位置（重绘前后内容高度变了，按差值补偿）
      const restored=anchorId ? Array.from(box.querySelectorAll('.msg[data-id]')).find(el=>el.dataset.id===anchorId) : null;
      box.scrollTop = restored ? restored.offsetTop-anchorOffset : prevTop + (box.scrollHeight - prevH);
    } else {
      anchorBottom();
    }
    updateJumpButton();
    cacheChatWindow();
  } catch (e) {
    if(!current())return;
    if([403,404].includes(e.status)){rejectCachedTarget(scope);return;}
    S.historyError=true;S.historyLoading=false;
    if(!S.messages.length)renderChat();
  } finally {if(current()){S.historyLoading=false;updateChatSync();}}
}

/** 往上翻：加载更早的一页 */
async function loadOlder() {
  if (S.locating || S.loadingOlder || !S.hasMore) return;
  if (!S.messages.length) return;
  S.loadingOlder = true;
  const scope=base(),navigation=S.targetRequest,history=S.historyRequest;
  const request=S.olderRequest=(S.olderRequest || 0)+1;
  $('load-more-hint').classList.remove('hidden');
  const box = $('chat');
  const prevH = box.scrollHeight;
  const prevTop = box.scrollTop;
  try {
    const oldest = S.messages[0].id;
    const older = await api(`${scope}/history?limit=${PAGE}&before_id=${oldest}`);
    if(scope!==base() || navigation!==S.targetRequest || history!==S.historyRequest || request!==S.olderRequest)return;
    if (!older.length) { S.hasMore = false; return; }
    S.messages = older.concat(S.messages);
    S.hasMore = older.length >= PAGE;
    renderChat();
    // 保持滚动位置（否则内容跳动）
    box.scrollTop = prevTop + (box.scrollHeight - prevH);
  } catch (e) {
    /* ignore */
  } finally {
    if(scope===base() && request===S.olderRequest){
      S.loadingOlder = false;
      $('load-more-hint').classList.add('hidden');
    }
  }
}

async function loadNewer() {
  if(S.locating || S.loadingNewer || !S.hasNewer || !S.messages.length)return;
  const scope=base(),navigation=S.targetRequest,history=S.historyRequest;
  S.loadingNewer=true;
  try {
    const part=await api(`${scope}/history?after_id=${S.messages[S.messages.length-1].id}&limit=${PAGE}`);
    if(scope!==base() || navigation!==S.targetRequest || history!==S.historyRequest)return;
    const box=$('chat'),top=box.scrollTop,ids=new Set(S.messages.map(m=>m.id));
    S.messages=S.messages.concat(part.filter(m=>!ids.has(m.id)));
    S.hasNewer=part.length>=PAGE;
    renderChat();box.scrollTop=top;updateJumpButton();
  } catch(_){toast('加载后续消息失败，请稍后再试');}
  finally{if(scope===base() && history===S.historyRequest)S.loadingNewer=false;}
}

/* ---------- 时间分隔条 ---------- */

/**
 * 什么时候插一条时间分隔条 —— **两个条件满足其一，谁先到算谁**：
 *
 * 1. 时间间隔 > 10 分钟
 *    不用微信那套 5 分钟：AI 陪聊时正常间隔就几秒，
 *    按分钟切会把一段连贯的聊天切得很碎。
 *
 * 2. 连续超过 10 条消息
 *    光看时间不够 —— 一段密集的长对话（比如一天聊了 150 条）
 *    中间可能一条锚点都没有，往上滚完全不知道自己在哪。
 *
 * 两个阈值是配套的：10 条消息大概就是 10 分钟的来回，
 * 这样"聊得密"和"停了一阵"会被切成同样大小的块。
 */
const TIME_SEP_GAP_MIN = 10;
const TIME_SEP_GAP_MS = TIME_SEP_GAP_MIN * 60 * 1000;
const TIME_SEP_MAX_MSGS = 10;

function needTimeSep(prevIso, curIso, sinceLastSep) {
  // 条件 2：这一段已经太长
  if (sinceLastSep >= TIME_SEP_MAX_MSGS) return true;
  if (!prevIso || !curIso) return false;
  const a = new Date(prevIso), b = new Date(curIso);
  if (isNaN(a) || isNaN(b)) return false;
  // 条件 1：隔了很久
  return Math.abs(b.getTime() - a.getTime()) > TIME_SEP_GAP_MS;
}

/**
 * 分隔条上的文字，按远近自适应：
 *   今天   -> 22:25
 *   昨天   -> 昨天 22:25
 *   更早   -> 10月28日 22:25
 */
function fmtTimeSep(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const time = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(d)) / 86400000);
  if (days <= 0) return time;
  if (days === 1) return `昨天 ${time}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
}

/**
 * 往消息流里追加一条消息。
 * 实时消息和历史消息走同一套规则（否则刷新前后显示不一致）。
 */
function appendChatMsg(el, createdAt) {
  const box = $('chat');
  const prev = S.messages.length ? S.messages[S.messages.length - 1] : null;
  if (needTimeSep(prev && prev.created_at, createdAt, S.sinceLastSep || 0)) {
    const sep = document.createElement('div');
    sep.className = 'time-sep';
    sep.textContent = fmtTimeSep(createdAt);
    box.appendChild(sep);
    S.sinceLastSep = 0;
  } else {
    S.sinceLastSep = (S.sinceLastSep || 0) + 1;
  }
  box.appendChild(el);
}

/* ---------- 渲染 ---------- */

function renderChat() {
  const box = $('chat');
  if(messageActionTarget)closeMessageActions();
  box.dataset.scope=base();
  box.innerHTML = '';
  if (!S.messages.length) {
    if(S.historyLoading && !S.historyReady){
      const loading=document.createElement('div');loading.className='chat-skeleton';
      loading.setAttribute('role','status');loading.setAttribute('aria-label','正在读取聊天记录');
      loading.innerHTML='<i></i><i></i><i></i>';box.appendChild(loading);return;
    }
    const hint = document.createElement('div');
    hint.className = 'empty';
    hint.textContent = S.historyError && !S.historyReady ? '连接恢复后可继续读取消息' : '还没有对话过。说点什么吧。';
    box.appendChild(hint);
    renderReplyStatus();
    return;
  }
  let prevAt = null;
  let since = 0;
  S.messages.forEach((m) => {
    if (needTimeSep(prevAt, m.created_at, since)) {
      const sep = document.createElement('div');
      sep.className = 'time-sep';
      sep.textContent = fmtTimeSep(m.created_at);
      box.appendChild(sep);
      since = 0;
    } else {
      since += 1;
    }
    prevAt = m.created_at;
    const message=renderMsg(m.role, m.content, m.thinking, m.id, m);
    message.classList.add('history-message');
    box.appendChild(message);
    if (m.rejected) {
      const status = document.createElement('div'); status.className = 'reply-status';
      const label = document.createElement('span'); label.textContent = '未发送：' + m.rejected;
      const retry = document.createElement('button'); retry.className = 'btn-mini'; retry.textContent = '重试发送';
      retry.onclick = () => retryUnsent(m.client_message_id);
      status.appendChild(label); status.appendChild(retry); box.appendChild(status);
    }
  });
  S.sinceLastSep = since;
  if (S.streamEl && S.viewMode === 'live') box.appendChild(S.streamEl);
  renderReplyStatus();
  markVisibleChatRead();
}

function taskFailureText(error) {
  const text = String(error || '未知错误');
  if (/Timeout|timed out/i.test(text)) return '模型响应超时';
  if (/Connection|ConnectError|NetworkError/i.test(text)) return '暂时无法连接模型服务';
  if (/HTTP 40[13]/.test(text)) return '模型服务拒绝访问，请检查服务端配置';
  if (/ValidationError|JSONDecodeError/.test(text)) return '模型输出未通过格式校验';
  return text;
}

function renderReplyStatus() {
  if (S.replyStatusEl) { S.replyStatusEl.remove(); S.replyStatusEl = null; }
  const state = S.replyState;
  if (!state || state.scope !== base() || S.viewMode !== 'live' || state.status !== 'failed') return;
  const el = document.createElement('div');
  el.className = 'reply-status';
  const label = document.createElement('span');
  label.textContent = '回复未完成：' + taskFailureText(state.last_error);
  el.appendChild(label);
  if (state.status === 'failed' && state.can_retry) {
    const button = document.createElement('button');
    button.className = 'btn-mini'; button.textContent = '重试回复'; button.disabled = !!state.retrying;
    button.onclick = () => retryReply(state);
    el.appendChild(button);
  }
  $('chat').appendChild(el); S.replyStatusEl = el;
}

async function retryReply(state) {
  if (state.scope !== base() || state.retrying) return;
  state.retrying = true; renderReplyStatus();
  try {
    const g = await api(`${state.scope}/generations/${enc(state.id)}/retry`, {method:'POST'});
    if (state.scope !== base()) return;
    S.generationId = g.id; S.replyState = {...g, scope:state.scope};
    await recoverReply(true);
  } catch (e) { toast('重试失败：' + taskFailureText(e.message),4000); }
  finally { state.retrying = false; renderReplyStatus(); }
}

function renderMsg(role, content, thinking, id, message = null) {
  const el = document.createElement('div');
  if(role==='system'){
    el.className='group-system-event';if(id)el.dataset.id=id;el.textContent=content;return el;
  }
  el.className = 'msg ' + (role === 'user' ? 'me' : 'them');
  if (id) el.dataset.id = id;
  const text = document.createElement('div');
  text.className = 'body';
  text.innerHTML = renderMarkdown(message?.display_content ?? content);
  el.appendChild(text);
  if(message?.attachments?.length || message?.media_drafts?.length){
    if(!text.textContent)text.classList.add('hidden');
    mediaComposer.renderAttachments(el,message.attachments?.length ? message.attachments : message.media_drafts,{...message,id,role,content});
    if(message.pending){const status=document.createElement('span');status.className='media-pending';status.textContent='附件处理中，等待发送…';el.appendChild(status);}
  }
  if (S.group && role === 'assistant' && message?.sender_id) {
    const sender=document.createElement('div');sender.className='message-sender';sender.textContent=message.sender_name || personaName(S.user,message.sender_id);
    el.insertBefore(sender,text);
  }
  if (message?.quoted_message) {
    const quote=document.createElement('button');quote.className='message-quote';quote.type='button';
    const preview=document.createElement('span');preview.className='message-quote-text';
    preview.textContent=quoteLabel(message.quoted_message)+ '：' + displayMessage(message.quoted_message);
    quote.appendChild(preview);
    quote.onclick=()=>jumpToQuote(message.quoted_message.id);
    el.appendChild(quote);
  }
  if (Number.isSafeInteger(id) && !message?.localOnly) bindMessageActions(el,{...message,id,role,content});
  mediaComposer.renderVoice(el,{...message,id,role,content});

  if (thinking && S.showThinking) {
    el.appendChild(buildThinkBlock(thinking));
  }
  return el;
}

/* ---------- Markdown 渲染（零依赖 / 离线可用 / XSS 安全） ---------- */

/**
 * 为什么自己写而不用 marked.js：
 * - 零构建、零 CDN —— 局域网、离线都要能打开，不能依赖外网
 * - LLM 输出是不可信输入，必须自己保证不注入 HTML
 *
 * 支持：粗体、*斜体*、~~删除线~~、`行内代码`、无序/有序列表、换行
 * 不支持：标题、代码块、链接、图片（伴侣聊天用不上，少一个 XSS 面）
 */
function renderInlineMd(text) {
  // 行内代码先摘出来，里面不做任何替换
  const codes = [];
  let s = text.replace(/`([^`\n]+)`/g, (m, c) => {
    codes.push(c);
    return '\u0000C' + (codes.length - 1) + '\u0000';
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  // 注意：中文不属于 \w，所以边界不能用 \w 判断（否则中文里的 *斜体* 匹配不上）
  s = s.replace(/(^|[^*\s])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // 注意：codes[i] 在摘出来时就已经转义过了，这里不能再 esc 一次（否则 &lt; 变 &amp;lt;）
  s = s.replace(/\u0000C(\d+)\u0000/g, (m, i) => '<code>' + codes[+i] + '</code>');
  return s;
}

function renderMarkdown(src) {
  const lines = esc(src).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  let items = [];

  const flushPara = () => {
    if (para.length) { blocks.push(para.map(renderInlineMd).join('<br>')); para = []; }
  };
  const flushList = () => {
    if (list) {
      blocks.push('<' + list + '>' + items.map((t) => '<li>' + renderInlineMd(t) + '</li>').join('') + '</' + list + '>');
      list = null; items = [];
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul) { flushPara(); if (list !== 'ul') { flushList(); list = 'ul'; } items.push(ul[1]); continue; }
    if (ol) { flushPara(); if (list !== 'ol') { flushList(); list = 'ol'; } items.push(ol[1]); continue; }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  // 段落之间用 \n 分隔（父元素是 pre-wrap，会渲染成换行）
  return blocks.join('\n');
}

/* ---------- 思考过程 ---------- */

/** 生成"TA 当时在想什么"折叠块 */
function buildThinkBlock(thinking) {
  const det = document.createElement('details');
  det.className = 'think';
  const sum = document.createElement('summary');
  sum.textContent = 'TA 当时在想什么';
  const body = document.createElement('div');
  body.className = 'think-body';
  body.textContent = thinking;
  det.appendChild(sum); det.appendChild(body);
  return det;
}

/* ---------- 回到最新（微信式） ---------- */

/**
 * 用户往上翻历史时，右下角出现一个悬浮按钮：
 * - 没有新消息：显示"回到最新"
 * - 有新消息：显示"N 条新消息"
 * 点一下直接跳到底部。
 */
function updateJumpButton() {
  updateContinueButton();
  const btn = $('btn-jump-latest');
  if (!btn) return;
  const show = !S.locating && (!!S.quoteReturn || (S.viewMode==='live' || S.viewMode==='quote') && (!wasAtBottom || S.hasNewer));
  btn.classList.toggle('hidden', !show);
  const label = $('jump-latest-label');
  const text=S.quoteReturn ? '回到引用位置' : S.newCount > 0 ? `${S.newCount} 条新消息` : '回到最新';
  if (label) label.textContent=text;
  btn.setAttribute?.('aria-label',text);
}

function continueKey() {return `ce_group_continue:${S.user}:${S.group?.id}`;}
function updateContinueButton() {
  const button=$('btn-group-continue');
  $('group-actions').classList.toggle('hidden',!S.group);
  $('btn-mention-all').disabled=!S.group || S.locating || !S.group.members?.length;
  button.classList.toggle('hidden',!S.group);
  button.disabled=!S.group || S.typing || S.sending || S.locating || S.viewMode!=='live'
    || S.continueSubmitting===base() || !S.messages.length || Object.values(readOutbox()).some(pendingEntry);
  button.textContent=S.group && localStorage.getItem(continueKey()) ? '重试续聊' : '继续聊聊';
}

async function continueGroup() {
  if(!S.group || $('btn-group-continue').disabled)return;
  const scope=base(),key=continueKey(),actor=S.account?.csrf_token,navigation=S.targetRequest,clientId=S.latestClientMessageId;
  const current=()=>scope===base() && actor===S.account?.csrf_token && navigation===S.targetRequest && clientId===S.latestClientMessageId;
  let request;
  try{request=JSON.parse(localStorage.getItem(key) || 'null');}catch(_){}
  if(!request){
    const last=S.messages.filter(m=>Number.isSafeInteger(m.id) && !m.localOnly && !m.pending).at(-1);
    if(!last)return;
    request={request_key:globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`,after_message_id:last.id};
    localStorage.setItem(key,JSON.stringify(request));
  }
  S.continueSubmitting=scope;updateContinueButton();
  try{
    const result=await api(`${scope}/continue`,{method:'POST',body:JSON.stringify(request)});
    localStorage.removeItem(key);
    if(!current())return;
    S.generationId=result.generation_id;S.latestClientMessageId=null;
    setTyping(['queued','running'].includes(result.status));
    await recoverReply(true);
  } catch(error){
    if(error.status>=400 && error.status<500)localStorage.removeItem(key);
    if(current()){
      if(error.status)toast(error.message);
      await recoverReply(true);
      if(!error.status && scope===base() && localStorage.getItem(key))toast('续聊请求尚未确认，可点“重试续聊”');
    }
  } finally{
    if(S.continueSubmitting===scope)S.continueSubmitting=null;
    updateContinueButton();
  }
}

/** 重新渲染当前这屏，但保持用户正在看的位置 */
function rerenderKeepScroll() {
  const box = $('chat');
  const prevH = box.scrollHeight;
  const prevTop = box.scrollTop;
  renderChat();
  box.scrollTop = prevTop + (box.scrollHeight - prevH);
  updateJumpButton();
}

function scrollBottom(instant) {
  if(mentionState || messageActionTarget || chatGesture?.dragging || Date.now()<chatScrollHoldUntil)return;
  const box = $('chat');
  if (!box) return;
  if (instant) {
    // 直接赋值 scrollTop：一步到底，不受 CSS scroll-behavior 影响
    box.scrollTop = box.scrollHeight;
  } else {
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }
}

/**
 * 锚定到底部（渲染完 / 高度变化后用）
 *
 * 为什么不能只调一次 scrollBottom：
 * - 渲染后布局可能还没稳定（字体、异步图片、app 高度重算），
 *   内容再撑高一点，滚动位置就又不贴底了；
 * - 所以在两帧之后再补两次，保证最终落点一定是底部。
 */
function anchorBottom() {
  if(mentionState || messageActionTarget || chatGesture || Date.now()<chatScrollHoldUntil)return;
  const epoch = chatScrollEpoch;
  scrollBottom(true);
  requestAnimationFrame(() => {
    if (epoch !== chatScrollEpoch || mentionState || messageActionTarget || chatGesture || Date.now()<chatScrollHoldUntil) return;
    scrollBottom(true);
    requestAnimationFrame(() => {
      if (epoch !== chatScrollEpoch || mentionState || messageActionTarget || chatGesture || Date.now()<chatScrollHoldUntil) return;
      scrollBottom(true);
      wasAtBottom = true;
      markVisibleChatRead();
    });
  });
}

function shouldFollowLatest() {
  return S.view === 'chat' && S.viewMode === 'live' && !S.locating && document.visibilityState === 'visible'
    && !mentionState && !messageActionTarget && !chatGesture && Date.now()>=chatScrollHoldUntil
    && !$('app').classList.contains('hidden') && (wasAtBottom || Date.now() < keyboardStickUntil);
}

// Observe the actual chat size: iOS keyboard layout and multiline composer
// changes do not always arrive in the same frame as visualViewport.resize.
if (window.ResizeObserver) {
  const chatSizeObserver = new window.ResizeObserver(() => {
    if (shouldFollowLatest()) anchorBottom();
  });
  chatSizeObserver.observe($('chat'));
}

/* ---------- 历史跳转 ---------- */

function updateHistoryBar() {
  const bar = $('history-bar');
  if (S.viewMode !== 'jump') { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('history-label').textContent = S.viewLabel || '正在查看历史聊天';
}

function cancelLocation() {
  S.locationRequest++;S.historyRequest++;S.loadingNewer=false;
  S.olderRequest=(S.olderRequest || 0)+1;S.loadingOlder=false;
  $('load-more-hint').classList.add('hidden');
  chatScrollEpoch++;keyboardStickUntil=0;S.locating=false;
  $('chat-location-loading').classList.add('hidden');$('input').readOnly=false;
}

function positionMessage(id,block='center') {
  const scope=base(),request=S.locationRequest,epoch=chatScrollEpoch;
  const position=()=>{
    if(scope!==base() || request!==S.locationRequest || epoch!==chatScrollEpoch || S.view!=='chat')return;
    const box=$('chat'),el=box.querySelector(`.msg[data-id="${id}"]`);
    if(el)box.scrollTop+=el.getBoundingClientRect().top-box.getBoundingClientRect().top
      -(block==='center' ? Math.max(0,(box.clientHeight-el.getBoundingClientRect().height)/2) : 8);
    wasAtBottom=box.scrollHeight-box.scrollTop-box.clientHeight<80;
    updateJumpButton();
  };
  position();requestAnimationFrame(position);
}

async function locateMessage(id,mode,label,returnPoint=null) {
  cancelLocation();
  const scope=base(),navigation=S.targetRequest,request=S.locationRequest;
  const current=()=>scope===base() && navigation===S.targetRequest && request===S.locationRequest && S.view==='chat';
  S.locating=true;$('input').blur();$('input').readOnly=true;
  closeSearch();showView('chat');
  $('chat-location-loading').classList.remove('hidden');updateJumpButton();
  try {
    if(!S.messages.some(m=>m.id===id) || mode==='jump'){
      const {older,newer}=await loadAround(id);
      if(!current())return;
      if(!older.concat(newer).some(m=>m.id===id))throw new Error('missing');
      S.messages=older.concat(newer);S.hasMore=older.length>=PAGE;S.hasNewer=newer.length>=PAGE;
    }
    if(!current())return;
    if(S.streamEl){S.streamEl.remove();S.streamEl=null;}
    S.quoteReturn=returnPoint;S.viewMode=mode;S.viewLabel=label;
    S.locating=false;$('chat-location-loading').classList.add('hidden');$('input').readOnly=false;
    updateHistoryBar();renderChat();positionMessage(id,mode==='jump'?'start':'center');
  } catch(error){if(current())toast(error.message==='missing'?'原消息暂不可查看':'加载失败，请重试');}
  finally{
    if(current()){
      S.locating=false;$('chat-location-loading').classList.add('hidden');$('input').readOnly=false;updateJumpButton();
    }
  }
}

async function jumpToDate(date, firstId) {
  if(!firstId){toast('这一天没有聊天记录');return;}
  await locateMessage(Number(firstId),'jump',`正在查看 ${dayLabel(date)} 附近的聊天`);
}

async function jumpToMessage(id) {
  await locateMessage(Number(id),'jump','正在查看历史聊天');
}

async function jumpToQuote(id) {
  const returnPoint=S.quoteReturn || {scope:base(),messages:S.messages.slice(),scrollTop:$('chat').scrollTop,
    viewMode:S.viewMode,viewLabel:S.viewLabel,hasMore:S.hasMore,hasNewer:S.hasNewer};
  await locateMessage(Number(id),'quote','',returnPoint);
}

function rememberQuoteReply(message) {
  const point=S.quoteReturn;
  if(point?.scope===base() && point.viewMode==='live' && !point.hasNewer && !point.messages.some(m=>m.id===message.id))point.messages.push(message);
}

function returnToQuote() {
  const point=S.quoteReturn;if(!point || point.scope!==base())return;
  cancelLocation();S.quoteReturn=null;S.messages=point.messages;
  S.viewMode=point.viewMode;S.viewLabel=point.viewLabel;S.hasMore=point.hasMore;S.hasNewer=point.hasNewer;
  updateHistoryBar();renderChat();$('chat').scrollTop=point.scrollTop;
  wasAtBottom=$('chat').scrollHeight-$('chat').scrollTop-$('chat').clientHeight<80;
  updateJumpButton();recoverReply();
}

async function backToLive() {
  cancelLocation();S.quoteReturn=null;S.viewMode='live';S.viewLabel='';S.hasNewer=false;
  updateHistoryBar();
  await loadHistory(true);
  toast('已回到最新');
}

/* ---------- 搜索 ---------- */

function openSearch() {
  $('search-panel').classList.remove('hidden');
  $('search-input').focus();
}
function closeSearch() {
  $('search-panel').classList.add('hidden');
}

async function doSearch(q) {
  const box = $('search-results');
  if (!q.trim()) {
    box.innerHTML = '<div class="empty">输入关键词，搜索过去的聊天和 TA 记得的事…</div>';
    return;
  }
  try {
    const hits = await api(`${base()}/search?q=${encodeURIComponent(q)}&scope=${S.searchScope}&limit=50`);
    if (!hits.length) {
      box.innerHTML = '<div class="empty">没有找到相关内容</div>';
      return;
    }
    const re = new RegExp(escRe(q), 'gi');
    const groups = { message: [], memory: [] };
    hits.forEach((h) => { (groups[h.kind] || (groups[h.kind] = [])).push(h); });

    let html = '';
    const label = { message: '聊天记录', memory: 'TA 记得的' };
    Object.keys(groups).forEach((kind) => {
      if (!groups[kind].length) return;
      html += `<div class="drawer-label" style="margin:12px 0 6px">${label[kind] || kind}（${groups[kind].length}）</div>`;
      groups[kind].forEach((h) => {
        const text = esc(h.content).replace(re, (m) => `<mark>${m}</mark>`);
        const meta = h.kind === 'memory'
          ? `${esc(h.memory_kind || '')}`
          : `${esc(h.role === 'user' ? '我' : 'TA')} · ${fmtTime(h.created_at)}`;
        const jump = h.kind === 'message' ? ` data-jump="${h.id}"` : '';
        html += `<div class="hit" data-kind="${h.kind}"${jump}>
          <div class="hit-head"><span class="hit-meta">${meta}</span></div>
          <div class="hit-text">${text.slice(0, 400)}</div>
        </div>`;
      });
    });
    box.innerHTML = html;
    box.querySelectorAll('.hit[data-jump]').forEach((el) => {
      el.onclick = () => jumpToMessage(el.dataset.jump);
    });
  } catch (e) {
    box.innerHTML = `<div class="empty">搜索失败：${esc(e.message || '')}</div>`;
  }
}

/* ---------- WebSocket ---------- */

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const p = new URLSearchParams(S.group ? {user:S.user,conversation_id:S.group.id} : { user: S.user, persona: S.persona });
  return `${proto}//${location.host}/ws/chat?${p.toString()}`;
}

function setStatus(text, cls) {
  const el = $('persona-sub');
  el.textContent = text;
  el.className = 'topbar-sub ' + (cls || '');
}

function connect() {
  if (!S.user || (!S.persona && !S.group)) return;
  clearTimeout(S.reconnectTimer);
  setStatus('连接中…', '');
  try { if (S.ws) S.ws.close(); } catch (e) { /* ignore */ }
  const ws = new WebSocket(wsUrl());
  S.ws = ws;

  ws.onopen = () => {
    if (S.ws !== ws) return;
    S.connected = true;
    setStatus('', 'online');        // 不再显示"在线"（AI 一直都在）
    // 连接恢复了：可能有一轮卡在"等待回复"，这里清掉
    resetSending();
    loadConvs();
  };
  ws.onclose = (event) => {
    if (S.ws === ws && [4401,4403].includes(event?.code)) { invalidateAccess(); return; }
    if (S.ws !== ws) return;
    S.connected = false;
    setStatus('已断开 · 重连中…', 'offline');
    // 只清理临时显示；服务器继续生成，重连后恢复正式消息。
    resetSending();
    if (S.streamEl) { S.streamEl.remove(); S.streamEl = null; }
    recoverReply(true);
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = setTimeout(connect, 2500);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
  ws.onmessage = (ev) => {
    if (S.ws !== ws) return;
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    try {
      handleWs(m);
    } catch (e) {
      // 安全网：一条消息处理出错，绝不能让界面卡在坏状态
      // （以前就是这里抛了异常，发送按钮永久变灰、能打字但发不出去）
      console.error('处理服务端消息出错', e);
      resetSending();
      toast('出了点问题，已经恢复', 3000);
    }
  };
}

function outboxKey(user=S.user,persona=S.persona,groupId=persona == null ? S.group?.id : null) { return groupId ? `companion-group-outbox:${user}:${groupId}` : `companion-outbox:${user}:${persona}`; }
function readOutbox(user=S.user,persona=S.persona,groupId=persona == null ? S.group?.id : null) {
  try { return JSON.parse(localStorage.getItem(outboxKey(user,persona,groupId)) || '{}'); } catch (_) { return {}; }
}
function writeOutbox(value,user=S.user,persona=S.persona,groupId=persona == null ? S.group?.id : null) { localStorage.setItem(outboxKey(user,persona,groupId), JSON.stringify(value)); }
function pendingEntry(entry) { return typeof entry === 'string' || (!!entry && typeof entry === 'object' && !entry.error && typeof entry.content === 'string'); }
function entryPayload(entry) { return typeof entry === 'string' ? {content:entry} : {content:entry.content,quoted_message_id:entry.quoted_message_id || null,mentions:entry.mentions || [],attachment_ids:entry.attachment_ids || []}; }

function confirmUserBubble(clientId,message) {
  const el=Array.from($('chat').querySelectorAll('.msg')).find(node=>node.dataset.clientId===clientId);
  el?.querySelector('.media-pending')?.remove();
  if(!el || el.dataset.id===String(message.id))return;
  el.dataset.id=message.id;bindMessageActions(el,message);
}

function blockOutboxMessage(user, persona, id, reason, groupId=persona == null ? S.group?.id : null) {
  const pending = readOutbox(user,persona,groupId), entry = pending[id];
  if (!pendingEntry(entry)) return;
  pending[id] = {...(typeof entry === 'string' ? {content:entry} : entry), error:reason, created_at:new Date().toISOString()};
  writeOutbox(pending,user,persona,groupId);
  if (user === S.user && persona === S.persona && (groupId || null)===(S.group?.id || null)) {
    const message = S.messages.find(m => m.client_message_id === id);
    if (message) { message.pending = false; message.rejected = reason; }
    if (id === S.latestClientMessageId) resetSending();
    if (S.viewMode === 'live') renderChat();
    toast(reason,4000);
  }
}

async function retryUnsent(id) {
  const pending = readOutbox(), entry = pending[id];
  if (!entry || typeof entry !== 'object') return;
  const retry={...entry};delete retry.error;
  pending[id] = retry.quoted_message_id || retry.mentions?.length || retry.media_drafts?.length ? retry : retry.content; writeOutbox(pending);
  const message = S.messages.find(m => m.client_message_id === id);
  if (message) { message.pending = true; delete message.rejected; }
  S.latestClientMessageId = id;
  renderChat();
  const scope = base(), previous = outboxFlushes.get(scope);
  if (previous) { try { await previous; } catch (_) {} }
  if (scope !== base()) return;
  await recoverReply(true);
}

const outboxFlushes = new Map();
function flushOutbox(user,persona) {
  const groupId=persona == null ? S.group?.id : null;
  const scope=groupId ? `/api/groups/${groupId}` : `/api/persona/${enc(user)}/${enc(persona)}`,key=scope;
  if (outboxFlushes.has(key)) return outboxFlushes.get(key);
  const work=(async () => {
    for (const [id,original] of Object.entries(readOutbox(user,persona,groupId))) {
      let entry=original;
      if (!pendingEntry(entry)) continue;
      let receipt;
      try {
        if(entry.media_drafts?.length){
          entry=await mediaComposer.prepareEntry(entry,groupId ? {conversation_id:groupId} : {persona_id:persona});
          const pending=readOutbox(user,persona,groupId);pending[id]=entry;writeOutbox(pending,user,persona,groupId);
        }
        receipt=await api(groupId ? `${scope}/messages` : '/api/messages',{method:'POST',body:JSON.stringify({user_id:user,persona_id:persona || '',...entryPayload(entry),client_message_id:id})});
      } catch (error) {
        if (![400,403,404,409,413,422,429].includes(error.status)) throw error;
        blockOutboxMessage(user,persona,id,error.message,groupId);
        continue;
      }
      const pending=readOutbox(user,persona,groupId); delete pending[id]; writeOutbox(pending,user,persona,groupId);
      if (scope===base()) {
        const saved=S.messages.find(m=>m.client_message_id===id);
        if (saved) { saved.id=receipt.message_id; saved.pending=false; if(entry.attachments)saved.attachments=entry.attachments;delete saved.rejected;confirmUserBubble(id,saved); }
        cacheChatWindow();
        if (!S.latestClientMessageId || S.latestClientMessageId===id) S.generationId=receipt.generation_id;
      }
      mediaComposer.release(entry);
    }
  })();
  outboxFlushes.set(key,work);
  return work.finally(()=>{ if (outboxFlushes.get(key)===work) outboxFlushes.delete(key); });
}

let replyRecoveryTimer = null;
let replyRecoveryEpoch = 0;
function stopReplyRecovery() {
  clearTimeout(replyRecoveryTimer);
  replyRecoveryTimer = null;
  replyRecoveryEpoch += 1;
}

async function recoverReply(refreshHistory = false) {
  stopReplyRecovery();
  if (!S.user || (!S.persona && !S.group)) return;
  const epoch = replyRecoveryEpoch, scope = base(), clientId = S.latestClientMessageId;
  const current = () => epoch === replyRecoveryEpoch && scope === base() && clientId === S.latestClientMessageId;
  try {
    while (Object.values(readOutbox()).some(pendingEntry)) {
      await flushOutbox(S.user,S.persona);
      if (!current()) return;
    }
    const g = await api(`${scope}/generation`);
    if (!current()) return;
    if(S.group && g?.request_key){
      try{if(JSON.parse(localStorage.getItem(continueKey()) || 'null')?.request_key===g.request_key)localStorage.removeItem(continueKey());}catch(_){}
    }
    if (refreshHistory && S.viewMode === 'live') {
      await loadHistory(true, { keepScroll: !wasAtBottom });
      if (!current()) return;
    }
    if (!g) return;
    S.generationId = g.id;
    S.replyState = {...g, scope};
    if (S.viewMode === 'live' && !S.locating) {
      for (const message of g.messages) {
        if (!S.messages.some(m => m.id === message.id)) handleWs({type: 'message_done', generation_id: g.id, message});
      }
    }
    if (g.status === 'queued' || g.status === 'running') {
      setTyping(true);
      replyRecoveryTimer = setTimeout(() => recoverReply(), 1500);
    } else {
      resetSending();
    }
    renderReplyStatus();
  } catch (_) {
    if (current()) replyRecoveryTimer = setTimeout(() => recoverReply(refreshHistory), 2500);
  }
}

function handleWs(m) {
  if (m.generation_id && ['start', 'delta', 'thinking', 'message_done', 'done', 'cancelled', 'error'].includes(m.type)
      && m.generation_id !== S.generationId) return;
  switch (m.type) {
    case 'group_message': {
      if(m.user_id===S.user && S.group?.id===m.conversation_id){
        const message=m.message;
        rememberQuoteReply(message);
        if(S.viewMode==='live' && !S.locating && !S.messages.some(x=>x.id===message.id)){
          S.messages.push(message);
          S.chatVersion=(S.chatVersion || 0)+1;cacheChatWindow();
          appendChatMsg(renderMsg('assistant',message.content,null,message.id,message),message.created_at);
          renderReplyStatus();markVisibleChatRead();if(wasAtBottom)anchorBottom();
        }
      }
      clearTimeout(S.groupConvRefreshTimer);S.groupConvRefreshTimer=setTimeout(loadConvs,300);break;
    }
    case 'received': {
      const saved = S.messages.find(x => x.client_message_id === m.client_message_id);
      if (saved) { saved.id = m.message_id; saved.pending = false; delete saved.rejected;confirmUserBubble(m.client_message_id,saved); }
      const pending = readOutbox();
      delete pending[m.client_message_id];
      writeOutbox(pending);
      if (!S.latestClientMessageId || m.client_message_id === S.latestClientMessageId) S.generationId = m.generation_id;
      S.chatVersion=(S.chatVersion || 0)+1;cacheChatWindow();
      recoverReply(true);
      break;
    }
    case 'message_done': {
      rememberQuoteReply(m.message);
      if(S.viewMode!=='live' || S.locating)break;
      if (S.streamEl) { S.streamEl.remove(); S.streamEl = null; }
      const saved = m.message;
      if (!S.messages.some(x => x.id === saved.id)) {
        const el = renderMsg('assistant', saved.content, S.showThinking ? saved.thinking : null, saved.id,saved);
        appendChatMsg(el, saved.created_at);
        S.messages.push(saved);
        if (wasAtBottom) scrollBottom();
      }
      S.streamThinking = '';
      S.chatVersion=(S.chatVersion || 0)+1;cacheChatWindow();
      renderReplyStatus();
      markVisibleChatRead();
      break;
    }
    case 'cancelled': {
      stopReplyRecovery();
      if (S.streamEl) { S.streamEl.remove(); S.streamEl = null; }
      resetSending();
      break;
    }
    case 'ready':
      // Retry only unacknowledged input, with its original idempotency key.
      for (const [id, entry] of Object.entries(readOutbox())) {
        if (!pendingEntry(entry)) continue;
        if(entry.media_drafts?.length)continue;
        S.latestClientMessageId = id;
        S.ws.send(JSON.stringify({type: 'chat',...entryPayload(entry), client_message_id: id}));
      }
      setStatus('', 'online')  // 不显示"在线"（对 AI 来说它一直都在）;
      // 连上了说明服务器活着了 → 刷新聊天列表（服务器重启后自动恢复）
      loadConvs();
      recoverReply(true);
      break;
    case 'start': {
      // 不再往聊天区插空气泡了（那个框一直跳很吵），
      // 改成顶栏中间的"对方正在输入…"
      const box = $('chat');
      const empty = box.querySelector('.empty');
      if (empty) empty.remove();
      S.streamEl = null;
      S.streamThinking = '';
      setTyping(true);
      startSendWatchdog();
      break;
    }
    case 'delta': {
      if(S.viewMode!=='live' || S.locating)break;
      if (!S.streamEl) {
        // 第一段文字到了才真正建气泡（等待期间只有顶栏的提示）
        const el = renderMsg('assistant', '', null, null);
        const cur = document.createElement('span');
        cur.className = 'cursor';
        el.firstChild.appendChild(cur);
        appendChatMsg(el, new Date().toISOString());
        S.streamEl = el;
        // 只有用户本来就在底部才自动跟到底，否则会把正在翻历史的人硬拽下去
        if (wasAtBottom) scrollBottom();
      }
      const text = S.streamEl.firstChild;
      const cur = text.querySelector('.cursor');
      if (cur) cur.remove();
      text.textContent += m.content || '';
      if (wasAtBottom) scrollBottom();
      break;
    }
    case 'thinking': {
      // 服务端单独推来的思考过程，先存着，done 时挂到消息上
      S.streamThinking = m.content || '';
      break;
    }
    case 'done': {
      stopReplyRecovery();
      S.replyState = null; renderReplyStatus();
      if (S.streamEl) {
        const cur = S.streamEl.querySelector('.cursor');
        if (cur) cur.remove();
        const think = S.streamThinking || null;
        // 思考过程：有就存进内存（开关打开时立刻能显示）
        if (think && S.showThinking) {
          S.streamEl.appendChild(buildThinkBlock(think));
        }
        // 流式期间是纯文本，收尾时升级成 markdown 渲染
        // 注意：入库/进内存的必须是**原始文本**（含 ** 标记），不能是渲染后的
        const rawText = S.streamEl.firstChild.textContent;
        S.streamEl.firstChild.innerHTML = renderMarkdown(rawText);
        // 同步进 S.messages（保持内存态一致）
        S.messages.push({
          id: Date.now(), role: 'assistant', localOnly:true,
          content: rawText,
          thinking: think,
          created_at: new Date().toISOString(),
        });
        // 用户往上翻着的时候来了新消息 → 记角标，别把人拽回底部
        if (wasAtBottom) scrollBottom();
        else S.newCount += 1;
      }
      S.streamEl = null;
      S.streamThinking = '';
      S.sending = false;
      stopSendWatchdog();
      setTyping(false);
      updateJumpButton();
      refreshConv(S.user, S.persona);
      if (m.generation_id) loadHistory(true);
      break;
    }
    case 'error': {
      if (['daily_messages','concurrent_replies','invalid_message'].includes(m.code) && m.client_message_id) {
        blockOutboxMessage(S.user,S.persona,m.client_message_id,m.message);
        recoverReply(true);
        break;
      }
      stopReplyRecovery();
      if (m.generation_id) S.replyState = {id:m.generation_id, scope:base(), status:'failed', last_error:m.message};
      renderReplyStatus();
      if (S.streamEl) { S.streamEl.remove(); S.streamEl = null; }
      S.sending = false;
      stopSendWatchdog();
      setTyping(false);
      if (m.generation_id) recoverReply(true);
      else toast('出错了：' + taskFailureText(m.message), 4000);
      break;
    }
    case 'proactive_message': {
      refreshConv(m.user_id,m.persona_id);
      if (m.user_id===S.user && m.persona_id===S.persona && S.viewMode==='live') {
        loadHistory(true,{keepScroll:!wasAtBottom});
      }
      break;
    }
    case 'summary_updated': {
      const user = m.user_id || S.user, persona = m.persona_id || S.persona;
      api(`/api/persona/${enc(user)}/${enc(persona)}`).then(info => {
        rememberPersona(user,persona,info);
        renderRelationIfOpen(user,persona); renderProfileIfOpen(user,persona);
      }).catch(() => {});
      break;
    }
    case 'record_done': {
      // 后台记录跑完了（手动点的 / 空闲自动的都有）
      // 服务端主动推的 —— 所以关系状态页不用退出重进就会自己刷新。
      //
      // 注意：通讯录里可以打开**任意角色**的资料页，
      // 而 WS 只连着当前在聊的那个角色 —— 所以服务端按 user 推，
      // 事件里带 persona_id，这里判断是不是当前角色再决定要不要打扰。
      const u = m.user_id || S.user;
      const p = m.persona_id || S.persona;
      const key = pkey(u, p);
      const isCurrent = (u === S.user && p === S.persona);
      if (m.more_pending) {
        S.recording[key] = true;
        renderRelationIfOpen(u, p);
        break;
      }
      const wasPending = !!(S.recordPending && S.recordPending.key === key);
      S.recording[key] = false;
      if (S.recordPending && S.recordPending.key === key) S.recordPending = null;
      // 重新拉一次汇总：关系状态、记忆条数、上次记录时间都变了
      api(`/api/persona/${enc(u)}/${enc(p)}`).then((info) => {
        rememberPersona(u,p,info);
        renderRelationIfOpen(u, p);
        renderProfileIfOpen(u, p);
        if (isCurrent) loadConvs();
      }).catch(() => { /* ignore */ });
      if (!isCurrent || (!S.debug && !wasPending)) break;
      if (m.errors && m.errors.length) { toast('记忆整理未完成，可在关系页点「记一次」重试：' + m.errors[0], 5000); break; }
      const bits = [];
      if (m.facts_created) bits.push(`记住了 ${m.facts_created} 件事`);
      if (m.notes_updated) bits.push(`更新了 ${m.notes_updated} 条记忆`);
      if (m.blocks_updated) bits.push(`关系状态更新了 ${m.blocks_updated} 项`);
      if (wasPending) {
        toast(bits.length ? `记好了，${bits.join('，')}` : '记好了', 3000);
      } else {
        toast(bits.length ? `刚才那轮已自动记下，${bits.join('，')}` : '刚才那轮已自动记下', 3000);
      }
      break;
    }
    case 'session_closed': {
      const bits = [];
      if (m.facts_created) bits.push(`记住了 ${m.facts_created} 件事`);
      if (m.blocks_updated) bits.push(`更新了 ${m.blocks_updated} 项状态`);
      toast(bits.length ? bits.join('，') : '这次聊天已结束', 3200);
      loadPersona(); loadConvs();
      if (S.viewMode === 'live') loadHistory(true);
      break;
    }
  }
}

/* ---------- 发送 ---------- */

function send() {
  if(S.locating)return;
  const input = $('input');
  const text = S.group ? input.value : input.value.trim();
  if (!text.trim() && !mediaComposer.drafts.length) return;
  if (!S.user || (!S.persona && !S.group)) return;
  if(S.group)localStorage.removeItem(continueKey());
  let mediaDrafts;try{mediaDrafts=mediaComposer.take();}catch(error){toast(error.message);return;}
  const context={quoted_message_id:S.quote?.id || null,quoted_message:S.quote ? {...S.quote} : null,mentions:sendMentions(text),media_drafts:mediaDrafts};
  if(S.viewMode!=='live'){
    cancelLocation();S.quoteReturn=null;S.viewMode='live';S.hasNewer=false;updateHistoryBar();
  }
  stopReplyRecovery();
  // A new user message interrupts only the unfinished assistant draft.
  if (S.streamEl) { S.streamEl.remove(); S.streamEl = null; }
  S.generationId = null;
  S.replyState = null; renderReplyStatus();
  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  S.latestClientMessageId = requestId;

  const box = $('chat');
  const empty = box.querySelector('.empty');
  if (empty) empty.remove();
  const now = new Date().toISOString();
  const el = renderMsg('user', text, null, null,{...context,pending:true});
  el.dataset.clientId=requestId;
  appendChatMsg(el, now);
  S.messages.push({ id: Date.now(), role: 'user', content: text, created_at: now, client_message_id: requestId, pending:true,...context });
  input.value = '';
  input.style.height = 'auto';
  clearComposerContext();

  const pending = readOutbox();
  pending[requestId] = context.quoted_message_id || context.mentions.length || context.media_drafts.length ? {content:text,...context} : text;
  writeOutbox(pending);
  if (!context.media_drafts.length && S.connected && S.ws && S.ws.readyState === WebSocket.OPEN) {
    try { S.ws.send(JSON.stringify({ type: 'chat', content: text, client_message_id: requestId,quoted_message_id:context.quoted_message_id,mentions:context.mentions })); }
    catch (_) { recoverReply(true); }
  } else recoverReply(true);
  // An OPEN mobile socket may already be dead without emitting close/received.
  // Retry the durable receipt over HTTP with the same idempotency key.
  setTimeout(()=>{ if (S.latestClientMessageId===requestId && readOutbox()[requestId]) recoverReply(true); },1500);
  S.sending = true;
  updateContinueButton();
  scrollBottom();
  // 键盘弹起时视口会变小，待底部重新滚动，避免新消息被掩住
  setTimeout(() => {
    syncViewport();
    if (wasAtBottom) scrollBottom();
  }, 320);
}

/* ---------- 事件绑定 ---------- */

$('btn-group-continue').onclick=continueGroup;
$('usage-refresh').onclick = refreshUsage;
$('btn-search').onclick = openSearch;
$('btn-search-close').onclick = closeSearch;
$('btn-back-live').onclick = backToLive;
$('btn-jump-latest').onclick = () => {
  if(S.quoteReturn){returnToQuote();return;}
  if(S.hasNewer || S.viewMode!=='live'){backToLive();return;}
  S.newCount = 0;
  wasAtBottom = true;
  anchorBottom();
  updateJumpButton();
};

/* ---------- 新页面导航 ---------- */

$('btn-back-list').onclick = () => showView('messages');
$('btn-avatar').onclick = () => openProfile(S.user, S.persona);
$('btn-profile-back').onclick = () => showView(S.profileFrom || 'chat');
$('btn-memory-back').onclick = () => showView('profile');
$('btn-relation-back').onclick = () => showView('profile');
$('btn-new-conv').onclick = toggleCreateMenu;
$('create-persona-action').onclick=openCreatePersona;
$('create-group-action').onclick=openCreateGroup;
$('group-save').onclick=createGroup;
$('btn-group-settings').onclick=openGroupSettings;
$('group-delete').onclick=deleteGroup;
$('archived-restore').onclick=()=>runArchivedAction('restore');
$('archived-purge').onclick=()=>runArchivedAction('purge');
$('contact-list').addEventListener('scroll',()=>closeArchivedActions(),{passive:true});
document.addEventListener('pointerdown',event=>{if(!event.target.closest?.('#archived-actions,.archived-more'))closeArchivedActions();});
window.addEventListener('resize',()=>closeArchivedActions());
$('archived-actions').addEventListener('keydown',event=>{
  if(event.key==='Tab'){closeArchivedActions(true);return;}
  const items=Array.from($('archived-actions').querySelectorAll('button'));
  const index=items.indexOf(document.activeElement);
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
    event.preventDefault();
    const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:items.length-1))%items.length;
    items[next]?.focus({preventScroll:true});
  }
});
$('btn-mention-all').onclick=()=>insertMentionShortcut((S.group?.members || []).map(m=>m.persona_id));
$('group-proactive-enabled').onchange=saveGroupProactive;
$('group-members-add').onclick=()=>{if(groupMemberEdit){groupMemberEdit.adding=true;groupMemberEdit.selected.clear();renderGroupMembers();}};
$('group-members-cancel').onclick=()=>{if(groupMemberEdit){groupMemberEdit.adding=false;groupMemberEdit.selected.clear();renderGroupMembers();}};
$('group-members-save').onclick=()=>changeGroupMembers('POST');
$('chat-sync-retry').onclick=()=>loadHistory(true,{keepScroll:!wasAtBottom});
$('group-cancel').onclick=()=> $('dialog-group').classList.add('hidden');
$('composer-quote-cancel').onclick=()=>{S.quote=null;renderComposerQuote();$('input').focus();};
$('message-quote-action').onclick=()=>{if(messageActionTarget)selectQuote(messageActionTarget);};
$('message-copy-action').onclick=copyMessage;
$('message-voice-action').onclick=()=>{
  const message=messageActionTarget,element=messageActionEl;closeMessageActions();
  if(message?.role==='assistant' && element)mediaComposer.requestVoice(element,message);
};
$('message-transcript-action').onclick=()=>{
  const message=messageActionTarget,element=messageActionEl;closeMessageActions();
  if(message && element){mediaComposer.toggleTranscript(element,message);if(wasAtBottom)requestAnimationFrame(()=>anchorBottom());}
};
$('message-voice-error-action').onclick=()=>{
  const error=messageActionTarget && mediaComposer.speechState(messageActionTarget)?.error;closeMessageActions();if(error)toast(error,6000);
};
$('message-mention-action').onclick=()=>{
  const message=messageActionTarget;closeMessageActions();
  if(S.group && message?.role==='assistant')insertMentionShortcut([message.sender_id]);
};
$('mention-close').onclick=()=>closeMentionPicker();
$('mention-multi').onclick=()=>{
  if(!mentionState)return;
  if(mentionState.multi)pickMentions([...mentionState.selected]);
  else{mentionState.multi=true;renderMentionMembers();}
};
$('mention-search').addEventListener('input',renderMentionMembers);
$('input').addEventListener('input',mentionInput);
$('input').addEventListener('beforeinput',mentionBeforeInput);
$('chat').addEventListener('scroll',()=>{activePressCancel?.();if(messageActionTarget)positionMessageActions();},{passive:true});
$('mention-sheet').addEventListener('click',event=>{if(event.target===$('mention-sheet'))closeMentionPicker();});
$('dialog-group').addEventListener('click',event=>{if(event.target===$('dialog-group'))$('dialog-group').classList.add('hidden');});
$('dialog-group-settings').addEventListener('click',event=>{if(event.target===$('dialog-group-settings'))$('dialog-group-settings').classList.add('hidden');});
document.addEventListener('pointerdown',event=>{if(!event.target.closest?.('#message-actions,.message-selected .body'))closeMessageActions();});
document.addEventListener('selectionchange',()=>{
  const selection=window.getSelection?.(),body=messageActionEl?.querySelector('.body');
  if(selection && !selection.isCollapsed && body?.contains(selection.anchorNode) && body.contains(selection.focusNode))messageSelectedText=selection.toString();
});
document.addEventListener('pointerdown',event=>{if(!event.target.closest?.('.nav-actions'))closeCreateMenu();});
$('btn-new-conv').addEventListener('keydown',event=>{
  if(event.key==='ArrowDown'){event.preventDefault();if($('create-menu').classList.contains('hidden'))toggleCreateMenu();else $('create-persona-action').focus();}
});
$('create-menu').addEventListener('keydown',event=>{
  const items=Array.from($('create-menu').querySelectorAll('button'));
  const index=items.indexOf(document.activeElement);
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
    event.preventDefault();
    const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:items.length-1))%items.length;
    items[next]?.focus();
  }
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    closeArchivedActions(true);
    closeCreateMenu(!$('create-menu').classList.contains('hidden'));
    closeMessageActions();closeMentionPicker(false);$('dialog-group').classList.add('hidden');$('dialog-group-settings').classList.add('hidden');
  }
  if(event.key==='Tab'){
    const panel=!$('mention-sheet').classList.contains('hidden') ? $('mention-sheet') : !$('dialog-group').classList.contains('hidden') ? $('dialog-group') : !$('dialog-group-settings').classList.contains('hidden') ? $('dialog-group-settings') : null;
    if(!panel)return;
    const items=Array.from(panel.querySelectorAll('button:not(:disabled),input:not(:disabled)'));
    if(!items.length)return;
    const first=items[0],last=items[items.length-1];
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
$('btn-cal-close').onclick = closeCalendar;
$('cal-scroll').addEventListener('scroll', () => {
  const el = $('cal-scroll');
  if (el.scrollTop < 140) loadOlderMonths();
  updateCalTitle();
});
$('btn-cal-today').onclick = () => {
  const cur = $('cal-scroll').querySelector(`.cal-month[data-month="${S.calCurMonth}"]`);
  if (cur) $('cal-scroll').scrollTo({ top: cur.offsetTop, behavior: 'smooth' });
};

document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => {
    showView(tab.dataset.view);
    if (tab.dataset.view === 'contacts') renderContacts();
  };
});

$('input').addEventListener('input', (e) => {
  const el = e.target;
  const keepLatest = shouldFollowLatest();
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
  if (keepLatest) anchorBottom();
});
$('input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});

/* Let visualViewport report native keyboard panning. Forcing window.scrollTo
   during focus fights that panning and can repeatedly resize/anchor the chat. */
$('input').addEventListener('focus', () => {
  keyboardStickUntil = shouldFollowLatest() ? Date.now() + 750 : 0;
  queueViewportSync();
});

$('search-input').addEventListener('input', (e) => {
  clearTimeout(S.searchTimer);
  const q = e.target.value;
  S.searchTimer = setTimeout(() => doSearch(q), 300);
});
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { clearTimeout(S.searchTimer); doSearch(e.target.value); }
});
document.querySelectorAll('.search-tabs .chip').forEach((c) => {
  c.onclick = () => {
    document.querySelectorAll('.search-tabs .chip').forEach((x) => x.classList.remove('active'));
    c.classList.add('active');
    S.searchScope = c.dataset.scope;
    doSearch($('search-input').value);
  };
});

$('toggle-thinking').addEventListener('change', async (e) => {
  S.showThinking = e.target.checked;
  try {
    await api(`/api/settings/${encodeURIComponent(S.user)}/${encodeURIComponent(S.persona)}`, {
      method: 'PUT',
      body: JSON.stringify({ show_thinking: S.showThinking }),
    });
    if (S.viewMode === 'live') {
      // 重拉这一页（带/不带 think），并保持用户正在看的位置
      await loadHistory(true, { withThinking: S.showThinking, keepScroll: true });
    } else {
      rerenderKeepScroll();
    }
    toast(S.showThinking ? '会显示 TA 的思考过程' : '不显示思考过程');
  } catch (err) { toast('设置失败'); }
});

$('login-form').onsubmit = async (event) => {
  event.preventDefault();
  const button = $('login-submit');
  if (button.disabled) return;
  button.disabled = true; ++bootRequest;
  try {
    await api('/api/auth/login', {method:'POST', body:JSON.stringify({username:$('login-username').value.trim(), password:$('login-password').value})});
    $('login-password').value = '';
    const device = await navigator.serviceWorker?.getRegistration?.();
    const oldSubscription = await device?.pushManager?.getSubscription?.();
    if (oldSubscription && !await oldSubscription.unsubscribe()) throw new Error('旧设备通知未关闭，请重试登录');
    $('gate-error').textContent = '';
    await boot();
  } catch (error) { $('gate-error').textContent = error.status ? error.message : '暂时无法连接，请稍后重试'; }
  finally { button.disabled = false; }
};
$('password-form').onsubmit = async (event) => {
  event.preventDefault();
  if ($('password-new').value !== $('password-confirm').value) { $('gate-error').textContent = '两次新密码不一致'; return; }
  const button = $('password-submit');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api('/api/auth/password', {method:'POST', body:JSON.stringify({current_password:$('password-current').value, new_password:$('password-new').value})});
    $('password-current').value = $('password-new').value = $('password-confirm').value = '';
    await finishLocalLogout();
  } catch (error) { $('gate-error').textContent = error.message; }
  finally { button.disabled = false; }
};
async function finishLocalLogout() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration?.();
    const subscription = await registration?.pushManager?.getSubscription?.();
    await subscription?.unsubscribe();
  } catch (_) {}
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('companion-outbox:') || key.startsWith('companion-group-outbox:') || key.startsWith('ce_group_continue:') || key.startsWith('ce_read_') || ['ce_pin','ce_user','ce_persona'].includes(key)) localStorage.removeItem(key);
  }
  await invalidateAccess();
  location.replace('/');
}
async function logout() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration?.();
    const subscription = await registration?.pushManager?.getSubscription?.();
    await api('/api/auth/logout', {method:'POST', body:JSON.stringify({endpoint:subscription?.endpoint || ''})});
    try { await subscription?.unsubscribe(); } catch (_) {}
    await finishLocalLogout();
  } catch (error) { toast('退出未完成：' + error.message); }
}
$('btn-password').onclick = () => showPasswordForm();
$('login-retry').onclick = () => boot();
$('btn-logout').onclick = () => logout();
$('password-cancel').onclick = cancelPasswordForm;

/* 角色设定对话框 */
$('btn-persona-cancel').onclick = () => closePersonaDialog();
$('btn-persona-save').onclick = savePersona;
$('btn-persona-voice').onclick = choosePersonaVoice;
// 点遮罩关闭（右上角不放叉号——底部的"取消"已经够了）
$('dialog-persona').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closePersonaDialog();
});

/* 往上滑到顶 → 加载更早的 */
function beginChatGesture(event={}) {
  if(event.type==='pointerdown' && event.pointerType==='touch')return;
  const point=event.touches?.[0] || event;
  keyboardStickUntil=0;chatScrollEpoch++;
  if(!chatGesture)chatGesture={x:point.clientX,y:point.clientY,dragging:false,
    selection:!!messageActionEl && !!event.target?.closest?.('.message-selected .body')};
}
function moveChatGesture(event) {
  if(!chatGesture)return;
  if(chatGesture.selection)return;
  const point=event.touches?.[0] || event;
  if(Math.hypot(point.clientX-chatGesture.x,point.clientY-chatGesture.y)<8)return;
  chatGesture.dragging=true;chatScrollHoldUntil=Date.now()+450;wasAtBottom=false;
  closeMessageActions();activePressCancel?.();
  if(document.activeElement===$('input'))$('input').blur();
  queueViewportSync();
}
function endChatGesture() {
  if(chatGesture?.dragging)chatScrollHoldUntil=Date.now()+450;
  chatGesture=null;
}
for(const type of ['touchstart','pointerdown'])$('chat').addEventListener(type,beginChatGesture,{passive:true});
for(const type of ['touchmove','pointermove'])$('chat').addEventListener(type,moveChatGesture,{passive:true});
for(const type of ['touchend','touchcancel','pointerup'])$('chat').addEventListener(type,endChatGesture,{passive:true});
for(const type of ['touchend','touchcancel','pointerup'])document.addEventListener(type,endChatGesture,{passive:true});
$('chat').addEventListener('pointercancel',event=>{if(event.pointerType!=='touch')endChatGesture();},{passive:true});
$('chat').addEventListener('wheel',()=>{
  keyboardStickUntil=0;chatScrollEpoch++;chatScrollHoldUntil=Date.now()+450;wasAtBottom=false;
  closeMessageActions();
  if(document.activeElement===$('input'))$('input').blur();
},{passive:true});
$('chat').addEventListener('scroll', () => {
  const box = $('chat');
  if (box.scrollTop < 80) loadOlder();
  if(box.scrollHeight-box.scrollTop-box.clientHeight<160)loadNewer();
  // 记住是否贴在底部（发送时不要把用户拉走）
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  wasAtBottom = chatGesture?.dragging || Date.now()<chatScrollHoldUntil ? false
    : atBottom || (Date.now() < keyboardStickUntil && S.view === 'chat' && S.viewMode === 'live');
  // 自己滑回底部了 → 角标清零
  if (atBottom) { S.newCount = 0; markVisibleChatRead(); }
  updateJumpButton();
});

/* 点聊天区 → 收起键盘
   手机用户的习惯：点聊天区就把键盘收起来。
   这样保护下的空间能够多展示几条聊天记录。 */
$('chat').addEventListener('click', (e) => {
  if (e.target.closest('details, summary, a, button')) return;
  const input = $('input');
  if (document.activeElement === input) {
    input.blur();
    setTimeout(syncViewport, 80);
  }
});

document.addEventListener('visibilitychange', () => {
  syncGroupPresence();
  if (document.visibilityState === 'visible') {
    // 手机后台的旧 socket 可能看似 OPEN；新连接的 ready 会恢复正式消息和任务状态。
    connect();
    recoverReply(true);
    loadConvs();
    if (S.view === 'relation' && S.relationPersona) {
      const target = S.relationPersona;
      api(`/api/persona/${enc(target.user)}/${enc(target.persona)}`).then(info => {
        if (S.view === 'relation' && S.relationPersona === target) {
          rememberPersona(target.user,target.persona,info);
          renderRelationIfOpen(target.user,target.persona);
        }
      }).catch(() => {});
    }
  } else {
    cacheChatWindow();
    stopReplyRecovery();
  }
});

// Safari-family browsers can restore a frozen page from the back/forward cache
// without a new websocket ready event. HTTP recovery does not depend on it.
window.addEventListener('pageshow', () => { syncGroupPresence();if (S.user && (S.persona || S.group)) recoverReply(true); });
window.addEventListener('pagehide', () => {cacheChatWindow();releaseGroupPresence();});
window.addEventListener('online', () => { if (S.user && (S.persona || S.group)) { connect(); recoverReply(true); } });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker?.addEventListener?.('message', event => {
    if (event.data?.type!=='notification_open' || $('app').classList.contains('hidden') || !S.user) return;
    let url;
    try {url=new URL(event.data.url,location.href);} catch(error) {return;}
    if (url.origin!==new URL(location.href).origin || url.pathname!=='/') return;
    const user=url.searchParams.get('user'), persona=url.searchParams.get('persona');
    event.ports?.[0]?.postMessage({handled:true});
    const groupId=Number(url.searchParams.get('conversation_id'));
    if(Number.isSafeInteger(groupId) && groupId>0){
      if(user && user!==S.account?.user_id){toast('请使用对应账号打开会话');return;}
      openGroup(groupId);return;
    }
    if (!user || !persona) {showView('messages');return;}
    if (!S.users.some(item=>item.id===user && (item.personas||[]).includes(persona))) {toast('该会话暂不可用');return;}
    openChat(user,persona).catch(()=>toast('暂时无法打开会话'));
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => { /* 非 HTTPS 会失败 */ });
  });
}

syncViewport();
boot();


async function purgePersona(user,persona,button) {
  const name=(S.archived || []).find(p=>p.persona_id===persona)?.name || persona;
  if(!confirm(`彻底删除「${name}」？\n\n将永久删除角色设定、私聊和记忆，无法恢复。群聊中的历史发言仍保留。删除后可重新创建同名角色。`))return;
  const actor=S.account?.csrf_token;button.disabled=true;
  try {
    await api(`/api/persona/${enc(user)}/${enc(persona)}/permanent`,{method:'DELETE'});
    if(actor!==S.account?.csrf_token)return;
    conversationCache.remove(cacheOwner(),personaScope(user,persona));
    composerDrafts.delete(personaScope(user,persona));localStorage.removeItem(outboxKey(user,persona));
    localStorage.removeItem('ce_read_'+pkey(user,persona));delete S.summaries[pkey(user,persona)];
    S.archived=(S.archived || []).filter(p=>p.persona_id!==persona);
    const owner=S.users.find(u=>u.id===user);if(owner?.persona_names)delete owner.persona_names[persona];
    renderContacts();renderMe();toast('已彻底删除，可以重新创建同名角色');
  } catch(error){if(actor===S.account?.csrf_token){button.disabled=false;toast('删除失败：'+error.message);}}
}

function bindPin(toggle,user,persona,groupId=null) {
  const request=toggle.pinRequest=(toggle.pinRequest || 0)+1;
  const actor=S.account?.csrf_token,scope=groupId ? `/api/groups/${groupId}` : personaScope(user,persona);
  const current=()=>request===toggle.pinRequest && actor===S.account?.csrf_token && toggle.isConnected && (groupId ? ! $('dialog-group-settings').classList.contains('hidden') && S.group?.id===groupId : S.profilePersona?.user===user && S.profilePersona?.persona===persona);
  const item=()=>S.convs.find(c=>c.user===user && (groupId ? c.group_id===groupId : c.persona===persona));
  let enabled=!!item()?.pinned;toggle.checked=enabled;toggle.disabled=true;
  api(scope+'/pin').then(state=>{if(current()){enabled=state.enabled;toggle.checked=enabled;toggle.disabled=false;}})
    .catch(()=>{if(current())toast('置顶设置暂未同步，请重新打开');});
  toggle.onchange=async()=>{
    const next=toggle.checked;toggle.disabled=true;
    try {
      const state=await api(scope+'/pin',{method:'PUT',body:JSON.stringify({enabled:next})});
      if(actor!==S.account?.csrf_token)return;
      S.pinRevision=(S.pinRevision || 0)+1;
      enabled=state.enabled;const c=item();if(c)c.pinned=enabled;
      if(groupId && S.group?.id===groupId)S.group.pinned=Number(enabled);
      renderConvs();
    }catch(error){if(current())toast('设置失败：'+error.message);}
    finally{if(current()){toggle.checked=enabled;toggle.disabled=false;}}
  };
}
