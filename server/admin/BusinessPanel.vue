<script setup>
import { computed, ref } from 'vue';
import { numberFormat } from './display.js';
import AdminTable from './AdminTable.vue';

const props = defineProps({
  route: { type: String, required: true },
  snapshot: { type: Object, required: true },
  busy: { type: Boolean, required: true },
});
const emit = defineEmits(['confirm-action']);

const currencyFormat = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const ledgerKinds = {
  pet_reward: '饕餮产出',
  referral_direct: '直推奖励',
  referral_indirect: '间推奖励',
  fruit_claim: '果实奖励',
  card_refund: '闪卡退款',
  fruit_reversal: '果实奖励收回',
  mine_stake: '矿机投入',
  mine_release: '矿机产出',
  guild_pledge: '工会质押',
  guild_release: '退回质押',
};
const mineTiers = {
  micro: '微型', small: '小型', mediumSmall: '中小型', medium: '中型',
  mediumLarge: '中大型', large: '大型', special: '特大型', ultra: '超大型',
};
const statuses = {
  paid: ['已付款', 'positive'],
  refunded: ['已退款', 'neutral'],
  pending: ['待审核', 'paused'],
  approved: ['已通过', 'positive'],
  rejected: ['已拒绝', 'error'],
  running: ['运行中', 'positive'],
  complete: ['已完成', 'neutral'],
};
const ledgerFilter = ref('');

const shortId = value => value ? String(value).slice(0, 8) : '—';
const count = value => value == null ? '—' : numberFormat.format(value);
const time = value => value == null ? '—' : dateFormat.format(value);
const money = value => value == null ? '—' : currencyFormat.format(value / 100);
const level = value => value == null ? '—' : `${value} 级`;
const role = value => ({ president: '会长', vice: '副会长' })[value] ?? value;
const unit = value => ({ cardHundredths: '闪卡奖励', demoGems: '试玩宝石' })[value] ?? value;

function statusLabel(value) {
  return statuses[value]?.[0] ?? value;
}

function statusTone(value) {
  return statuses[value]?.[1] ?? 'neutral';
}

function delta(row) {
  const value = row.unit === 'cardHundredths' ? row.delta / 100 : row.delta;
  return `${value > 0 ? '+' : ''}${numberFormat.format(value)}`;
}

function idColumn(key, label) {
  return { key, label, class: 'cell-id', title: true, format: shortId };
}

function numericColumn(key, label, format = count) {
  return { key, label, format, class: 'cell-numeric' };
}

function timeColumn(key, label) {
  return { key, label, class: 'cell-time', format: time };
}

const accountColumns = [
  idColumn('playerId', '账号'),
  { key: 'verified', label: '测试实名' },
  idColumn('referrerId', '推荐人'),
  numericColumn('balance', '试玩宝石'),
];
const orderColumns = [
  idColumn('orderId', '订单号'),
  idColumn('playerId', '账号'),
  { ...idColumn('dealerId', '供卡方'), format: value => value ? shortId(value) : '平台' },
  numericColumn('amountCents', '测试金额', money),
  { key: 'status', label: '状态' },
  timeColumn('createdAt', '下单时间'),
  { key: 'action', label: '处理' },
];
const ledgerColumns = [
  timeColumn('createdAt', '时间'),
  idColumn('playerId', '账号'),
  { key: 'kind', label: '来源', format: value => ledgerKinds[value] ?? value },
  { key: 'unit', label: '类型', format: unit },
  numericColumn('delta', '变动'),
  idColumn('referenceId', '关联编号'),
];
const mineColumns = [
  idColumn('runId', '矿机记录'),
  idColumn('playerId', '账号'),
  { key: 'tier', label: '档位', format: value => mineTiers[value] ?? value },
  numericColumn('stake', '投入'),
  numericColumn('totalRelease', '计划产出'),
  numericColumn('released', '已产出'),
  { key: 'elapsedDays', label: '运行天数', format: count, class: 'cell-numeric' },
  { key: 'status', label: '状态' },
  timeColumn('startedAt', '开始时间'),
];
const applicationColumns = [
  idColumn('applicationId', '申请编号'),
  idColumn('playerId', '申请账号'),
  { key: 'role', label: '申请角色', format: role },
  idColumn('presidentId', '会长账号'),
  numericColumn('pledge', '质押宝石'),
  { key: 'status', label: '状态' },
  timeColumn('createdAt', '申请时间'),
  { key: 'action', label: '审核' },
];
const dealerColumns = [
  idColumn('playerId', '卡商账号'),
  { key: 'level', label: '级别', format: level },
  numericColumn('stock', '闪卡库存'),
  idColumn('presidentId', '会长账号'),
];
const stockColumns = [
  idColumn('orderId', '进货编号'),
  idColumn('playerId', '卡商账号'),
  { ...idColumn('supplierId', '供货方'), format: value => value ? shortId(value) : '平台' },
  { key: 'level', label: '级别', format: level },
  numericColumn('quantity', '数量'),
  numericColumn('unitPriceCents', '测试单价', money),
  numericColumn('amountCents', '测试小计', money),
  { key: 'status', label: '状态' },
  timeColumn('createdAt', '提交时间'),
  { key: 'action', label: '审核' },
];
const auditColumns = [
  timeColumn('time', '时间'),
  { key: 'description', label: '操作' },
  idColumn('playerId', '涉及账号'),
  idColumn('referenceId', '关联编号'),
  { key: 'status', label: '结果' },
];

const filteredLedger = computed(() => {
  const records = props.snapshot.ledger;
  return ledgerFilter.value ? records.filter(row => row.unit === ledgerFilter.value) : records;
});

const referralLedger = computed(() => props.snapshot.ledger.filter(row =>
  ['referral_direct', 'referral_indirect', 'fruit_claim', 'fruit_reversal'].includes(row.kind)
));

const auditEntries = computed(() => {
  const refunds = props.snapshot.orders.filter(row => row.refundedAt != null).map(row => ({
    id: `refund:${row.orderId}`,
    playerId: row.playerId,
    description: '模拟闪卡退款',
    referenceId: row.orderId,
    status: 'refunded',
    time: row.refundedAt,
  }));
  const applications = props.snapshot.guildApplications.filter(row => row.reviewedAt != null).map(row => ({
    id: `guild:${row.applicationId}`,
    playerId: row.playerId,
    description: '工会申请审核',
    referenceId: row.applicationId,
    status: row.status,
    time: row.reviewedAt,
  }));
  const stockReviews = props.snapshot.stockOrders.filter(row => row.reviewedAt != null).map(row => ({
    id: `stock:${row.orderId}`,
    playerId: row.playerId,
    description: '测试进货审核',
    referenceId: row.orderId,
    status: row.status,
    time: row.reviewedAt,
  }));
  return [...refunds, ...applications, ...stockReviews].sort((left, right) => right.time - left.time);
});

function requestRefund(row) {
  emit('confirm-action', {
    body: { action: 'refundCard', orderId: row.orderId },
    title: '确认模拟退款',
    description: `退款会撤回订单 ${shortId(row.orderId)} 的闪卡及对应测试奖励。`,
    label: '确认退款',
    success: '测试订单已退款。',
  });
}

function requestReview(action, id, decision) {
  const guild = action === 'reviewGuild';
  const approve = decision === 'approve';
  const request = guild ? '工会申请' : '测试进货单';
  emit('confirm-action', {
    body: guild ? { action, applicationId: id, decision } : { action, orderId: id, decision },
    title: `确认${approve ? '通过' : '拒绝'}${request}`,
    description: `${request} ${shortId(id)} 将标记为${approve ? '已通过' : '已拒绝'}。`,
    label: `确认${approve ? '通过' : '拒绝'}`,
    success: `${request}已${approve ? '通过' : '拒绝'}。`,
  });
}
</script>

<template>
  <div class="business-panel">
    <template v-if="route === 'orders'">
      <ul class="queue-counts">
        <li>测试付款 <strong>{{ count(snapshot.stats.paidOrders) }}</strong></li>
        <li>测试退款 <strong>{{ count(snapshot.stats.refundedOrders) }}</strong></li>
      </ul>
      <AdminTable :columns="orderColumns" :rows="snapshot.orders" row-key="orderId" label="闪卡订单" empty-message="暂无闪卡测试订单。">
        <template #status="{ row }"><span class="status" :data-tone="statusTone(row.status)">{{ statusLabel(row.status) }}</span></template>
        <template #action="{ row }">
          <button
            v-if="row.status === 'paid'" class="secondary-button" type="button" :disabled="busy"
            data-business-action="refundCard" @click="requestRefund(row)"
          >模拟退款</button>
          <span v-else class="cell-time">{{ time(row.refundedAt) }}</span>
        </template>
      </AdminTable>
    </template>

    <template v-else-if="route === 'accounts'">
      <ul class="queue-counts">
        <li>已通过测试实名 <strong>{{ count(snapshot.stats.verifiedPlayers) }}</strong></li>
      </ul>
      <AdminTable :columns="accountColumns" :rows="snapshot.players" row-key="playerId" label="测试账号与实名" empty-message="暂无试玩账号。">
        <template #verified="{ row }">
          <span class="status" :data-tone="row.verified ? 'positive' : 'neutral'">{{ row.verified ? '已验证' : '待验证' }}</span>
        </template>
      </AdminTable>
    </template>

    <template v-else-if="route === 'ledger'">
      <div class="table-title">
        <h2>余额变动</h2>
        <div class="filter">
          <label for="ledger-filter">余额类型</label>
          <select v-model="ledgerFilter" id="ledger-filter">
            <option value="">全部类型</option>
            <option value="demoGems">试玩宝石</option>
            <option value="cardHundredths">闪卡奖励</option>
          </select>
        </div>
      </div>
      <AdminTable :columns="ledgerColumns" :rows="filteredLedger" row-key="id" label="余额流水" empty-message="暂无此类余额流水。">
        <template #delta="{ row }">
          <span class="table-amount" :data-sign="row.delta < 0 ? 'negative' : 'positive'">{{ delta(row) }}</span>
        </template>
      </AdminTable>
    </template>

    <template v-else-if="route === 'growth'">
      <ul class="queue-counts">
        <li>运行中的矿机 <strong>{{ count(snapshot.stats.activeMines) }}</strong></li>
      </ul>
      <header class="table-title"><h2>矿机记录</h2></header>
      <AdminTable :columns="mineColumns" :rows="snapshot.mines" row-key="runId" label="矿机记录" empty-message="暂无矿机运行记录。">
        <template #status="{ row }"><span class="status" :data-tone="statusTone(row.status)">{{ statusLabel(row.status) }}</span></template>
      </AdminTable>
      <header class="table-title"><h2>邀请与果实奖励</h2></header>
      <AdminTable :columns="ledgerColumns" :rows="referralLedger" row-key="id" label="邀请与果实奖励" empty-message="暂无邀请或果实奖励。">
        <template #delta="{ row }">
          <span class="table-amount" :data-sign="row.delta < 0 ? 'negative' : 'positive'">{{ delta(row) }}</span>
        </template>
      </AdminTable>
    </template>

    <template v-else-if="route === 'guilds'">
      <ul class="queue-counts">
        <li>待审工会申请 <strong>{{ count(snapshot.stats.pendingGuild) }}</strong></li>
        <li>待审测试进货 <strong>{{ count(snapshot.stats.pendingStock) }}</strong></li>
      </ul>
      <header class="table-title"><h2>工会申请</h2></header>
      <AdminTable :columns="applicationColumns" :rows="snapshot.guildApplications" row-key="applicationId" label="工会申请" empty-message="暂无工会申请。">
        <template #status="{ row }"><span class="status" :data-tone="statusTone(row.status)">{{ statusLabel(row.status) }}</span></template>
        <template #action="{ row }">
          <div v-if="row.status === 'pending'" class="table-actions">
            <button class="secondary-button" type="button" :disabled="busy" data-business-action="approveGuild" @click="requestReview('reviewGuild', row.applicationId, 'approve')">通过</button>
            <button class="plain-button decline" type="button" :disabled="busy" data-business-action="rejectGuild" @click="requestReview('reviewGuild', row.applicationId, 'reject')">拒绝</button>
          </div>
          <span v-else class="cell-time">{{ time(row.reviewedAt) }}</span>
        </template>
      </AdminTable>
      <header class="table-title"><h2>测试卡商库存</h2></header>
      <AdminTable :columns="dealerColumns" :rows="snapshot.dealers" row-key="playerId" label="测试卡商库存" empty-message="暂无已开通的测试卡商。"/>
      <header class="table-title"><h2>测试进货</h2></header>
      <AdminTable :columns="stockColumns" :rows="snapshot.stockOrders" row-key="orderId" label="测试进货" empty-message="暂无测试进货记录。">
        <template #status="{ row }"><span class="status" :data-tone="statusTone(row.status)">{{ statusLabel(row.status) }}</span></template>
        <template #action="{ row }">
          <div v-if="row.status === 'pending'" class="table-actions">
            <button class="secondary-button" type="button" :disabled="busy" data-business-action="approveStock" @click="requestReview('reviewStock', row.orderId, 'approve')">通过</button>
            <button class="plain-button decline" type="button" :disabled="busy" data-business-action="rejectStock" @click="requestReview('reviewStock', row.orderId, 'reject')">拒绝</button>
          </div>
          <span v-else class="cell-time">{{ time(row.reviewedAt) }}</span>
        </template>
      </AdminTable>
    </template>

    <template v-else-if="route === 'audit'">
      <AdminTable :columns="auditColumns" :rows="auditEntries" row-key="id" label="管理操作记录" empty-message="暂无退款或审核操作。">
        <template #status="{ row }"><span class="status" :data-tone="statusTone(row.status)">{{ statusLabel(row.status) }}</span></template>
      </AdminTable>
    </template>
  </div>
</template>
