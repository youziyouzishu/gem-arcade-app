<script setup>
defineProps({
  columns: { type: Array, required: true },
  rows: { type: Array, required: true },
  rowKey: { type: String, required: true },
  label: { type: String, required: true },
  emptyMessage: { type: String, required: true },
});
</script>

<template>
  <div class="surface">
    <div v-if="rows.length" class="table-scroll" tabindex="0" role="region" :aria-label="label">
      <table :aria-label="label">
        <thead>
          <tr>
            <th v-for="column in columns" :key="column.key" scope="col" :class="column.class">
              {{ column.label }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row[rowKey]" :data-row-id="row[rowKey]">
            <td
              v-for="column in columns"
              :key="column.key"
              :class="column.class"
              :title="column.title ? row[column.key] : undefined"
            >
              <slot :name="column.key" :row="row">
                {{ column.format ? column.format(row[column.key], row) : row[column.key] ?? '—' }}
              </slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="table-state">{{ emptyMessage }}</p>
  </div>
</template>
