import { createApp } from 'vue';
import { createPinia } from 'pinia';
// 组件 JS 由 unplugin-vue-components 按需引入（vite.config.ts），这里只保留全局样式与深色变量
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import '@/styles/theme.css';
import App from './App.vue';
import router from './router';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
