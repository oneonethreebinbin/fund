// 一次性脚本：连接 postgres 系统库并创建 fund_monitor
import { Client } from 'pg';

async function main() {
  const client = new Client({ connectionString: 'postgres://postgres:postgres@localhost:5432/postgres' });
  await client.connect();
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = 'fund_monitor'");
  if (!exists.rowCount) {
    await client.query('CREATE DATABASE fund_monitor');
    console.log('database fund_monitor created');
  } else {
    console.log('database fund_monitor already exists');
  }
  await client.end();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
