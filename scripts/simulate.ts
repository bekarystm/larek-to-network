// Проверка баланса: разумный игрок проходит игру на разных зёрнах.
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../src/db/database.js';
import { players } from '../src/db/schema.js';
import { playMorning } from '../src/game/bot.js';
import { GameSession } from '../src/game/session.js';

const { db, close } = await openDatabase();
for (const seed of Array.from({ length: Number(process.argv[2] ?? 8) }, (_, i) => i + 1)) {
  const started = Date.now();
  const playerId = randomUUID();
  await db.insert(players).values({ id: playerId });
  const marks: Record<string, number> = {};
  const line = await db.transaction(async (tx) => {
    const s = await GameSession.create(tx, playerId, { seed });
    while (s.game.status === 'active' && s.game.day <= 120) {
      await playMorning(s);
      marks[`${s.game.stage}${s.stores.length}`] ??= s.game.day;
      await s.finishDay();
    }
    return `итог ${s.game.status}, день ${s.game.day - 1}, деньги ${s.game.cash}, операций ${s.game.lastSeq}`;
  });
  console.log(`зерно ${seed}: ${line}; этапы по дням: ${JSON.stringify(marks)}; ${Date.now() - started} мс`);
}
await close();
