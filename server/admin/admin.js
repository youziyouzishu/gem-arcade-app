const games = {
  escape: { name: '星舰撤离', mark: '✦' },
  guardian: { name: '星图守卫', mark: '✧' },
  gold: { name: '点金试炼', mark: '◆' },
  boxes: { name: '星匣寻宝', mark: '▣' },
};

const numberFormat = new Intl.NumberFormat('zh-CN');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const gate = document.getElementById('gate');
const gateLoading = document.getElementById('gate-loading');
const loginForm = document.getElementById('login-form');
const adminKey = document.getElementById('admin-key');
const loginError = document.getElementById('login-error');
const loginButton = document.getElementById('login-button');
const shell = document.getElementById('shell');
const notice = document.getElementById('notice');
const refreshButton = document.getElementById('refresh-button');
const logoutButton = document.getElementById('logout-button');
const playersCount = document.getElementById('count-players');
const roundsCount = document.getElementById('count-rounds');
const gemsCount = document.getElementById('count-gems');
const latestRounds = document.getElementById('latest-rounds');
const allRounds = document.getElementById('all-rounds');
const gameFilter = document.getElementById('game-filter');
const tableCount = document.getElementById('table-count');
const gameList = document.getElementById('game-list');
const navigation = document.querySelectorAll('[data-route]');
const views = {
  overview: document.getElementById('view-overview'),
  rounds: document.getElementById('view-rounds'),
  games: document.getElementById('view-games'),
};

let dashboard = null;
let busy = false;

class RequestError extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.code = body.code;
  }
}

function create(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

async function request(path, method = 'GET', body) {
  const options = { method, credentials: 'same-origin' };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(response.status, payload);
  return payload;
}

function setLoginError(message = '') {
  loginError.textContent = message;
  loginError.hidden = !message;
}

function setNotice(message = '', tone = 'info') {
  notice.textContent = message;
  notice.dataset.tone = tone;
  notice.hidden = !message;
}

function showLogin(message) {
  dashboard = null;
  playersCount.textContent = '—';
  roundsCount.textContent = '—';
  gemsCount.textContent = '—';
  latestRounds.replaceChildren();
  allRounds.replaceChildren();
  gameList.replaceChildren();
  tableCount.textContent = '';
  gameFilter.value = '';
  setNotice();
  setLoginError(message);
  loginForm.reset();
  shell.hidden = true;
  gate.hidden = false;
  gateLoading.hidden = true;
  loginForm.hidden = false;
}

function showRoute() {
  const requested = location.hash.slice(1);
  const route = Object.hasOwn(views, requested) ? requested : 'overview';
  for (const [key, view] of Object.entries(views)) view.hidden = key !== route;
  for (const link of navigation) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function statusLabel(text, tone = 'neutral') {
  const label = create('span', text, 'status');
  label.dataset.tone = tone;
  return label;
}

function renderTable(target, rounds, label, emptyMessage) {
  if (rounds.length === 0) {
    target.replaceChildren(create('p', emptyMessage, 'table-state'));
    return;
  }

  const scroll = create('div', undefined, 'table-scroll');
  const table = create('table');
  table.setAttribute('aria-label', label);
  const columns = [
    ['时间', ''], ['试玩账号', ''], ['游戏', ''], ['模式', ''],
    ['投入', 'cell-numeric'], ['返还', 'cell-numeric'], ['结果', ''],
  ];
  const heading = table.createTHead().insertRow();
  for (const [name, className] of columns) {
    const cell = create('th', name, className);
    cell.scope = 'col';
    heading.append(cell);
  }

  const body = table.createTBody();
  for (const round of rounds) {
    const row = body.insertRow();
    row.dataset.gameId = round.gameId;
    const account = create('td', round.playerId.slice(0, 8), 'cell-id');
    account.title = round.playerId;
    const outcome = create('td');
    outcome.append(statusLabel(round.won ? '胜出' : '未胜出', round.won ? 'positive' : 'neutral'));
    row.append(
      create('td', dateFormat.format(round.playedAt), 'cell-time'),
      account,
      create('td', games[round.gameId]?.name ?? round.gameId, 'cell-game'),
      create('td', round.mode === 'hard' ? '困难' : '普通'),
      create('td', numberFormat.format(round.stake), 'cell-numeric'),
      create('td', numberFormat.format(round.payout), 'cell-numeric'),
      outcome,
    );
  }
  scroll.append(table);
  target.replaceChildren(scroll);
}

function renderFilteredRounds() {
  if (!dashboard) return;
  const gameId = gameFilter.value;
  const rounds = gameId ? dashboard.rounds.filter(round => round.gameId === gameId) : dashboard.rounds;
  tableCount.textContent = `显示 ${numberFormat.format(rounds.length)} 局`;
  renderTable(allRounds, rounds, '对局记录', gameId ? '该游戏暂无对局。' : '暂无对局。');
}

function renderGameSettings() {
  const rows = Object.entries(games).map(([gameId, game]) => {
    const enabled = dashboard.enabledGames[gameId];
    const row = create('li', undefined, 'game-row');
    row.dataset.gameId = gameId;
    const title = create('div', undefined, 'game-title');
    const mark = create('span', game.mark, 'game-mark');
    mark.dataset.gameId = gameId;
    mark.setAttribute('aria-hidden', 'true');
    title.append(mark, create('h2', game.name));

    const actions = create('div', undefined, 'game-actions');
    const button = create('button', enabled ? '暂停' : '开启', 'secondary-button');
    button.type = 'button';
    button.disabled = busy;
    button.dataset.toggleGame = gameId;
    actions.append(
      statusLabel(enabled ? '已开启' : '已暂停', enabled ? 'positive' : 'paused'),
      button,
    );
    row.append(title, actions);
    return row;
  });
  gameList.replaceChildren(...rows);
}

function renderDashboard() {
  const { stats, rounds } = dashboard;
  playersCount.textContent = numberFormat.format(stats.players);
  roundsCount.textContent = numberFormat.format(stats.rounds);
  gemsCount.textContent = numberFormat.format(stats.gemsInPlay);
  renderTable(latestRounds, rounds.slice(0, 6), '最近对局', '完成第一局试玩后，记录会出现在这里。');
  renderFilteredRounds();
  renderGameSettings();
  showRoute();
  gate.hidden = true;
  shell.hidden = false;
}

function setBusy(next) {
  busy = next;
  refreshButton.disabled = next;
  logoutButton.disabled = next;
  for (const button of gameList.querySelectorAll('button')) button.disabled = next;
}

function handleDashboardError(error, fallback) {
  if (error.status === 401) {
    showLogin('登录已过期，请重新输入管理员密钥。');
    adminKey.focus();
  } else {
    setNotice(fallback, 'error');
  }
}

async function refreshDashboard() {
  if (busy) return;
  setBusy(true);
  setNotice();
  try {
    dashboard = await request('/api/admin/overview');
    renderDashboard();
    setNotice('数据已刷新。');
  } catch (error) {
    handleDashboardError(error, '刷新失败，请重试。');
  } finally {
    setBusy(false);
  }
}

async function changeGame(gameId) {
  if (busy) return;
  const enabled = !dashboard.enabledGames[gameId];
  setBusy(true);
  setNotice();
  try {
    const { enabledGames } = await request('/api/admin/games', 'PATCH', { gameId, enabled });
    dashboard.enabledGames = enabledGames;
    renderGameSettings();
    setNotice(`已${enabled ? '开启' : '暂停'}${games[gameId].name}。`);
  } catch (error) {
    handleDashboardError(error, '保存失败，请重试。');
  } finally {
    setBusy(false);
    if (dashboard && !views.games.hidden) {
      gameList.querySelector(`[data-toggle-game="${gameId}"]`).focus({ preventScroll: true });
    }
  }
}

async function logout() {
  if (busy) return;
  setBusy(true);
  setNotice();
  try {
    await request('/api/admin/logout', 'POST', {});
    showLogin();
    adminKey.focus();
  } catch (error) {
    handleDashboardError(error, '退出登录失败，请重试。');
  } finally {
    setBusy(false);
  }
}

async function login(event) {
  event.preventDefault();
  loginButton.disabled = true;
  setLoginError();
  try {
    await request('/api/admin/login', 'POST', { key: adminKey.value });
    dashboard = await request('/api/admin/overview');
    renderDashboard();
    document.querySelector('[aria-current="page"]').focus();
  } catch (error) {
    const messages = {
      ADMIN_KEY_INVALID: '管理员密钥不正确。',
      RATE_LIMITED: '登录尝试过于频繁，请稍后再试。',
    };
    setLoginError(messages[error.code] ?? '登录失败，请重试。');
    adminKey.focus();
  } finally {
    adminKey.value = '';
    loginButton.disabled = false;
  }
}

for (const [gameId, game] of Object.entries(games)) {
  gameFilter.add(new Option(game.name, gameId));
}

gameFilter.addEventListener('change', renderFilteredRounds);
gameList.addEventListener('click', event => {
  const button = event.target.closest('button[data-toggle-game]');
  if (button) changeGame(button.dataset.toggleGame);
});
loginForm.addEventListener('submit', login);
refreshButton.addEventListener('click', refreshDashboard);
logoutButton.addEventListener('click', logout);
window.addEventListener('hashchange', () => {
  showRoute();
  window.scrollTo(0, 0);
});

try {
  dashboard = await request('/api/admin/overview');
  renderDashboard();
} catch (error) {
  showLogin(error.status === 401 ? undefined : '无法读取后台数据，请重试。');
}
