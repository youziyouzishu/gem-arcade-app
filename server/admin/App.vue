<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import {
  CalendarDays, ClipboardList, FileClock, Gamepad2, Gem, LayoutGrid, Logs, Network,
  Pickaxe, RefreshCw, Settings, UserRound, UsersRound, WalletCards,
} from '@lucide/vue';
import { games, numberFormat } from './display.js';
import BusinessPanel from './BusinessPanel.vue';
import RoundTable from './RoundTable.vue';

const routes = {
  overview: { name: '总览', icon: LayoutGrid },
  rounds: { name: '对局记录', icon: Logs, description: '查看最近 50 局，可按游戏筛选。' },
  games: { name: '游戏设置', icon: Settings, description: '暂停后，玩家不能开启该游戏的新对局。已结算的记录仍可查看。' },
  orders: { name: '订单', icon: ClipboardList, description: '查看闪卡测试订单和处理退款。', business: true },
  accounts: { name: '账号与实名', icon: UsersRound, description: '查看试玩账号、推荐关系和测试实名状态。', business: true },
  ledger: { name: '余额流水', icon: WalletCards, description: '试玩宝石与闪卡奖励各自记账。', business: true },
  growth: { name: '矿机与邀请', icon: Pickaxe, description: '查看矿机产出、邀请及果实奖励。', business: true },
  guilds: { name: '工会与卡商', icon: Network, description: '审核工会申请和测试进货，查看卡商库存。', business: true },
  audit: { name: '操作记录', icon: FileClock, description: '查看最近的退款、工会及卡商进货处理结果。', business: true },
};

function currentRoute() {
  const requested = location.hash.slice(1);
  return Object.hasOwn(routes, requested) ? requested : 'overview';
}

const date = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const route = ref(currentRoute());
const activePage = computed(() => routes[route.value]);
const dashboard = ref(null);
const business = ref(null);
const businessError = ref('');
const loading = ref(true);
const busy = ref(false);
const signingIn = ref(false);
const loginKey = ref('');
const loginError = ref('');
const loginInput = ref(null);
const navigation = ref(null);
const workspace = ref(null);
const notice = ref(null);
const gameFilter = ref('');
const actionDialog = ref(null);
const confirmation = ref(null);

const recentRounds = computed(() => dashboard.value?.rounds.slice(0, 6) ?? []);
const filteredRounds = computed(() => {
  const rounds = dashboard.value?.rounds ?? [];
  return gameFilter.value ? rounds.filter(round => round.gameId === gameFilter.value) : rounds;
});

class RequestError extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.code = body.code;
  }
}

async function request(path, method = 'GET', body) {
  const options = { method, credentials: 'same-origin' };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload === null) {
    throw new RequestError(response.ok ? 502 : response.status, payload ?? {});
  }
  return payload;
}

function showLogin(message = '') {
  dashboard.value = null;
  business.value = null;
  businessError.value = '';
  gameFilter.value = '';
  notice.value = null;
  loginKey.value = '';
  loginError.value = message;
}

async function loadBusiness() {
  businessError.value = '';
  try {
    business.value = await request('/api/admin/business');
  } catch (error) {
    if (error.status === 401) throw error;
    businessError.value = '业务数据读取失败，请重试。';
  }
}

async function loadDashboard() {
  dashboard.value = await request('/api/admin/overview');
  await loadBusiness();
}

async function login() {
  if (signingIn.value) return;
  signingIn.value = true;
  busy.value = true;
  loginError.value = '';
  try {
    await request('/api/admin/login', 'POST', { key: loginKey.value });
    await loadDashboard();
    await nextTick();
    navigation.value?.querySelector('[aria-current="page"]')?.focus();
  } catch (error) {
    const messages = {
      ADMIN_KEY_INVALID: '管理员密钥不正确。',
      RATE_LIMITED: '登录尝试过于频繁，请稍后再试。',
    };
    showLogin(messages[error.code] ?? '登录失败，请重试。');
    await nextTick();
    loginInput.value?.focus();
  } finally {
    loginKey.value = '';
    signingIn.value = false;
    busy.value = false;
  }
}

async function runDashboardAction(action, fallback) {
  if (busy.value) return;
  busy.value = true;
  notice.value = null;
  try {
    await action();
  } catch (error) {
    if (error.status === 401) {
      showLogin('登录已过期，请重新输入管理员密钥。');
      await nextTick();
      loginInput.value?.focus();
    } else {
      notice.value = { text: error.status >= 400 && error.status < 500 && error.message ? error.message : fallback, tone: 'error' };
    }
  } finally {
    busy.value = false;
  }
}

function refreshDashboard() {
  return runDashboardAction(async () => {
    await loadDashboard();
    notice.value = businessError.value
      ? { text: '对局数据已刷新，业务数据读取失败。', tone: 'error' }
      : { text: '数据已刷新。', tone: 'info' };
  }, '刷新失败，请重试。');
}

async function changeGame(gameId, button) {
  await runDashboardAction(async () => {
    const enabled = !dashboard.value.enabledGames[gameId];
    const { enabledGames } = await request('/api/admin/games', 'PATCH', { gameId, enabled });
    dashboard.value.enabledGames = enabledGames;
    notice.value = { text: `已${enabled ? '开启' : '暂停'}${games[gameId].name}。`, tone: 'info' };
  }, '保存失败，请重试。');
  await nextTick();
  if (dashboard.value && route.value === 'games') button.focus({ preventScroll: true });
}

async function askConfirmation(action) {
  if (busy.value || confirmation.value) return;
  confirmation.value = action;
  await nextTick();
  actionDialog.value.showModal();
}

function executeAction() {
  const action = confirmation.value;
  actionDialog.value.close();
  return runDashboardAction(async () => {
    business.value = await request('/api/admin/business', 'POST', action.body);
    businessError.value = '';
    notice.value = { text: action.success, tone: 'info' };
    try {
      dashboard.value = await request('/api/admin/overview');
    } catch (error) {
      if (error.status === 401) throw error;
      notice.value = { text: `${action.success}总览暂未更新，请点击刷新数据。`, tone: 'info' };
    }
  }, '操作失败，请重试。');
}

function logout() {
  return runDashboardAction(async () => {
    await request('/api/admin/logout', 'POST', {});
    showLogin();
    await nextTick();
    loginInput.value?.focus();
  }, '退出登录失败，请重试。');
}

function onHashChange() {
  route.value = currentRoute();
  notice.value = null;
  window.scrollTo(0, 0);
}

onMounted(async () => {
  window.addEventListener('hashchange', onHashChange);
  busy.value = true;
  try {
    await loadDashboard();
  } catch (error) {
    showLogin(error.status === 401 ? '' : '无法读取后台数据，请重试。');
  } finally {
    busy.value = false;
    loading.value = false;
  }
});

onUnmounted(() => window.removeEventListener('hashchange', onHashChange));
</script>

<template>
  <main v-if="!dashboard" class="gate" id="gate">
    <section class="gate-card" aria-labelledby="gate-title">
      <div class="brand-mark"><Gem :size="27" aria-hidden="true" /></div>
      <p class="gate-brand">宝石游乐场</p>
      <h1 id="gate-title">管理后台</h1>
      <p v-if="loading" id="gate-loading" class="gate-description" role="status">正在检查登录状态…</p>
      <form v-else id="login-form" @submit.prevent="login">
        <label for="admin-key">管理员密钥</label>
        <input
          v-model="loginKey"
          ref="loginInput"
          id="admin-key"
          name="key"
          type="password"
          autocomplete="current-password"
          required
        >
        <p v-if="loginError" class="form-error" id="login-error" role="alert">{{ loginError }}</p>
        <button class="primary-button" id="login-button" type="submit" :disabled="signingIn">
          登录后台
        </button>
      </form>
    </section>
  </main>

  <div v-else class="shell" id="shell">
    <a href="#workspace" class="skip-link" @click.prevent="workspace?.focus()">跳到内容</a>
    <aside class="sidebar" aria-label="后台导航">
      <a class="brand" href="#overview" aria-label="宝石游乐场总览">
        <div class="brand-mark"><Gem :size="29" aria-hidden="true" /></div>
        <span class="brand-name">宝石游乐场<small>管理后台</small></span>
      </a>
      <nav ref="navigation" class="main-nav" aria-label="主要页面">
        <a
          v-for="(item, id) in routes"
          :key="id"
          :href="`#${id}`"
          :data-route="id"
          :aria-current="route === id ? 'page' : undefined"
        >
          <component :is="item.icon" class="nav-icon" aria-hidden="true" />{{ item.name }}
        </a>
      </nav>
    </aside>

    <main class="workspace" ref="workspace" id="workspace" tabindex="-1">
      <div class="workspace-inner">
        <header class="workspace-header">
          <h1 class="workspace-title" :id="`${route}-title`">{{ route === 'overview' ? '管理后台' : activePage.name }}</h1>
          <div class="header-actions">
            <span class="environment">试玩环境</span>
            <time class="date-chip" :datetime="date"><CalendarDays :size="15" aria-hidden="true" />{{ date }}</time>
            <button class="secondary-button" id="refresh-button" type="button" :disabled="busy" @click="refreshDashboard">
              <RefreshCw :size="15" aria-hidden="true" /> 刷新数据
            </button>
            <button class="plain-button" id="logout-button" type="button" :disabled="busy" @click="logout">
              退出登录
            </button>
          </div>
        </header>

        <div class="main-content">
          <p v-if="notice" class="notice" id="notice" role="status" :data-tone="notice.tone">{{ notice.text }}</p>
          <p v-if="activePage.description" class="page-description">{{ activePage.description }}</p>

          <section id="view-overview" aria-labelledby="overview-title" :hidden="route !== 'overview'">
            <dl class="metrics">
              <div class="metric">
                <dt><UserRound class="metric-mark" aria-hidden="true" />试玩账号</dt>
                <dd id="count-players">{{ numberFormat.format(dashboard.stats.players) }}</dd>
              </div>
              <div class="metric">
                <dt><Gamepad2 class="metric-mark" aria-hidden="true" />累计对局</dt>
                <dd id="count-rounds">{{ numberFormat.format(dashboard.stats.rounds) }}</dd>
              </div>
              <div class="metric">
                <dt><Gem class="metric-mark metric-gem" aria-hidden="true" />试玩宝石</dt>
                <dd id="count-gems">{{ numberFormat.format(dashboard.stats.gemsInPlay) }}</dd>
              </div>
            </dl>
            <section aria-labelledby="latest-title">
              <header class="table-title">
                <h2 id="latest-title">最近对局</h2>
                <a class="action-link" href="#rounds">查看记录 <span aria-hidden="true">→</span></a>
              </header>
              <div id="latest-rounds" class="surface">
                <RoundTable :rounds="recentRounds" label="最近对局" empty-message="完成第一局试玩后，记录会出现在这里。" />
              </div>
            </section>
          </section>

          <section id="view-rounds" aria-labelledby="rounds-title" :hidden="route !== 'rounds'">
            <div class="surface">
              <div class="surface-heading filter-bar">
                <div class="filter">
                  <label for="game-filter">游戏</label>
                  <select v-model="gameFilter" id="game-filter">
                    <option value="">全部游戏</option>
                    <option v-for="(game, id) in games" :key="id" :value="id">{{ game.name }}</option>
                  </select>
                </div>
                <span class="table-count" id="table-count" role="status">
                  显示 {{ numberFormat.format(filteredRounds.length) }} 局
                </span>
              </div>
              <div id="all-rounds">
                <RoundTable
                  :rounds="filteredRounds"
                  label="对局记录"
                  :empty-message="gameFilter ? '该游戏暂无对局。' : '暂无对局。'"
                />
              </div>
            </div>
          </section>

          <section id="view-games" aria-labelledby="games-title" :hidden="route !== 'games'">
            <ul class="game-list" id="game-list">
              <li v-for="(game, id) in games" :key="id" class="game-row" :data-game-id="id">
                <div class="game-title">
                  <span class="game-mark" :data-game-id="id" aria-hidden="true">{{ game.symbol }}</span>
                  <h2>{{ game.name }}</h2>
                </div>
                <div class="game-actions">
                  <span class="status" :data-tone="dashboard.enabledGames[id] ? 'positive' : 'paused'">
                    {{ dashboard.enabledGames[id] ? '已开启' : '已暂停' }}
                  </span>
                  <button
                    class="secondary-button"
                    type="button"
                    :disabled="busy"
                    :data-toggle-game="id"
                    @click="changeGame(id, $event.currentTarget)"
                  >
                    {{ dashboard.enabledGames[id] ? '暂停' : '开启' }}
                  </button>
                </div>
              </li>
            </ul>
          </section>

          <section v-if="activePage.business" :id="`view-${route}`" :aria-labelledby="`${route}-title`">
            <p v-if="businessError" class="notice" data-tone="error" role="alert">{{ businessError }}</p>
            <BusinessPanel
              v-if="business"
              :route="route"
              :snapshot="business"
              :busy="busy || Boolean(businessError)"
              @confirm-action="askConfirmation"
            />
            <p v-else-if="!businessError" class="table-state" role="status">正在读取业务数据…</p>
          </section>
        </div>
      </div>
    </main>

    <dialog
      ref="actionDialog"
      class="confirm-dialog"
      aria-labelledby="action-title"
      aria-describedby="action-description"
      @close="confirmation = null"
    >
      <template v-if="confirmation">
        <h2 id="action-title">{{ confirmation.title }}</h2>
        <p id="action-description">{{ confirmation.description }}</p>
        <div class="dialog-actions">
          <button class="secondary-button" type="button" @click="actionDialog.close()" autofocus>取消</button>
          <button class="primary-button" type="button" data-confirm-action @click="executeAction">{{ confirmation.label }}</button>
        </div>
      </template>
    </dialog>
  </div>
</template>
