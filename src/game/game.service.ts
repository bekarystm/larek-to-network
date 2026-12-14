import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DATABASE } from '../db/database.token.js';
import type { Database, Tx } from '../db/database.js';
import * as t from '../db/schema.js';
import type { ActionResponse, GameState, Outcome } from '../shared/api.js';
import { playMorning } from './bot.js';
import { buildState } from './queries.js';
import { PRODUCT_BY_ID, type UpgradeCode } from './rules.js';
import { GameError, GameSession, type DayResult } from './session.js';

type Change = { title: string } & Partial<Pick<Outcome, 'notes' | 'days' | 'customer'>>;
const name = (productId: number) => PRODUCT_BY_ID.get(productId)!.name;
const money = (value: number) => value.toLocaleString('ru-RU');

@Injectable()
export class GameService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** Игрок определяется только по cookie. Незнакомый или пустой id получает новую запись. */
  async ensurePlayer(id: string | null): Promise<string> {
    const { db } = this.database;
    if (id) {
      const [player] = await db.select().from(t.players).where(eq(t.players.id, id));
      if (player) return player.id;
    }
    const created = randomUUID();
    await db.insert(t.players).values({ id: created });
    return created;
  }

  read<T>(playerId: string, query: (tx: Tx, session: GameSession) => Promise<T>): Promise<T> {
    return this.database.db.transaction(async (tx) => query(tx, await GameSession.load(tx, playerId)));
  }

  async state(playerId: string): Promise<GameState> {
    return this.database.db.transaction(async (tx) => {
      const [current] = await tx.select({ id: t.games.id }).from(t.games)
        .where(and(eq(t.games.playerId, playerId), eq(t.games.isCurrent, true)));
      const session = current ? await GameSession.load(tx, playerId) : await GameSession.create(tx, playerId);
      return buildState(tx, session);
    });
  }

  /** Действие выполняется целиком в одной транзакции: ошибка откатывает всё. */
  private act(playerId: string, action: (session: GameSession, tx: Tx) => Promise<Change>): Promise<ActionResponse> {
    return this.database.db.transaction(async (tx) => {
      const session = await GameSession.load(tx, playerId);
      session.assertPlayable();
      const before = session.snapshot();
      const change = await action(session, tx);
      await session.flush();
      const after = session.snapshot();
      return {
        state: await buildState(tx, session),
        outcome: {
          notes: [], ...change, cashBefore: before.cash, cashAfter: after.cash,
          stock: [...after.stock].flatMap(([key, qty]) => {
            const old = before.stock.get(key) ?? 0;
            const [storeId, productId] = key.split('|') as [string, string];
            return old === qty ? [] : [{ store: session.store(storeId).name, product: name(Number(productId)), before: old, after: qty }];
          }),
        },
      };
    });
  }

  supply(playerId: string, storeId: string, lines: { productId: number; qty: number }[]) {
    return this.act(playerId, async (s) => {
      s.supply(storeId, lines);
      return { title: 'Поставка принята', notes: ['Прибыль не изменилась: деньги превратились в запас. Себестоимость попадёт в расходы, когда товар продастся.'] };
    });
  }

  setPrices(playerId: string, storeId: string, prices: { productId: number; price: number }[]) {
    return this.act(playerId, async (s) => {
      const changed = await s.setPrices(storeId, prices);
      return {
        title: changed.length > 0 ? 'Цены изменены' : 'Цены не изменились',
        notes: changed.map((c) => `${name(c.productId)}: ${c.before} → ${c.after}`),
      };
    });
  }

  setRules(playerId: string, storeId: string, rules: { productId: number; minQty: number; targetQty: number; enabled: boolean }[]) {
    return this.act(playerId, async (s) => {
      for (const { productId, ...rule } of rules) await s.setRule(storeId, productId, rule);
      return {
        title: 'Правила автозаказа сохранены',
        notes: [
          ...rules.map((r) => `${name(r.productId)}: ${r.enabled ? `если при открытии меньше ${r.minQty}, докупить до ${r.targetQty}` : 'выключено'}`),
          'Правила проверяются раз в день, перед первым покупателем.',
        ],
      };
    });
  }

  copySettings(playerId: string, fromId: string, toId: string) {
    return this.act(playerId, async (s) => {
      const copied = await s.copySettings(fromId, toId);
      return { title: 'Настройки скопированы', notes: [`Изменено цен: ${copied.prices}, правил автозаказа: ${copied.rules}.`] };
    });
  }

  withdraw(playerId: string, amount: number) {
    return this.act(playerId, async (s) => {
      await s.withdraw(amount);
      return { title: 'Вы забрали деньги себе', notes: ['Это не расход бизнеса: прибыль не изменилась, личные деньги выросли.'] };
    });
  }

  buyUpgrade(playerId: string, code: UpgradeCode) {
    return this.act(playerId, async (s) => {
      await s.buyUpgrade(code);
      return {
        title: code === 'register' ? 'Касса куплена' : 'Складской учёт куплен',
        notes: [code === 'register' ? 'Открыты продажи и маржа по товарам.' : 'Открыты упущенный спрос и сроки годности.'],
      };
    });
  }

  expand(playerId: string) {
    return this.act(playerId, async (s) => {
      const expansion = await s.expand();
      return { title: `Открыто: ${expansion.name}`, notes: expansion.gives };
    });
  }

  nextCustomer(playerId: string, day: number) {
    return this.act(playerId, async (s) => {
      s.assertDay(day);
      const served = s.serveNext();
      if (!served) return { title: 'Покупателей на сегодня больше нет', notes: ['Завершите день.'], customer: null };
      const missing = served.missing.map(name);
      const bought = served.sold.map((x) => `${name(x.productId)} × ${x.qty} по ${x.price}`);
      return {
        title: served.sold.length > 0 ? `Продажа на ${money(served.total)}` : 'Покупатель ушёл без покупки',
        notes: [...bought, ...missing.map((m) => `${m}: не хватило на полке`)],
        customer: { storeId: served.customer.storeId, items: served.sold.map(({ productId, qty }) => ({ productId, qty })), missing, total: served.total },
      };
    });
  }

  runDays(playerId: string, day: number, count: number) {
    return this.act(playerId, async (s) => {
      s.assertDay(day);
      const wasWon = s.game.status === 'won';
      const results: DayResult[] = [];
      for (let i = 0; i < count && s.game.status !== 'lost'; i++) results.push(await s.finishDay());
      return describeDays(s, results, wasWon);
    });
  }

  newGame(playerId: string) {
    return this.restart(playerId, 'Новая игра', ['Прошлая партия в архиве. Память рынка сохранилась.'], (tx) => GameSession.create(tx, playerId));
  }

  resetAll(playerId: string) {
    return this.restart(playerId, 'Всё сброшено', ['Партии и память рынка удалены.'], async (tx) => {
      await tx.delete(t.games).where(eq(t.games.playerId, playerId));
      await tx.delete(t.playerMarketMemory).where(eq(t.playerMarketMemory.playerId, playerId));
      return GameSession.create(tx, playerId);
    });
  }

  resetAdaptation(playerId: string) {
    return this.act(playerId, async (s) => {
      const changed = await s.resetAdaptation();
      return {
        title: 'Адаптация сброшена',
        notes: [
          changed > 0 ? `Вернулись к 1,00 параметры: ${changed}.` : 'Параметры и так были начальными.',
          `Новый расчёт начнётся с данных дня ${s.game.adaptationSinceDay}. Прошлые операции не изменились.`,
          ...(s.game.phase === 'open' ? ['Спрос на сегодня уже определён, изменения подействуют завтра.'] : []),
        ],
      };
    });
  }

  /** Демо-партия создаётся теми же действиями и расчётом, что и обычная игра. */
  demo(playerId: string) {
    return this.restart(playerId, 'Демо-партия готова',
      ['Открыты три точки, история накоплена обычным расчётом игры. До победы осталось несколько прибыльных дней.'],
      async (tx) => {
        const s = await GameSession.create(tx, playerId, { isDemo: true, seed: 2026 });
        for (let last = Infinity; s.game.day <= last && s.game.day < 80;) {
          await playMorning(s, { experiments: true });
          if (s.stores.length === 3 && last === Infinity) last = s.game.day + 2;
          await s.finishDay();
        }
        if (s.stores.length < 3) throw new GameError('Демо-партия не дошла до сети.');
        await s.withdraw(Math.floor(await s.withdrawable() / 10_000) * 1_000);
        await s.flush();
        return s;
      });
  }

  private restart(playerId: string, title: string, notes: string[], create: (tx: Tx) => Promise<GameSession>): Promise<ActionResponse> {
    return this.database.db.transaction(async (tx) => {
      const session = await create(tx);
      const state = await buildState(tx, session);
      return { state, outcome: { title, notes, cashBefore: state.cash, cashAfter: state.cash, stock: [] } };
    });
  }
}

function describeDays(s: GameSession, results: DayResult[], wasWon: boolean): Change {
  const first = results[0]!.report, last = results.at(-1)!.report;
  const sum = (pick: (r: DayResult) => number) => results.reduce((a, r) => a + pick(r), 0);
  const profit = sum((r) => r.report.operatingProfit);
  const change = last.cashEnd - first.cashStart;
  const stock = sum((r) => r.report.supplies - r.report.cogs - r.report.writeOffs);
  const invested = sum((r) => r.report.investments), withdrawn = sum((r) => r.report.withdrawals);
  const parts = [
    ...(stock === 0 ? [] : [stock > 0 ? `в запасы вложено ${money(stock)}` : `запасы уменьшились на ${money(-stock)}`]),
    ...(invested === 0 ? [] : [`на развитие ушло ${money(invested)}`]),
    ...(withdrawn === 0 ? [] : [`владелец забрал ${money(withdrawn)}`]),
  ];
  const notes = [
    `Выручка ${money(sum((r) => r.report.revenue))}, операционная прибыль ${money(profit)}.`,
`${results.length === 1 ? 'За весь день' : 'За эти дни'} деньги изменились на ${money(change)}. Разница с прибылью: ${parts.length > 0 ? parts.join(', ') : 'нет'}.`,
  ];
  const runs = { done: sum((r) => r.automation.done), partial: sum((r) => r.automation.partial), rejected: sum((r) => r.automation.rejected) };
  if (runs.done + runs.partial + runs.rejected > 0) {
    notes.push(`Автозаказ: выполнено ${runs.done}, частично ${runs.partial}, не хватило денег ${runs.rejected}.`);
  }
  const ranOut = [...new Set(results.flatMap((r) => r.ranOut.map((x) => name(x.productId))))];
  if (ranOut.length > 0) notes.push(`Заканчивались: ${ranOut.join(', ').toLowerCase()}.`);
  if (s.game.status === 'lost') notes.push('Три дня подряд баланс был отрицательным. Партия проиграна.');
  else if (s.game.status === 'won' && !wasWon) notes.push('Победа! Сеть из трёх точек прибыльна семь дней подряд. Можно играть дальше.');
  else if (s.game.negativeDays > 0) notes.push(`Баланс отрицательный дней подряд: ${s.game.negativeDays}. На третий партия закончится.`);
  return {
    title: results.length === 1 ? `День ${first.day} завершён` : `Прошли дни ${first.day}–${last.day}`, notes,
    days: results.map(({ report: r }) => ({ day: r.day, revenue: r.revenue, operatingProfit: r.operatingProfit, cashEnd: r.cashEnd })),
  };
}
