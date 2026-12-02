import { createApp } from 'vue';
import { createPinia } from 'pinia';
// 组件 JS 由 unplugin-vue-components 按需引入（vite.config.ts），这里只保留全局样式与深色变量
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import '@/styles/theme.css';
import App from './App.vue';
import router from './router';
import { loadTradingCalendar } from '@/utils/tradingTime';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');

// 交易日历只有服务端一份数据源；启动即拉取，供「下一交易日确认」的提示使用
void loadTradingCalendar();
