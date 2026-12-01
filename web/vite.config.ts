import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import Components from 'unplugin-vue-components/vite';
import type { ComponentResolver } from 'unplugin-vue-components/types';
import { fileURLToPath } from 'node:url';

function kebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * Element Plus 深路径按需 resolver。
 * 官方 ElementPlusResolver 把组件解析到 element-plus/es 根入口，
 * 根入口的 makeInstaller 引用全部组件导致无法 tree-shake（产物接近全量 940 kB）。
 * 这里直接指向 es/components/<kebab>/index，只打包实际用到的组件。
 */
/** 无独立目录的子组件 → 实际导出所在的父组件目录 */
const SUB_COMPONENT_FOLDER: Record<string, string> = {
  'form-item': 'form',
  option: 'select',
  'option-group': 'select',
  'radio-button': 'radio',
  'radio-group': 'radio',
  'table-column': 'table',
  'tab-pane': 'tabs',
};

const elementPlusDeepResolver: ComponentResolver[] = [
  {
    type: 'component',
    resolve: (name: string) => {
      if (!/^El[A-Z]/.test(name)) return;
      const partial = kebabCase(name.slice(2));
      const folder = SUB_COMPONENT_FOLDER[partial] ?? partial;
      return { name, from: `element-plus/es/components/${folder}/index` };
    },
  },
  {
    type: 'directive',
    resolve: (name: string) => {
      switch (name) {
        case 'Loading':
          return { name: 'ElLoadingDirective', from: 'element-plus/es/components/loading/index' };
        case 'InfiniteScroll':
          return { name: 'ElInfiniteScroll', from: 'element-plus/es/components/infinite-scroll/index' };
        case 'Popover':
          return { name: 'ElPopoverDirective', from: 'element-plus/es/components/popover/index' };
        default:
          return;
      }
    },
  },
];

export default defineConfig({
  plugins: [
    vue(),
    // Element Plus 按需引入：模板组件与 v-loading 指令自动注册（样式走 main.ts 的全局 CSS）
    Components({
      resolvers: elementPlusDeepResolver,
      dts: 'src/components.d.ts',
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) return 'echarts';
          if (id.includes('node_modules/element-plus') || id.includes('node_modules/@element-plus')) return 'element-plus';
          if (id.includes('node_modules/@vue') || id.includes('node_modules/vue') || id.includes('node_modules/pinia')) return 'vue-vendor';
        },
      },
    },
  },
});
