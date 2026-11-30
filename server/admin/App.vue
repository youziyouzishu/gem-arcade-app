<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { games, numberFormat } from './display.js';
import RoundTable from './RoundTable.vue';

const routes = {
  overview: { name: '总览', mark: '▦' },
  rounds: { name: '对局记录', mark: '≡' },
  games: { name: '游戏设置', mark: '◈' },
};

function currentRoute() {
  const requested = location.hash.slice(1);
  return Object.hasOwn(routes, requested) ? requested : 'overview';
}

const route = ref(currentRoute());
const dashboard = ref(null);
const loading = ref(true);
const busy = ref(false);
const signingIn = ref(false);
const loginKey = ref('');
const loginError = ref('');
const loginInput = ref(null);
const navigation = ref(null);
const notice = ref(null);
const gameFilter = ref('');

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
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(response.status, payload);
  return payload;
}

function showLogin(message = '') {
  dashboard.value = null;
  gameFilter.value = '';
  notice.value = null;
  loginKey.value = '';
  loginError.value = message;
}

async function login() {
  if (signingIn.value) return;
  signingIn.value = true;
  loginError.value = '';
  try {
    await request('/api/admin/login', 'POST', { key: loginKey.value });
    dashboard.value = await request('/api/admin/overview');
    await nextTick();
    navigation.value?.querySelector('[aria-current="page"]')?.focus();
  } catch (error) {
    const messages = {
      ADMIN_KEY_INVALID: '管理员密钥不正确。',
      RATE_LIMITED: '登录尝试过于频繁，请稍后再试。',
    };
    loginError.value = messages[error.code] ?? '登录失败，请重试。';
    loginInput.value?.focus();
  } finally {
    loginKey.value = '';
    signingIn.value = false;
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
      notice.value = { text: fallback, tone: 'error' };
    }
  } finally {
    busy.value = false;
  }
}

function refreshDashboard() {
  return runDashboardAction(async () => {
    dashboard.value = await request('/api/admin/overview');
    notice.value = { text: '数据已刷新。', tone: 'info' };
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
  window.scrollTo(0, 0);
}

onMounted(async () => {
  window.addEventListener('hashchange', onHashChange);
  try {
    dashboard.value = await request('/api/admin/overview');
  } catch (error) {
    showLogin(error.status === 401 ? '' : '无法读取后台数据，请重试。');
  } finally {
    loading.value = false;
  }
});

onUnmounted(() => window.removeEventListener('hashchange', onHashChange));
</script>

<template>
  <main v-if="!dashboard" class="gate" id="gate">
    <section class="gate-card" aria-labelledby="gate-title">
      <div class="brand-mark" aria-hidden="true"><span></span></div>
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
    <aside class="sidebar" aria-label="后台导航">
      <a class="brand" href="#overview" aria-label="宝石游乐场总览">
        <div class="brand-mark" aria-hidden="true"><span></span></div>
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
          <span class="nav-icon" aria-hidden="true">{{ item.mark }}</span>{{ item.name }}
        </a>
      </nav>
      <div class="sidebar-footer">
        <span class="environment-dot" aria-hidden="true"></span>
        试玩环境
      </div>
    </aside>

    <main class="workspace" id="workspace">
      <header class="workspace-header">
        <span class="mobile-environment">
          <span class="environment-dot" aria-hidden="true"></span>试玩环境
        </span>
        <div class="header-actions">
          <button
            class="secondary-button"
            id="refresh-button"
            type="button"
            :disabled="busy"
            @click="refreshDashboard"
          >
            <span aria-hidden="true">↻</span> 刷新数据
          </button>
          <button class="plain-button" id="logout-button" type="button" :disabled="busy" @click="logout">
            退出登录
          </button>
        </div>
      </header>

      <div class="main-content">
        <p v-if="notice" class="notice" id="notice" role="status" :data-tone="notice.tone">
          {{ notice.text }}
        </p>

        <section id="view-overview" aria-labelledby="overview-title" :hidden="route !== 'overview'">
          <header class="page-heading">
            <h1 id="overview-title">总览</h1>
            <p>查看试玩账号、宝石余额与最近对局。</p>
          </header>

          <dl class="metrics">
            <div class="metric">
              <dt><span class="metric-mark metric-player" aria-hidden="true">●</span>试玩账号</dt>
              <dd id="count-players">{{ numberFormat.format(dashboard.stats.players) }}</dd>
            </div>
            <div class="metric">
              <dt><span class="metric-mark metric-round" aria-hidden="true">▦</span>累计对局</dt>
              <dd id="count-rounds">{{ numberFormat.format(dashboard.stats.rounds) }}</dd>
            </div>
            <div class="metric">
              <dt><span class="metric-mark metric-gem" aria-hidden="true">◆</span>试玩宝石总余额</dt>
              <dd id="count-gems">{{ numberFormat.format(dashboard.stats.gemsInPlay) }}</dd>
            </div>
          </dl>

          <section class="surface" aria-labelledby="latest-title">
            <header class="surface-heading">
              <div>
                <h2 id="latest-title">最近对局</h2>
                <p>每局结束后，宝石投入和返还会记在这里。</p>
              </div>
              <a class="action-link" href="#rounds">查看记录 <span aria-hidden="true">→</span></a>
            </header>
            <div id="latest-rounds">
              <RoundTable :rounds="recentRounds" label="最近对局" empty-message="完成第一局试玩后，记录会出现在这里。" />
            </div>
          </section>

          <section class="planned" aria-labelledby="planned-title">
            <h2 id="planned-title">待接入模块</h2>
            <ul class="planned-list">
              <li>用户与实名</li>
              <li>工会与卡商</li>
              <li>套餐与商城</li>
              <li>财务</li>
            </ul>
          </section>
        </section>

        <section id="view-rounds" aria-labelledby="rounds-title" :hidden="route !== 'rounds'">
          <header class="page-heading">
            <h1 id="rounds-title">对局记录</h1>
            <p>查看最近 50 局，可按游戏筛选。</p>
          </header>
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
          <header class="page-heading">
            <h1 id="games-title">游戏设置</h1>
            <p>暂停后，玩家不能开启该游戏的新对局。已结算的记录仍可查看。</p>
          </header>
          <ul class="game-list" id="game-list">
            <li v-for="(game, id) in games" :key="id" class="game-row" :data-game-id="id">
              <div class="game-title">
                <span class="game-mark" :data-game-id="id" aria-hidden="true">{{ game.mark }}</span>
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
      </div>
    </main>
  </div>
</template>
