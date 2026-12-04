const byId = (id) => document.getElementById(id);
const app = document.querySelector('.app');
const workspace = byId('workspace');
const welcome = byId('welcome');
const conversation = byId('conversation');
const historyList = byId('history-list');
const messages = byId('messages');
const input = byId('message');
const composer = byId('chat-form');
const scrollArea = byId('scroll-area');
const jump = byId('jump-latest');
const send = byId('send');
const stop = byId('stop');
const retry = byId('retry');
const connection = byId('connection-dialog');
const accessInput = byId('access-code');
const connectButton = byId('connect-button');
const disconnectButton = byId('disconnect-button');
const deleteDialog = byId('delete-dialog');
const deleteButton = byId('delete-chat');
const drawerToggle = document.querySelector('.sidebar-toggle');
const drawerClose = document.querySelector('.sidebar-close');
const scrim = document.querySelector('.sidebar-scrim');
const drawerMedia = matchMedia('(max-width: 860px)');
const storageKey = 'wenyu.conversations.v1';

let chats = [];
let currentId = null;
let request = null;
let access = '';
let config = null;
let drawerOpen = false;
let storageFailed = false;
let connectionRequest = null;
const drafts = new Map();

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(saved)) chats = saved.slice(0, 30);
} catch {
  // A new conversation can still run when browser storage is unavailable.
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function announce(text) {
  byId('announcement').textContent = text;
}

function currentChat() {
  return chats.find((chat) => chat.id === currentId);
}

function saveChats() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(chats));
  } catch {
    if (storageFailed) return;
    storageFailed = true;
    byId('storage-note').textContent = '此浏览器未能保存新的历史记录。';
    announce('此浏览器未能保存新的历史记录。');
  }
}

function renderHistory() {
  byId('history-empty').hidden = chats.length > 0;
  historyList.replaceChildren();
  for (const chat of chats) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const title = document.createElement('span');
    button.type = 'button';
    button.className = 'history-item';
    button.title = chat.title;
    button.setAttribute('aria-current', String(chat.id === currentId));
    title.textContent = chat.title;
    button.append(icon('chat'), title);
    button.addEventListener('click', () => selectChat(chat.id, true));
    item.append(button);
    historyList.append(item);
  }
}

function makeMessage(message) {
  const item = document.createElement('li');
  item.className = 'message ' + message.role;
  const label = document.createElement('div');
  label.className = 'message-label';
  if (message.role === 'assistant') {
    const avatar = document.createElement('img');
    avatar.src = '/mark.svg';
    avatar.alt = '';
    avatar.width = 26;
    avatar.height = 26;
    label.append(avatar);
  }
  label.append(message.role === 'user' ? '你' : '问隅');
  const body = document.createElement('div');
  body.className = 'message-body';
  body.textContent = message.content;
  item.append(label, body);
  if (message.role === 'assistant' && message.content) {
    if (message.state !== 'done') {
      const note = document.createElement('p');
      note.className = 'partial-note';
      note.textContent = message.state === 'stopped' ? '已停止生成 · 部分回复' : '回复未完成';
      item.append(note);
    }
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'icon-button';
    copy.setAttribute('aria-label', '复制回复');
    copy.title = '复制回复';
    copy.append(icon('copy'));
    let copiedTimer;
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(message.content);
        copy.title = '已复制';
        copy.classList.add('is-copied');
        copy.replaceChildren(icon('check'));
        announce('回复已复制。');
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
          copy.title = '复制回复';
          copy.classList.remove('is-copied');
          copy.replaceChildren(icon('copy'));
        }, 1400);
      } catch {
        updateFeedback('复制失败，请选择回复文本手动复制。');
      }
    });
    actions.append(copy);
    item.append(actions);
  }
  return item;
}

function updateFeedback(override) {
  const latest = currentChat()?.messages.at(-1);
  const text = override ?? latest?.error ?? '';
  byId('chat-feedback').hidden = !text;
  byId('chat-error').textContent = text;
  retry.hidden = !(latest?.error && !request);
}

function renderChat() {
  const chat = currentChat();
  welcome.hidden = Boolean(chat);
  conversation.hidden = !chat;
  deleteButton.hidden = !chat;
  deleteButton.disabled = Boolean(request);
  messages.replaceChildren();
  if (chat) {
    byId('conversation-title').textContent = chat.title;
    for (const message of chat.messages) {
      if (message.content) messages.append(makeMessage(message));
    }
  }
  updateFeedback();
}

function updateComposer() {
  input.disabled = config === null;
  input.readOnly = Boolean(request);
  send.hidden = Boolean(request);
  send.disabled = Boolean(request) || input.disabled || !input.value.trim();
  stop.hidden = !request;
  byId('new-chat').disabled = Boolean(request);
  deleteButton.disabled = Boolean(request);
  for (const button of historyList.querySelectorAll('button')) button.disabled = Boolean(request);
}

function syncScroll() {
  jump.hidden = !currentChat() || scrollArea.scrollHeight - scrollArea.scrollTop - scrollArea.clientHeight <= 48;
}

function scrollToEnd() {
  scrollArea.scrollTop = scrollArea.scrollHeight;
  syncScroll();
}

function selectChat(id, updateUrl, focus = true) {
  if (request && id !== currentId) {
    if (location.hash !== '#' + currentId) history.replaceState(null, '', '#' + currentId);
    return;
  }
  drafts.set(currentId, input.value);
  currentId = chats.some((chat) => chat.id === id) ? id : null;
  if (updateUrl) {
    const url = currentId ? '#' + currentId : location.pathname + location.search;
    if (url !== (location.hash || location.pathname + location.search)) history.pushState(null, '', url);
  }
  input.value = drafts.get(currentId) || '';
  if (drawerOpen) setDrawer(false, false);
  renderHistory();
  renderChat();
  updateComposer();
  scrollToEnd();
  if (focus) input.focus({preventScroll: true});
}

function setDrawer(open, restore = true) {
  drawerOpen = open;
  app.dataset.sidebarOpen = String(open);
  drawerToggle.setAttribute('aria-expanded', String(open));
  workspace.inert = open;
  scrim.hidden = !open;
  if (open) drawerClose.focus();
  else if (restore && drawerMedia.matches) drawerToggle.focus();
}

function renderConfig() {
  const ready = config?.ready;
  const model = config?.model || '模型连接';
  const status = config === null ? '正在读取配置…'
    : config.unavailable ? '无法读取配置'
    : !ready ? '待部署者配置'
    : access ? '已连接' : '等待访问口令';
  byId('top-model').textContent = model;
  byId('model-button').title = model + ' · ' + status;
  byId('model-button').setAttribute('aria-label', model + '，' + status + '，打开连接设置');
  byId('sidebar-status').textContent = status;
  byId('dialog-model').textContent = model;
  byId('dialog-status').textContent = status;
  document.querySelector('.status-dot').dataset.connected = String(Boolean(access && ready));
  accessInput.disabled = !ready || Boolean(access);
  connectButton.disabled = !ready || Boolean(connectionRequest);
  connectButton.hidden = Boolean(access);
  disconnectButton.hidden = !access;
  byId('connection-hint').textContent = config?.unavailable ? '无法连接应用服务，请稍后重新打开设置。'
    : !ready ? '请部署者配置模型 API 密钥、访问口令及模型地址。'
    : access ? '当前页面已获得访问权限。' : '请输入部署者提供的访问口令。';
  updateComposer();
}

async function loadConfig() {
  try {
    const response = await fetch('/api/config', {signal: AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error();
    config = await response.json();
  } catch {
    config = {ready: false, unavailable: true};
  }
  renderConfig();
}

function openConnection() {
  accessInput.value = '';
  accessInput.removeAttribute('aria-invalid');
  byId('connection-error').textContent = '';
  if (config?.unavailable || (config && !config.ready)) void loadConfig();
  const fromDrawer = drawerOpen;
  if (fromDrawer) setDrawer(false, false);
  connection.showModal();
  if (!accessInput.disabled) accessInput.focus();
  if (fromDrawer) connection.addEventListener('close', () => drawerToggle.focus(), {once: true});
}

byId('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (connectionRequest || !config?.ready) return;
  const code = accessInput.value.trim();
  const errorOutput = byId('connection-error');
  errorOutput.textContent = '';
  accessInput.removeAttribute('aria-invalid');
  if (!code || !/^[\x21-\x7e]+$/.test(code)) {
    errorOutput.textContent = '请输入无空格的访问口令，使用英文字母、数字或符号。';
    accessInput.setAttribute('aria-invalid', 'true');
    accessInput.focus();
    return;
  }
  const controller = new AbortController();
  connectionRequest = controller;
  connectButton.disabled = true;
  connectButton.textContent = '连接中…';
  let verified = false;
  try {
    const response = await fetch('/api/access', {
      method: 'POST',
      headers: {'X-Chat-Access': code},
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    });
    if (response.status === 401) {
      errorOutput.textContent = '访问口令无效，请重新输入。';
      accessInput.setAttribute('aria-invalid', 'true');
      accessInput.focus();
    } else if (response.ok) {
      access = code;
      verified = true;
    } else {
      throw new Error();
    }
  } catch {
    if (!controller.signal.aborted) errorOutput.textContent = '暂时无法验证口令，请重试。';
  } finally {
    connectionRequest = null;
    connectButton.textContent = '连接模型';
    renderConfig();
  }
  if (verified) {
    accessInput.value = '';
    connection.close();
    if (input.value.trim()) input.focus({preventScroll: true});
    announce('访问口令已验证，可以发送消息。');
  }
});

connection.addEventListener('close', () => {
  connectionRequest?.abort();
  accessInput.value = '';
});
disconnectButton.addEventListener('click', () => {
  access = '';
  renderConfig();
  accessInput.focus();
  announce('已断开连接。');
});

function modelContext(chat, prompt) {
  const context = [{role: 'user', content: prompt}];
  let budget = 36_000 - prompt.length;
  for (let index = chat.messages.length - 4; index >= 0 && context.length < 39; index -= 2) {
    const user = chat.messages[index];
    const answer = chat.messages[index + 1];
    if (answer.state !== 'done') continue;
    const size = user.content.length + answer.content.length;
    if (size > budget) break;
    budget -= size;
    context.unshift({role: 'user', content: user.content}, {role: 'assistant', content: answer.content});
  }
  return context;
}

async function readReply(response, onDelta) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let complete = false;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.error) return event.error;
        if (event.done) complete = true;
        if (event.delta) onDelta(event.delta);
      }
    }
    return complete ? '' : '连接中断，请重试。';
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function generate(chat, user, answer) {
  const controller = new AbortController();
  request = controller;
  answer.content = '';
  answer.state = 'pending';
  answer.error = '';
  renderChat();
  updateComposer();
  announce('正在等待模型回复。');
  const pending = makeMessage({role: 'assistant', content: ''});
  const body = pending.querySelector('.message-body');
  body.textContent = '正在等待模型回复…';
  pending.classList.add('pending');
  messages.append(pending);
  scrollToEnd();
  let frame = 0;
  let followReply = true;
  let errorText = '无法连接应用服务，请重试。';

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Chat-Access': access},
      body: JSON.stringify({messages: modelContext(chat, user.content)}),
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401) {
        access = '';
        renderConfig();
      }
      const payload = await response.json().catch(() => null);
      errorText = payload?.error || '请求未完成，请重试。';
      throw new Error();
    }
    const streamError = await readReply(response, (delta) => {
      answer.content += delta;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        followReply = jump.hidden;
        body.textContent = answer.content;
        pending.classList.remove('pending');
        if (followReply) scrollToEnd();
        else syncScroll();
        frame = 0;
      });
    });
    if (streamError) {
      errorText = streamError;
      throw new Error();
    }
    answer.state = 'done';
    announce('回复已完成。');
  } catch {
    const stopped = controller.signal.aborted;
    answer.state = stopped ? 'stopped' : 'failed';
    answer.error = stopped ? '已停止生成。' : errorText;
  } finally {
    cancelAnimationFrame(frame);
    followReply = jump.hidden;
    const focusStop = document.activeElement === stop;
    const focusInsideMessages = messages.contains(document.activeElement);
    const previousOffset = scrollArea.scrollTop;
    request = null;
    saveChats();
    pending.remove();
    if (answer.content) messages.append(makeMessage(answer));
    updateFeedback();
    updateComposer();
    if (followReply && !focusInsideMessages) scrollToEnd();
    else {
      scrollArea.scrollTop = previousOffset;
      syncScroll();
    }
    if (focusStop) input.focus({preventScroll: true});
  }
}

function ensureAccess() {
  if (access && config?.ready) return true;
  openConnection();
  return false;
}

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  const content = input.value.trim();
  if (!content || request || !ensureAccess()) return;
  let chat = currentChat();
  if (!chat) {
    const title = content.replace(/\s+/g, ' ');
    chat = {id: crypto.randomUUID(), title: title.length > 54 ? title.slice(0, 54) + '…' : title, messages: []};
    chats.unshift(chat);
    if (chats.length > 30) chats.length = 30;
    drafts.delete(null);
    currentId = chat.id;
    history.pushState(null, '', '#' + currentId);
  }
  const user = {role: 'user', content};
  const answer = {role: 'assistant', content: '', state: 'pending'};
  chat.messages.push(user, answer);
  if (chat.messages.length > 80) chat.messages.splice(0, 2);
  input.value = '';
  drafts.delete(currentId);
  renderHistory();
  if (document.activeElement === send) input.focus({preventScroll: true});
  void generate(chat, user, answer);
});

input.addEventListener('input', updateComposer);
input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!send.disabled) composer.requestSubmit();
});
for (const prompt of document.querySelectorAll('.prompt')) {
  prompt.addEventListener('click', () => {
    input.value = prompt.dataset.prompt;
    updateComposer();
    input.focus({preventScroll: true});
  });
}
retry.addEventListener('click', () => {
  const chat = currentChat();
  if (!chat || request || !ensureAccess()) return;
  const [user, answer] = chat.messages.slice(-2);
  input.focus({preventScroll: true});
  void generate(chat, user, answer);
});
stop.addEventListener('click', () => request?.abort());
byId('new-chat').addEventListener('click', () => selectChat(null, true));
deleteButton.addEventListener('click', () => {
  deleteDialog.returnValue = 'cancel';
  deleteDialog.showModal();
});
deleteDialog.addEventListener('close', () => {
  if (deleteDialog.returnValue !== 'delete') return;
  chats = chats.filter((chat) => chat.id !== currentId);
  input.value = '';
  selectChat(null, true);
  saveChats();
  announce('对话已删除。');
});
byId('model-button').addEventListener('click', openConnection);
byId('sidebar-connection').addEventListener('click', openConnection);
document.querySelector('[data-close="connection"]').addEventListener('click', () => connection.close());
drawerToggle.addEventListener('click', () => setDrawer(!drawerOpen));
drawerClose.addEventListener('click', () => setDrawer(false));
scrim.addEventListener('click', () => setDrawer(false));
drawerMedia.addEventListener('change', () => { if (!drawerMedia.matches && drawerOpen) setDrawer(false); });
document.addEventListener('keydown', (event) => {
  if (!drawerOpen) return;
  if (event.key === 'Escape') setDrawer(false);
  if (event.key === 'Tab') {
    const first = drawerClose;
    const last = byId('sidebar-connection');
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
scrollArea.addEventListener('scroll', syncScroll, {passive: true});
jump.addEventListener('click', () => {
  scrollToEnd();
  input.focus({preventScroll: true});
});
addEventListener('hashchange', () => {
  if (location.hash !== '#message') selectChat(location.hash.slice(1), false, false);
});
addEventListener('beforeunload', (event) => {
  if (!request && !input.value.trim() && ![...drafts.values()].some((draft) => draft.trim())) return;
  event.preventDefault();
  event.returnValue = true;
});

selectChat(location.hash.slice(1), false, false);
void loadConfig();
