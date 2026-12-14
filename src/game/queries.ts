import { and, asc, count, desc, eq, exists, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/database.js';
import * as t from '../db/schema.js';
import type {
  AdaptationEventView, AutomationRunView, GameState, OperationPage, OperationType, PeriodReport, ReconcileCheck,
  ReportView, Source,
} from '../shared/api.js';
import {
  ADAPTATION, NEGATIVE_DAYS_TO_LOSE, PRODUCTS, STORE_KINDS, UPGRADES, WIN_PROFIT_DAYS, WIN_STORES,
  type UpgradeCode,
} from './rules.js';
import type { GameSession } from './session.js';

const int = (value: SQL) => sql<number>`coalesce(${value}, 0)::int`;

export async function buildState(tx: Tx, s: GameSession): Promise<GameState> {
  const { game } = s;
  const hasRegister = s.hasUpgrade('register');
  const hasInventory = s.hasUpgrade('inventory');
  const lastLines = await tx.select().from(t.dayReportLines)
    .where(and(eq(t.dayReportLines.gameId, game.id), eq(t.dayReportLines.day, game.day - 1)));
  const lastSales = hasRegister ? await salesByProduct(tx, game.id, game.day - 1, game.day - 1) : [];

  const stores = s.stores.map((store) => ({
    id: store.id, no: store.no, name: store.name, kind: store.kind,
    fixedCost: STORE_KINDS[store.kind].fixedCost, reputation: s.param('reputation', store.id, null),
    products: s.productsOf(store.id).map((p) => {
      const line = lastLines.find((l) => l.storeId === store.id && l.productId === p.id);
      const sale = lastSales.find((x) => x.storeId === store.id && x.productId === p.id);
      const rule = s.rule(store.id, p.id);
      return {
        id: p.id, code: p.code, name: p.name, refPrice: p.refPrice, price: s.price(store.id, p.id),
        unitCost: s.unitCost(p.id), baseCost: p.baseCost, stock: s.stock(store.id, p.id), shelfLifeDays: p.shelfLifeDays,
        expiringToday: hasInventory
          ? s.batchesOf(store.id, p.id).filter((b) => b.expiresDay !== null && b.expiresDay <= game.day)
            .reduce((sum, b) => sum + b.qtyLeft, 0)
          : null,
        demandCoef: s.param('demand', store.id, p.id),
        starterQty: game.day === 1 && game.phase === 'morning' && s.stock(store.id, p.id) === 0 ? p.baseDemand : null,
        rule: rule && { minQty: rule.minQty, targetQty: rule.targetQty, enabled: rule.enabled },
        yesterday: line ? {
          sold: hasRegister ? line.sold : null,
          margin: hasRegister ? (sale ? sale.revenue - sale.cost : 0) : null,
          lost: hasInventory ? line.lost : null, ranOut: line.ranOut,
        } : null,
      };
    }),
  }));

  const hints: string[] = [];
  for (const store of stores) {
    const out = store.products.filter((p) => p.yesterday?.ranOut);
    if (out.length > 0) {
      hints.push(`${store.name}: вчера закончились ${out.map((p) => hasInventory ? `${p.name.toLowerCase()} (не хватило ${p.yesterday!.lost})` : p.name.toLowerCase()).join(', ')}.`);
    }
  }
  const [short] = await tx.select({ n: count() }).from(t.automationRuns).where(and(
    eq(t.automationRuns.gameId, game.id), eq(t.automationRuns.day, game.phase === 'open' ? game.day : game.day - 1),
    sql`${t.automationRuns.status} <> 'done'`));
  if (short!.n > 0) hints.push(`Автозаказу не хватило денег, неполных заказов: ${short!.n}. Поднимать норму не поможет: сначала накопите деньги или снизьте нормы медленных товаров.`);
  if (game.cash < s.fixedCosts()) hints.push('Денег меньше, чем постоянные расходы дня. Вечером баланс может стать отрицательным.');
  if (!stores.some((x) => x.products.some((p) => p.stock > 0))) hints.push('Полки пустые. Примите поставку, чтобы было что продавать.');

  const expansion = s.nextExpansion();
  const history = await s.lastReports(14);
  return {
    day: game.day, phase: game.phase, status: game.status, stage: game.stage, isDemo: game.isDemo,
    cash: game.cash, ownerMoney: await s.ownerMoney(), withdrawable: await s.withdrawable(),
    inventoryCost: s.stores.reduce((sum, st) => sum + s.productsOf(st.id).reduce((a, p) =>
      a + s.batchesOf(st.id, p.id).reduce((b, x) => b + x.qtyLeft * x.unitCost, 0), 0), 0),
    fixedCosts: s.fixedCosts(), negativeDays: game.negativeDays, negativeDaysToLose: NEGATIVE_DAYS_TO_LOSE,
    customersLeft: s.hasCustomersLeft(), stores,
    upgrades: (Object.keys(UPGRADES) as UpgradeCode[]).map((code) => ({ code, ...UPGRADES[code], owned: s.hasUpgrade(code) })),
    expansion: expansion && {
      name: expansion.name, price: expansion.price, gives: expansion.gives, checks: await s.expansionChecks(expansion),
      cashAfter: game.cash - expansion.price,
      fullStockCost: Math.round(PRODUCTS.reduce((sum, p) => sum + s.unitCost(p.id) * p.baseDemand, 0)
        * STORE_KINDS.shop.demandPct / 100),
    },
    win: { stores: s.stores.length, storesNeeded: WIN_STORES, days: await s.winDays(), daysNeeded: WIN_PROFIT_DAYS },
    history: history.reverse().map(({ day, revenue, operatingProfit, cashEnd }) => ({ day, revenue, operatingProfit, cashEnd })),
    hints,
    adaptation: {
      sinceDay: game.adaptationSinceDay, windowDays: ADAPTATION.windowDays, minDays: ADAPTATION.minDays,
      costs: PRODUCTS.map((p) => ({
        productId: p.id, name: p.name, coef: s.param('cost', null, p.id), baseCost: p.baseCost, unitCost: s.unitCost(p.id),
      })),
    },
  };
}

export type OperationFilter = {
  storeId?: string | undefined; type?: OperationType | undefined; source?: Source | undefined;
  productId?: number | undefined; from?: number | undefined; to?: number | undefined; q?: string | undefined;
  page: number; pageSize: number;
};

export async function listOperations(tx: Tx, gameId: string, f: OperationFilter): Promise<OperationPage> {
  const o = t.operations;
  const withProduct = (condition: SQL | undefined) => exists(
    tx.select({ one: sql`1` }).from(t.stockMovements)
      .innerJoin(t.products, eq(t.products.id, t.stockMovements.productId))
      .where(and(eq(t.stockMovements.operationId, o.id), condition)),
  );
  const conditions: (SQL | undefined)[] = [eq(o.gameId, gameId)];
  if (f.storeId) conditions.push(eq(o.storeId, f.storeId));
  if (f.type) conditions.push(eq(o.type, f.type));
  if (f.source) conditions.push(eq(o.source, f.source));
  if (f.from !== undefined) conditions.push(sql`${o.day} >= ${f.from}`);
  if (f.to !== undefined) conditions.push(sql`${o.day} <= ${f.to}`);
  if (f.productId) conditions.push(withProduct(eq(t.stockMovements.productId, f.productId)));
  if (f.q) {
    const pattern = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`;
    const number = /^№?\s*(\d{1,9})$/.exec(f.q)?.[1];
    conditions.push(or(
      withProduct(ilike(t.products.name, pattern)), ilike(o.note, pattern),
      exists(tx.select({ one: sql`1` }).from(t.stores).where(and(eq(t.stores.id, o.storeId), ilike(t.stores.name, pattern)))),
      number ? eq(o.seq, Number(number)) : undefined,
    ));
  }
  const where = and(...conditions);
  const change = sql`${o.cashAfter} - ${o.cashBefore}`;
  const [sums] = await tx.select({
    total: count(), income: int(sql`sum(greatest(${change}, 0))`), outcome: int(sql`-sum(least(${change}, 0))`),
    change: int(sql`sum(${change})`),
  }).from(o).where(where);
  const rows = await tx.select({ op: o, store: t.stores.name }).from(o).leftJoin(t.stores, eq(t.stores.id, o.storeId))
    .where(where).orderBy(desc(o.seq)).limit(f.pageSize).offset((f.page - 1) * f.pageSize);
  const items = rows.length === 0 ? [] : await tx.select({ m: t.stockMovements, product: t.products.name })
    .from(t.stockMovements).innerJoin(t.products, eq(t.products.id, t.stockMovements.productId))
    .where(inArray(t.stockMovements.operationId, rows.map((r) => r.op.id))).orderBy(asc(t.stockMovements.id));
  return {
    total: sums!.total, page: f.page, pageSize: f.pageSize,
    sums: { income: sums!.income, outcome: sums!.outcome, change: sums!.change },
    rows: rows.map(({ op, store }) => ({
      id: op.id, seq: op.seq, day: op.day, type: op.type, source: op.source, store, note: op.note,
      cashBefore: op.cashBefore, cashAfter: op.cashAfter, amount: op.cashAfter - op.cashBefore,
      items: items.filter((i) => i.m.operationId === op.id).map(({ m, product }) => ({
        product, qtyDelta: m.qtyDelta, unitCost: m.unitCost, unitPrice: m.unitPrice,
        stockBefore: m.stockBefore, stockAfter: m.stockAfter,
      })),
    })),
  };
}

function salesByProduct(tx: Tx, gameId: string, from: number, to: number) {
  const m = t.stockMovements;
  return tx.select({
    storeId: m.storeId, productId: m.productId, qty: int(sql`-sum(${m.qtyDelta})`),
    revenue: int(sql`-sum(${m.qtyDelta} * ${m.unitPrice})`), cost: int(sql`-sum(${m.qtyDelta} * ${m.unitCost})`),
  }).from(m).innerJoin(t.operations, eq(t.operations.id, m.operationId))
    .where(and(eq(t.operations.gameId, gameId), eq(m.type, 'sale'), sql`${t.operations.day} between ${from} and ${to}`))
    .groupBy(m.storeId, m.productId);
}

/** Итоги считаются прямо по журналу, а не по сохранённым отчётам дней. */
export async function periodReport(tx: Tx, s: GameSession, from: number, to: number): Promise<PeriodReport> {
  const gameId = s.game.id;
  const c = t.cashEntries, m = t.stockMovements, o = t.operations;
  const cash = await tx.select({
    storeId: c.storeId, type: c.type,
    amount: int(sql`sum(${c.amount}) filter (where ${c.day} between ${from} and ${to})`),
    before: int(sql`sum(${c.amount}) filter (where ${c.day} < ${from})`),
  }).from(c).where(eq(c.gameId, gameId)).groupBy(c.storeId, c.type);
  const goods = await tx.select({
    storeId: m.storeId, type: m.type,
    cost: int(sql`sum(${m.qtyDelta} * ${m.unitCost}) filter (where ${o.day} between ${from} and ${to})`),
    before: int(sql`sum(${m.qtyDelta} * ${m.unitCost}) filter (where ${o.day} < ${from})`),
  }).from(m).innerJoin(o, eq(o.id, m.operationId)).where(eq(o.gameId, gameId)).groupBy(m.storeId, m.type);

  const sumCash = (type: string, storeId?: string) => cash
    .filter((r) => r.type === type && (!storeId || r.storeId === storeId)).reduce((a, r) => a + r.amount, 0);
  const sumGoods = (type: string, storeId?: string) => goods
    .filter((r) => r.type === type && (!storeId || r.storeId === storeId)).reduce((a, r) => a + r.cost, 0);
  const operating = (storeId?: string) => {
    const revenue = sumCash('sale', storeId), cogs = -sumGoods('sale', storeId);
    const writeOffs = -sumGoods('write_off', storeId), fixedCosts = -sumCash('fixed_cost', storeId);
    return { revenue, cogs, writeOffs, fixedCosts, operatingProfit: revenue - cogs - writeOffs - fixedCosts };
  };
  const cashStart = cash.reduce((a, r) => a + r.before, 0);
  const cashChange = cash.reduce((a, r) => a + r.amount, 0);
  const inventoryStart = goods.reduce((a, r) => a + r.before, 0);
  const total: ReportView = {
    ...operating(), supplies: -sumCash('supply'), investments: -sumCash('upgrade') - sumCash('store_open'),
    withdrawals: -sumCash('withdrawal'), cashStart, cashChange, cashEnd: cashStart + cashChange,
    inventoryStart, inventoryEnd: inventoryStart + goods.reduce((a, r) => a + r.cost, 0),
  };

  let products: PeriodReport['products'] = null;
  if (s.hasUpgrade('register')) {
    const sales = await salesByProduct(tx, gameId, from, to);
    const l = t.dayReportLines;
    const lost = await tx.select({ productId: l.productId, lost: int(sql`sum(${l.lost})`) }).from(l)
      .where(and(eq(l.gameId, gameId), sql`${l.day} between ${from} and ${to}`)).groupBy(l.productId);
    products = PRODUCTS.filter((p) => s.stores.some((st) => s.hasProduct(st.id, p.id))).map((p) => {
      const own = sales.filter((x) => x.productId === p.id);
      const sum = (pick: (x: (typeof own)[number]) => number) => own.reduce((a, x) => a + pick(x), 0);
      return {
        name: p.name, sold: sum((x) => x.qty), revenue: sum((x) => x.revenue), margin: sum((x) => x.revenue - x.cost),
        lost: s.hasUpgrade('inventory') ? lost.find((x) => x.productId === p.id)?.lost ?? 0 : null,
      };
    });
  }
  return { from, to, total, stores: s.stores.map((st) => ({ name: st.name, ...operating(st.id) })), products };
}

export async function reconcile(tx: Tx, s: GameSession, from: number, to: number): Promise<ReconcileCheck[]> {
  const gameId = s.game.id;
  const c = t.cashEntries, o = t.operations, m = t.stockMovements, r = t.dayReports;
  const check = (title: string, leftLabel: string, left: number, rightLabel: string, right: number, ok = left === right) =>
    ({ title, leftLabel, left, rightLabel, right, ok });

  const [cash] = await tx.select({
    total: int(sql`sum(${c.amount})`), withdrawn: int(sql`-sum(${c.amount}) filter (where ${c.type} = 'withdrawal')`),
  }).from(c).where(eq(c.gameId, gameId));
  const checks = [check('Деньги бизнеса', 'Касса сейчас', s.game.cash, 'Сумма денежных записей', cash!.total)];

  // Сравниваем каждую пару «точка и товар»: общий итог мог бы совпасть случайно.
  const moved = await tx.select({ storeId: m.storeId, productId: m.productId, qty: int(sql`sum(${m.qtyDelta})`) })
    .from(m).innerJoin(o, eq(o.id, m.operationId)).where(eq(o.gameId, gameId)).groupBy(m.storeId, m.productId);
  for (const store of s.stores) {
    const pairs = s.productsOf(store.id).map((p) => ({
      stock: s.stock(store.id, p.id), moved: moved.find((x) => x.storeId === store.id && x.productId === p.id)?.qty ?? 0,
    }));
    checks.push(check(`Остатки: ${store.name}`, 'На полках, шт.', pairs.reduce((a, p) => a + p.stock, 0),
      'Сумма движений товара, шт.', pairs.reduce((a, p) => a + p.moved, 0), pairs.every((p) => p.stock === p.moved)));
  }

  const chain = await tx.execute<{ broken: number; mismatched: number }>(sql`
    with ops as (
      select id, cash_before, cash_after, lag(cash_after, 1, 0) over (order by seq) as previous
      from operations where game_id = ${gameId}
    ), money as (
      select operation_id, sum(amount) as amount from cash_entries where game_id = ${gameId} group by operation_id
    )
    select (count(*) filter (where cash_before <> previous))::int as broken,
      (count(*) filter (where cash_after - cash_before <> coalesce(money.amount, 0)))::int as mismatched
    from ops left join money on money.operation_id = ops.id`);
  const { broken, mismatched } = chain.rows[0]!;
  checks.push(check('История операций без разрывов', 'Операций с расхождением', broken + mismatched, 'Должно быть', 0));

  // Отчёты есть только у закрытых дней.
  const lastClosed = Math.min(to, s.game.day - 1);
  const [saved] = await tx.select({
    revenue: int(sql`sum(${r.revenue})`), profit: int(sql`sum(${r.operatingProfit})`),
  }).from(r).where(and(eq(r.gameId, gameId), sql`${r.day} between ${from} and ${lastClosed}`));
  const closed = await periodReport(tx, s, from, lastClosed);
  const period = lastClosed >= from ? `дни ${from}–${lastClosed}` : 'нет закрытых дней';
  checks.push(check(`Выручка, ${period}`, 'По отчётам дней', saved!.revenue, 'По операциям', closed.total.revenue));
  checks.push(check(`Операционная прибыль, ${period}`, 'По отчётам дней', saved!.profit, 'По операциям', closed.total.operatingProfit));

  const { total } = await periodReport(tx, s, from, to);
  checks.push(check(`Прибыль и деньги, дни ${from}–${to}`, 'Прибыль − изменение денег', total.operatingProfit - total.cashChange,
    'Прирост запасов + вложения + вывод', total.inventoryEnd - total.inventoryStart + total.investments + total.withdrawals));
  const [drawn] = await tx.select({ sum: int(sql`sum(${o.cashBefore} - ${o.cashAfter})`) }).from(o)
    .where(and(eq(o.gameId, gameId), eq(o.type, 'withdrawal')));
  checks.push(check('Личные деньги владельца', 'Показано на экране', cash!.withdrawn, 'Сумма операций вывода', drawn!.sum));
  return checks;
}

export async function listAutomationRuns(tx: Tx, gameId: string, page: number, pageSize: number) {
  const a = t.automationRuns;
  const [total] = await tx.select({ n: count() }).from(a).where(eq(a.gameId, gameId));
  const rows = await tx.select({ run: a, store: t.stores.name, product: t.products.name, seq: t.operations.seq }).from(a)
    .innerJoin(t.automationRules, eq(t.automationRules.id, a.ruleId))
    .innerJoin(t.stores, eq(t.stores.id, t.automationRules.storeId))
    .innerJoin(t.products, eq(t.products.id, t.automationRules.productId))
    .leftJoin(t.operations, eq(t.operations.id, a.operationId))
    .where(eq(a.gameId, gameId)).orderBy(desc(a.id)).limit(pageSize).offset((page - 1) * pageSize);
  return {
    total: total!.n, page, pageSize,
    rows: rows.map(({ run, store, product, seq }): AutomationRunView => ({
      id: run.id, day: run.day, store, product, status: run.status, orderedQty: run.orderedQty, requestedQty: run.requestedQty,
      stockBefore: run.stockBefore, stockAfter: run.stockAfter, cashBefore: run.cashBefore, cashAfter: run.cashAfter,
      reason: run.reason, operationSeq: seq,
    })),
  };
}

export async function listAdaptationEvents(tx: Tx, gameId: string, page: number, pageSize: number) {
  const e = t.adaptationEvents;
  const [total] = await tx.select({ n: count() }).from(e).where(eq(e.gameId, gameId));
  const rows = await tx.select({ event: e, store: t.stores.name, product: t.products.name }).from(e)
    .leftJoin(t.stores, eq(t.stores.id, e.storeId)).leftJoin(t.products, eq(t.products.id, e.productId))
    .where(eq(e.gameId, gameId)).orderBy(desc(e.id)).limit(pageSize).offset((page - 1) * pageSize);
  return {
    total: total!.n, page, pageSize,
    rows: rows.map(({ event, store, product }): AdaptationEventView => ({
      id: event.id, day: event.day, ruleCode: event.ruleCode, param: event.param, store, product,
      before: event.valueBefore, after: event.valueAfter, reason: explain(event, product),
    })),
  };
}

export function explain(event: Pick<typeof t.adaptationEvents.$inferSelect, 'ruleCode' | 'evidence' | 'valueBefore' | 'valueAfter'>, product: string | null): string {
  const e = event.evidence;
  const grew = (event.valueAfter ?? 0) > (event.valueBefore ?? 0);
  switch (event.ruleCode) {
    case 'price':
      return grew
        ? `Средняя цена продаж за ${e.days} дн. ${e.avgPrice} при обычной ${e.refPrice}. Цена снова приемлема, спрос возвращается.`
        : `Средняя цена продаж за ${e.days} дн. ${e.avgPrice}, на ${e.overPct}% выше обычной (${e.refPrice}). Покупатели уходят.`;
    case 'stockout':
      return grew
        ? `За ${e.days} дн. товар ни разу не закончился. Точке доверяют больше.`
        : `${product ?? 'Товар'}: запаса не хватило в ${e.stockoutDays} из ${e.days} дн. Покупатели реже заходят в эту точку.`;
    case 'concentration':
      return grew
        ? `Товар дал ${e.sharePct}% выручки за ${e.days} дн. Поставщик заметил зависимость и поднял цену.`
        : `Доля товара в выручке снизилась до ${e.sharePct}%. Поставщик вернул часть скидки.`;
    case 'write_off':
      return `Подсказка: за ${e.days} дн. списано ${e.pct}% закупки (${e.writeOffCost} из ${e.supplyCost}). Закупайте скоропортящееся меньшими партиями.`;
    case 'memory': return 'Рынок помнит вас по прошлой партии.';
    case 'reset': return 'Вы сбросили адаптацию. Параметр вернулся к начальному значению.';
  }
}
