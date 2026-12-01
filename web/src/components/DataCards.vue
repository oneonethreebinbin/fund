<script setup lang="ts" generic="T extends object">
/**
 * 手机端卡片列表：窄屏下替代宽表格，字段按「标签 + 数值」成对展示。
 * 桌面端不渲染（由各页面用 isMobile 控制）。
 */
const props = withDefaults(
  defineProps<{
    items: T[];
    rowKey: keyof T & string;
    fields: {
      label: string;
      value: (row: T) => string | number | null | undefined;
      tone?: (row: T) => string;
      full?: boolean;
    }[];
    primary: (row: T) => string;
    secondary?: (row: T) => string;
    clickable?: boolean;
  }>(),
  { secondary: undefined, clickable: false }
);

const emit = defineEmits<{ (e: 'row-click', row: T): void }>();

function keyOf(row: T) {
  return String(row[props.rowKey]);
}
</script>

<template>
  <ul class="dc-list">
    <li
      v-for="row in items"
      :key="keyOf(row)"
      class="dc-item"
      :class="{ clickable }"
      @click="clickable && emit('row-click', row)"
    >
      <div class="dc-head">
        <div class="dc-head-main">
          <span class="dc-primary">{{ primary(row) }}</span>
          <span v-if="secondary" class="dc-secondary">{{ secondary(row) }}</span>
        </div>
        <slot name="badge" :row="row" />
      </div>
      <dl class="dc-fields">
        <div v-for="f in fields" :key="f.label" class="dc-field" :class="{ full: f.full }">
          <dt>{{ f.label }}</dt>
          <dd class="num" :class="f.tone ? f.tone(row) : ''">{{ f.value(row) ?? '--' }}</dd>
        </div>
      </dl>
      <div v-if="$slots.actions" class="dc-actions" @click.stop>
        <slot name="actions" :row="row" />
      </div>
    </li>
  </ul>
</template>

<style scoped>
.dc-list {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dc-item {
  background: var(--panel-2);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  transition: background 0.18s ease;
}

.dc-item.clickable { cursor: pointer; }
.dc-item.clickable:active { background: var(--accent-soft); }

.dc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.dc-head-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dc-primary {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dc-secondary { font-size: 11px; color: var(--ink-faint); }

.dc-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
  margin: 10px 0 0;
}

.dc-field { min-width: 0; }
.dc-field.full { grid-column: 1 / -1; }
.dc-field dt { margin: 0; font-size: 11px; color: var(--ink-faint); }

.dc-field dd {
  margin: 1px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  word-break: break-word;
}

.dc-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}
</style>
