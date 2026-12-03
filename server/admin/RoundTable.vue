<script setup>
import { games, numberFormat } from './display.js';

defineProps({
  rounds: { type: Array, required: true },
  label: { type: String, required: true },
  emptyMessage: { type: String, required: true },
});

const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
</script>

<template>
  <div v-if="rounds.length" class="table-scroll" tabindex="0" role="region" :aria-label="label">
    <table :aria-label="label">
      <thead>
        <tr>
          <th scope="col">时间</th>
          <th scope="col">试玩账号</th>
          <th scope="col">游戏</th>
          <th scope="col">模式</th>
          <th scope="col" class="cell-numeric">投入</th>
          <th scope="col" class="cell-numeric">返还</th>
          <th scope="col">结果</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="round in rounds" :key="`${round.playerId}:${round.id}`" :data-game-id="round.gameId">
          <td class="cell-time">{{ dateFormat.format(round.playedAt) }}</td>
          <td class="cell-id" :title="round.playerId">{{ round.playerId.slice(0, 8) }}</td>
          <td class="cell-game">{{ games[round.gameId]?.name ?? round.gameId }}</td>
          <td>{{ round.mode === 'hard' ? '困难' : '普通' }}</td>
          <td class="cell-numeric">{{ numberFormat.format(round.stake) }}</td>
          <td class="cell-numeric">{{ numberFormat.format(round.payout) }}</td>
          <td>
            <span class="status" :data-tone="round.won ? 'positive' : 'neutral'">
              {{ round.won ? '胜出' : '未胜出' }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="table-state">{{ emptyMessage }}</p>
</template>
