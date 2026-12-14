import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { openDatabase, type Database } from '../src/db/database.js';
import * as t from '../src/db/schema.js';
import { GameService } from '../src/game/game.service.js';
import { listAdaptationEvents, listAutomationRuns, listOperations, periodReport, reconcile } from '../src/game/queries.js';

let database: Database;
let service: GameService;
let player: string;
before(async () => { database = await openDatabase(); service = new GameService(database); });
after(() => database.close());
beforeEach(async () => { player = await service.ensurePlayer(null); await service.state(player); });

const storeId = async () => (await service.state(player)).stores[0]!.id;
const fill = async (qty = 40) => {
  const id = await storeId();
  for (const productId of [1, 2, 3, 4]) await service.setRules(player, id, [{ productId, minQty: qty, targetQty: qty, enabled: true }]);
};
const assertReconciled = async (p = player) => {
  const day = (await service.state(p)).day;
  const checks = await service.read(p, (tx, s) => reconcile(tx, s, 1, day));
  assert.deepEqual(checks.filter((c) => !c.ok), []);
  // Период в середине истории тоже обязан сходиться.
  if (day > 4) assert.ok((await service.read(p, (tx, s) => reconcile(tx, s, 2, day - 2))).every((c) => c.ok));
};
const all = { page: 1, pageSize: 200 };

describe('операции', () => {
  test('поставка: запас растёт, деньги уменьшаются; продажа наоборот', async () => {
    const id = await storeId();
    const supply = await service.supply(player, id, [{ productId: 1, qty: 40 }, { productId: 2, qty: 30 }]);
    assert.equal(supply.outcome.cashAfter, 30_000 - 40 * 100 - 30 * 120);
    assert.deepEqual(supply.outcome.stock.map((s) => [s.before, s.after]), [[0, 40], [0, 30]]);
    let sale;
    do sale = await service.nextCustomer(player, 1); while (sale.outcome.customer!.total === 0);
    assert.equal(sale.outcome.cashAfter - sale.outcome.cashBefore, sale.outcome.customer!.total);
    assert.ok(sale.outcome.stock.every((s) => s.after < s.before));
    await assertReconciled();
  });

  test('дорогой заказ отклоняется целиком и ничего не меняет', async () => {
    const id = await storeId();
    await assert.rejects(service.supply(player, id, [{ productId: 1, qty: 1 }, { productId: 3, qty: 1000 }]), /Не хватает 220.100/);
    const state = await service.state(player);
    assert.equal(state.cash, 30_000);
    assert.ok(state.stores[0]!.products.every((p) => p.stock === 0));
  });

  test('продаётся не больше остатка', async () => {
    const id = await storeId();
    await service.supply(player, id, [{ productId: 1, qty: 5 }]);
    const { state, outcome } = await service.runDays(player, 1, 1);
    assert.equal(state.stores[0]!.products[0]!.stock, 0);
    assert.equal(outcome.days![0]!.revenue, 5 * 150);
    await assertReconciled();
  });

  test('хлеб списывается на второй день, списание уменьшает прибыль, но не деньги', async () => {
    const id = await storeId();
    await service.supply(player, id, [{ productId: 1, qty: 200 }]);
    await service.runDays(player, 1, 1);
    assert.ok((await service.state(player)).stores[0]!.products[0]!.stock > 0);
    await service.runDays(player, 2, 1);
    assert.equal((await service.state(player)).stores[0]!.products[0]!.stock, 0);
    const page = await service.read(player, (tx, s) => listOperations(tx, s.game.id, { ...all, type: 'write_off' }));
    assert.equal(page.total, 1);
    assert.equal(page.rows[0]!.amount, 0);
    await assertReconciled();
  });

  test('проведённую операцию нельзя изменить даже запросом к базе', async () => {
    await service.supply(player, await storeId(), [{ productId: 1, qty: 1 }]);
    for (const query of [
      sql`update operations set note = 'x'`, sql`update cash_entries set type = 'x'`, sql`update stock_movements set unit_cost = 1`,
    ]) {
      await assert.rejects(database.db.execute(query), (e: Error) => /append-only/.test(`${e.message} ${String(e.cause)}`));
    }
  });

  test('повторный запрос завершения того же дня отклоняется', async () => {
    await service.runDays(player, 1, 1);
    await assert.rejects(service.runDays(player, 1, 1), /Сейчас день 2/);
    assert.equal((await service.state(player)).day, 2);
  });

  test('покупатели по одному и завершение дня дают тот же итог, что и сразу весь день', async () => {
    const other = await service.ensurePlayer(null);
    await service.state(other);
    await database.db.update(t.games).set({ seed: 77 });
    const results = [];
    for (const p of [player, other]) {
      const id = (await service.state(p)).stores[0]!.id;
      await service.supply(p, id, [{ productId: 1, qty: 20 }, { productId: 2, qty: 20 }]);
      if (p === player) for (let i = 0; i < 7; i++) await service.nextCustomer(p, 1);
      results.push((await service.runDays(p, 1, 1)).state.cash);
    }
    assert.equal(results[0], results[1]);
  });

  test('цены нельзя менять после первого покупателя', async () => {
    const id = await storeId();
    await service.nextCustomer(player, 1);
    await assert.rejects(service.setPrices(player, id, [{ productId: 1, price: 170 }]), /только утром/);
  });

  test('чужая точка недоступна', async () => {
    const foreign = await storeId();
    player = await service.ensurePlayer(null);
    await service.state(player);
    await assert.rejects(service.supply(player, foreign, [{ productId: 1, qty: 1 }]), /нет в вашей партии/);
  });
});

describe('деньги владельца', () => {
  test('нельзя забрать стартовый капитал, вывод не меняет прибыль', async () => {
    await assert.rejects(service.withdraw(player, 1), /не больше 0/);
    await fill();
    await service.runDays(player, 1, 5);
    const before = await service.state(player);
    assert.ok(before.withdrawable > 0);
    const { state } = await service.withdraw(player, 1000);
    assert.equal(state.ownerMoney, 1000);
    assert.equal(state.cash, before.cash - 1000);
    assert.equal(state.withdrawable, Math.min(state.cash, before.withdrawable - 1000));
    const report = await service.read(player, (tx, s) => periodReport(tx, s, state.day, state.day));
    assert.deepEqual([report.total.operatingProfit, report.total.withdrawals], [0, 1000]);
    await assertReconciled();
  });
});

describe('автоматизация', () => {
  test('срабатывание записано с остатком и деньгами до и после', async () => {
    const id = await storeId();
    await service.setRules(player, id, [{ productId: 1, minQty: 10, targetQty: 35, enabled: true }]);
    await service.nextCustomer(player, 1);
    const { rows } = await service.read(player, (tx, s) => listAutomationRuns(tx, s.game.id, 1, 50));
    assert.deepEqual(rows.map((r) => [r.status, r.stockBefore, r.stockAfter, r.cashBefore, r.cashAfter]), [['done', 0, 35, 30_000, 26_500]]);
  });

  test('при нехватке денег заказ частичный, расходы дня остаются в кассе; отказ тоже записан', async () => {
    const id = await storeId();
    await service.setRules(player, id, [
      { productId: 3, minQty: 100, targetQty: 500, enabled: true }, { productId: 4, minQty: 1, targetQty: 5, enabled: true },
    ]);
    await service.nextCustomer(player, 1);
    const { rows } = await service.read(player, (tx, s) => listAutomationRuns(tx, s.game.id, 1, 50));
    assert.deepEqual(rows.map((r) => [r.status, r.orderedQty]), [['rejected', 0], ['partial', 110]]);
    assert.equal(rows[0]!.cashAfter, 2_500);
    assert.equal(rows[0]!.operationSeq, null);
  });

  test('месяц работы: много операций, всё сходится, фильтры согласованы', async () => {
    await fill();
    const { state } = await service.runDays(player, 1, 30);
    assert.equal(state.day, 31);
    await assertReconciled();
    const page = await service.read(player, (tx, s) => listOperations(tx, s.game.id, all));
    assert.ok(page.total > 1000, `операций: ${page.total}`);
    assert.equal(page.sums.change, state.cash);
    const sales = await service.read(player, (tx, s) => listOperations(tx, s.game.id, { ...all, type: 'sale', from: 3, to: 5 }));
    const report = await service.read(player, (tx, s) => periodReport(tx, s, 3, 5));
    assert.equal(sales.sums.income, report.total.revenue);
    const bread = await service.read(player, (tx, s) => listOperations(tx, s.game.id, { ...all, q: 'хлеб' }));
    assert.ok(bread.total > 0 && bread.rows.every((r) => r.items.some((i) => i.product === 'Хлеб')));
    assert.equal((await service.read(player, (tx, s) => listOperations(tx, s.game.id, { ...all, q: '%' }))).total, 0);
  });
});

describe('скрытые данные', () => {
  test('без складского учёта ответы не раскрывают упущенный спрос', async () => {
    const { state } = await service.runDays(player, 1, 1);
    assert.ok(state.stores[0]!.products.every((p) => p.yesterday!.lost === null && p.yesterday!.ranOut && p.expiringToday === null));
    assert.doesNotMatch(JSON.stringify(state), /"demand"|не хватило \d/);
  });
});

describe('адаптация и сбросы', () => {
  const expensive = async () => {
    const id = await storeId();
    await fill();
    await service.setPrices(player, id, [{ productId: 2, price: 250 }]);
    await service.runDays(player, 1, 4);
  };
  const water = async () => (await service.state(player)).stores[0]!.products[1]!.demandCoef;
  const fingerprint = async () => (await database.db.execute(sql`
    select md5(string_agg(o::text, '|' order by o.seq)) as hash, count(*)::int as n from operations o
    where o.game_id = (select id from games where player_id = ${player} and is_current) and o.day <= 4`)).rows[0];

  test('дорогая вода снижает спрос, причина видна, прошлые операции не меняются', async () => {
    await expensive();
    assert.equal(await water(), 90);
    const { rows } = await service.read(player, (tx, s) => listAdaptationEvents(tx, s.game.id, 1, 50));
    const event = rows.find((r) => r.ruleCode === 'price')!;
    assert.deepEqual([event.before, event.after], [95, 90]);
    assert.match(event.reason, /на 25% выше обычной/);
    const before = await fingerprint();
    await service.runDays(player, 5, 3);
    assert.deepEqual(await fingerprint(), before);
  });

  test('сброс адаптации: параметры начальные, партия продолжается, старые продажи не действуют', async () => {
    await expensive();
    const before = await service.state(player);
    const { state } = await service.resetAdaptation(player);
    assert.equal(await water(), 100);
    assert.deepEqual([state.day, state.cash], [before.day, before.cash]);
    await service.runDays(player, 5, 2);
    assert.equal(await water(), 100);
    await service.runDays(player, 7, 1);
    assert.equal(await water(), 95);
  });

  test('новая игра помнит рынок, полный сброс забывает', async () => {
    await expensive();
    const fresh = (await service.newGame(player)).state;
    assert.deepEqual([fresh.day, fresh.cash, fresh.stores[0]!.products[1]!.demandCoef, fresh.stores[0]!.reputation], [1, 30_000, 90, 100]);
    await service.resetAll(player);
    assert.equal(await water(), 100);
    assert.equal((await database.db.select().from(t.games).where(eq(t.games.playerId, player))).length, 1);
  });
});

describe('развитие', () => {
  test('расширение недоступно без условий', async () => {
    await assert.rejects(service.expand(player), /Пока нельзя/);
  });

  test('три дня с отрицательным балансом: проигрыш, действия закрыты, новая игра доступна', async () => {
    const { state } = await service.runDays(player, 1, 30);
    assert.equal(state.status, 'lost');
    assert.ok(state.cash < 0 && state.day < 31);
    await assert.rejects(service.runDays(player, state.day, 1), /проиграна/);
    await assertReconciled();
    assert.equal((await service.newGame(player)).state.status, 'active');
  });

  test('демо-партия: три точки, все этапы, сверка сходится, память рынка не тронута', async () => {
    const { state } = await service.demo(player);
    assert.equal(state.stores.length, 3);
    assert.equal(state.stage, 'network');
    assert.equal(state.status, 'active');
    assert.ok(state.ownerMoney > 0);
    await assertReconciled();
    const fresh = (await service.newGame(player)).state;
    assert.ok(fresh.stores[0]!.products.every((p) => p.demandCoef === 100));
  });
});
