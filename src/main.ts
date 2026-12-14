import { createApp } from './app.js';
import { defaultDataDir, openDatabase } from './db/database.js';

const port = Number(process.env.PORT ?? 3000);
const database = await openDatabase(defaultDataDir());
const app = await createApp(database);
await app.listen(port, '127.0.0.1');
console.log(`Игра открыта: http://localhost:${port}`);

// Закрываем базу явно, чтобы файлы PGlite остались целыми.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => database.close()).then(() => process.exit(0)));
}
