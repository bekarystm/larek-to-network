import { randomInt, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../db/database.js';
import * as t from '../db/schema.js';
import { computeAdaptation, type AdaptationParam, type AdaptationSignals } from './adaptation.js';
import { buildCustomers, dailyDemand, type Customer } from './demand.js';
import {
  ADAPTATION, EXPANSIONS, KIOSK_NAME, NEGATIVE_DAYS_TO_LOSE, PRODUCTS, PRODUCT_BY_ID, RULES_VERSION,
  START_CASH, STORE_KINDS, STORE_NAMES, UPGRADES, WIN_PROFIT_DAYS, WIN_STORES,
  type Expansion, type Product, type UpgradeCode,
} from './rules.js';

type Game = typeof t.games.$inferSelect;
type Store = typeof t.stores.$inferSelect;
type Batch = typeof t.stockBatches.$inferSelect;
type Rule = typeof t.automationRules.$inferSelect;
type Operation = typeof t.operations.$inferInsert;
type DayLine = typeof t.dayReportLines.$inferSelect;
export type DayReport = typeof t.dayReports.$inferSelect;
export type Served = {
  customer: Customer; sold: { productId: number; qty: number; price: number }[];
  missing: number[]; total: number;
};
export type DayResult = {
  report: DayReport; ranOut: { storeId: string; productId: number }[];
  automation: { done: number; partial: number; rejected: number };
};

/** Ошибка правил игры: её текст показывается игроку. */
export class GameError extends Error {}

const money = (value: number) => value.toLocaleString('ru-RU');
const CHUNK = 500;

/**
 * Партия, загруженная внутри транзакции. Деньги и остатки меняются только через `post`,
 * поэтому запись журнала и изменение остатка не могут разойтись. `flush` сохраняет накопленное.
 */
export class GameSession {
  private newOperations: Operation[] = [];
  private newMovements: (typeof t.stockMovements.$inferInsert)[] = [];
  private newCash: (typeof t.cashEntries.$inferInsert)[] = [];
  private newBatches = new Set<Batch>();
  private changedBatches = new Set<Batch>();
  private newRuns: (typeof t.automationRuns.$inferInsert)[] = [];
  private changedLines = new Set<DayLine>();
  private customers: Customer[] | null = null;

  private constructor(
    private readonly tx: Tx,
    readonly game: Game,
    readonly stores: Store[],
    private readonly prices: Map<string, number>,
    private batches: Batch[],
    private readonly rules: Rule[],
    private readonly upgrades: Set<UpgradeCode>,
    private readonly params: Map<string, number>,
    private lines: DayLine[],
  ) {}

  // ---------- создание и загрузка ----------

  static async create(tx: Tx, playerId: string, options: { isDemo?: boolean; seed?: number } = {}): Promise<GameSession> {
    await tx.update(t.games).set({ isCurrent: false })
      .where(and(eq(t.games.playerId, playerId), eq(t.games.isCurrent, true)));
    const id = randomUUID();
    await tx.insert(t.games).values({
      id, playerId, isDemo: options.isDemo ?? false, seed: options.seed ?? randomInt(1, 2 ** 31 - 1),
      rulesVersion: RULES_VERSION,
    });
    const storeId = randomUUID();
    await tx.insert(t.stores).values({ id: storeId, gameId: id, no: 1, name: KIOSK_NAME, kind: 'kiosk', openedDay: 1 });
    await tx.insert(t.storeProducts).values(
      PRODUCTS.filter((p) => p.minStage === 'kiosk').map((p) => ({ storeId, productId: p.id, price: p.refPrice })),
    );
    const session = await GameSession.load(tx, playerId);
    // День 0: стартовый капитал не попадает в итоги ни одного периода.
    session.post({ type: 'start_capital', source: 'system', storeId: null, cash: START_CASH, day: 0, note: 'Стартовый капитал' });
    if (!options.isDemo) await session.recallMarket();
    await session.flush();
    return session;
  }

  static async load(tx: Tx, playerId: string): Promise<GameSession> {
    const [game] = await tx.select().from(t.games)
      .where(and(eq(t.games.playerId, playerId), eq(t.games.isCurrent, true)));
    if (!game) throw new GameError('Партия не найдена. Обновите страницу.');
    const stores = await tx.select().from(t.stores).where(eq(t.stores.gameId, game.id)).orderBy(asc(t.stores.no));
    const storeIds = stores.map((s) => s.id);
    const prices = await tx.select().from(t.storeProducts).where(inArray(t.storeProducts.storeId, storeIds));
    const batches = await tx.select().from(t.stockBatches)
      .where(and(inArray(t.stockBatches.storeId, storeIds), gt(t.stockBatches.qtyLeft, 0)))
      .orderBy(asc(t.stockBatches.seq));
    const rules = await tx.select().from(t.automationRules).where(inArray(t.automationRules.storeId, storeIds));
    const upgrades = await tx.select().from(t.gameUpgrades).where(eq(t.gameUpgrades.gameId, game.id));
    const params = await tx.select().from(t.adaptationParams).where(eq(t.adaptationParams.gameId, game.id));
    const lines = game.phase === 'open'
      ? await tx.select().from(t.dayReportLines)
        .where(and(eq(t.dayReportLines.gameId, game.id), eq(t.dayReportLines.day, game.day)))
      : [];
    return new GameSession(
      tx, game, stores, new Map(prices.map((p) => [key(p.storeId, p.productId), p.price])), batches, rules,
      new Set(upgrades.map((u) => u.code)),
      new Map(params.map((p) => [paramKey(p.param, p.storeId, p.productId), p.value])), lines,
    );
  }

  // ---------- чтение ----------

  store(id: string): Store {
    const store = this.stores.find((s) => s.id === id);
    if (!store) throw new GameError('Такой точки нет в вашей партии.');
    return store;
  }
  hasProduct(storeId: string, productId: number) { return this.prices.has(key(storeId, productId)); }
  productsOf(storeId: string): Product[] { return PRODUCTS.filter((p) => this.hasProduct(storeId, p.id)); }
  price(storeId: string, productId: number) { return this.prices.get(key(storeId, productId))!; }
  batchesOf(storeId: string, productId: number) {
    return this.batches.filter((b) => b.storeId === storeId && b.productId === productId && b.qtyLeft > 0);
  }
  stock(storeId: string, productId: number) {
    return this.batchesOf(storeId, productId).reduce((sum, b) => sum + b.qtyLeft, 0);
  }
  param(param: AdaptationParam, storeId: string | null, productId: number | null) {
    return this.params.get(paramKey(param, storeId, productId)) ?? ADAPTATION.initial;
  }
  unitCost(productId: number) {
    return Math.round(PRODUCT_BY_ID.get(productId)!.baseCost * this.param('cost', null, productId) / 100);
  }
  rule(storeId: string, productId: number) {
    return this.rules.find((r) => r.storeId === storeId && r.productId === productId) ?? null;
  }
  hasUpgrade(code: UpgradeCode) { return this.upgrades.has(code); }
  fixedCosts() { return this.stores.reduce((sum, s) => sum + STORE_KINDS[s.kind].fixedCost, 0); }
  snapshot() {
    return {
      cash: this.game.cash,
      stock: new Map([...this.prices.keys()].map((k) => {
        const [storeId, productId] = k.split('|') as [string, string];
        return [k, this.stock(storeId, Number(productId))] as const;
      })),
    };
  }

  nextExpansion(): Expansion | null {
    if (this.game.stage === 'kiosk') return EXPANSIONS[0]!;
    return EXPANSIONS[this.stores.length] ?? null;
  }

  async expansionChecks(expansion: Expansion) {
    const reports = await this.lastReports(expansion.profitDays);
    const enoughDays = reports.length === expansion.profitDays;
    const checks = [{
      label: `Деньги бизнеса от ${money(expansion.minCash)}`,
      current: money(this.game.cash), ok: this.game.cash >= expansion.minCash,
    }];
    if (expansion.code === 'shop') {
      const profitable = reports.filter((r) => r.operatingProfit > 0).length;
      checks.push({
        label: 'Последние 3 дня прибыльные', current: `${profitable} из 3`, ok: enoughDays && profitable === 3,
      });
    } else {
      const total = reports.reduce((sum, r) => sum + r.operatingProfit, 0);
      checks.push({
        label: 'Прибыль за последние 7 дней больше нуля',
        current: enoughDays ? money(total) : `прошло дней: ${reports.length}`, ok: enoughDays && total > 0,
      });
    }
    for (const code of expansion.needUpgrades) {
      checks.push({
        label: `Куплено: ${UPGRADES[code].name.toLowerCase()}`,
        current: this.upgrades.has(code) ? 'есть' : 'нет', ok: this.upgrades.has(code),
      });
    }
    return checks;
  }

  async withdrawable() {
    const [profit] = await this.tx.select({ sum: sql<number>`coalesce(sum(${t.dayReports.operatingProfit}), 0)::int` })
      .from(t.dayReports).where(eq(t.dayReports.gameId, this.game.id));
    return Math.max(0, Math.min(this.game.cash, profit!.sum - await this.ownerMoney()));
  }

  async ownerMoney() {
    const [row] = await this.tx.select({ sum: sql<number>`coalesce(-sum(${t.cashEntries.amount}), 0)::int` })
      .from(t.cashEntries).where(and(eq(t.cashEntries.gameId, this.game.id), eq(t.cashEntries.type, 'withdrawal')));
    return row!.sum;
  }

  lastReports(count: number) {
    return this.tx.select().from(t.dayReports).where(eq(t.dayReports.gameId, this.game.id))
      .orderBy(desc(t.dayReports.day)).limit(count);
  }

  // ---------- действия игрока ----------

  assertPlayable() {
    if (this.game.status === 'lost') throw new GameError('Партия проиграна. Начните новую игру.');
  }
  assertDay(day: number) {
    if (day !== this.game.day) {
      throw new GameError(`Сейчас день ${this.game.day}, а страница показывала день ${day}. Данные обновлены, повторите действие.`);
    }
  }
  private assertMorning(what: string) {
    if (this.game.phase !== 'morning') throw new GameError(`${what} можно только утром, до первого покупателя. Завершите день.`);
  }

  supply(storeId: string, lines: { productId: number; qty: number }[], source: 'player' | 'automation' = 'player') {
    this.store(storeId);
    const total = lines.reduce((sum, l) => sum + this.unitCost(l.productId) * l.qty, 0);
    for (const line of lines) {
      if (!this.hasProduct(storeId, line.productId)) throw new GameError('Этот товар пока не продаётся в выбранной точке.');
    }
    if (total > this.game.cash) {
      throw new GameError(
        `Заказ стоит ${money(total)}, а в кассе ${money(this.game.cash)}. Не хватает ${money(total - this.game.cash)}. Заказ не принят, остатки и деньги не изменились.`,
      );
    }
    return this.post({
      type: 'supply', source, storeId, cash: -total,
      receive: lines.map((l) => ({ ...l, unitCost: this.unitCost(l.productId) })),
    });
  }

  async setPrices(storeId: string, prices: { productId: number; price: number }[]) {
    this.assertMorning('Менять цены');
    this.store(storeId);
    const changed: { productId: number; before: number; after: number }[] = [];
    for (const { productId, price } of prices) {
      if (!this.hasProduct(storeId, productId)) throw new GameError('Этот товар пока не продаётся в выбранной точке.');
      const before = this.price(storeId, productId);
      if (before === price) continue;
      this.prices.set(key(storeId, productId), price);
      await this.tx.update(t.storeProducts).set({ price })
        .where(and(eq(t.storeProducts.storeId, storeId), eq(t.storeProducts.productId, productId)));
      changed.push({ productId, before, after: price });
    }
    return changed;
  }

  async setRule(storeId: string, productId: number, input: { minQty: number; targetQty: number; enabled: boolean }) {
    this.store(storeId);
    if (!this.hasProduct(storeId, productId)) throw new GameError('Этот товар пока не продаётся в выбранной точке.');
    const existing = this.rule(storeId, productId);
    if (existing) {
      Object.assign(existing, input);
      await this.tx.update(t.automationRules).set(input).where(eq(t.automationRules.id, existing.id));
    } else {
      const rule = { id: randomUUID(), storeId, productId, ...input };
      this.rules.push(rule);
      await this.tx.insert(t.automationRules).values(rule);
    }
  }

  async copySettings(fromId: string, toId: string) {
    if (this.game.stage !== 'network') throw new GameError('Копирование настроек доступно, когда в сети две точки.');
    this.store(fromId); this.store(toId);
    if (fromId === toId) throw new GameError('Выберите две разные точки.');
    const prices = this.productsOf(fromId).map((p) => ({ productId: p.id, price: this.price(fromId, p.id) }));
    const changed = await this.setPrices(toId, prices);
    let rules = 0;
    for (const rule of this.rules.filter((r) => r.storeId === fromId)) {
      await this.setRule(toId, rule.productId, { minQty: rule.minQty, targetQty: rule.targetQty, enabled: rule.enabled });
      rules++;
    }
    return { prices: changed.length, rules };
  }

  async withdraw(amount: number) {
    const limit = await this.withdrawable();
    if (amount > limit) {
      throw new GameError(`Сейчас можно забрать не больше ${money(limit)}: это заработанная прибыль, которая есть в кассе.`);
    }
    this.post({ type: 'withdrawal', source: 'player', storeId: null, cash: -amount, note: 'Владелец забрал деньги' });
  }

  async buyUpgrade(code: UpgradeCode) {
    if (this.upgrades.has(code)) throw new GameError('Это улучшение уже куплено.');
    const { price, name } = UPGRADES[code];
    this.assertAffordable(price, name);
    this.post({ type: 'upgrade', source: 'player', storeId: null, cash: -price, note: name });
    this.upgrades.add(code);
    await this.tx.insert(t.gameUpgrades).values({ gameId: this.game.id, code, boughtDay: this.game.day });
  }

  async expand(): Promise<Expansion> {
    this.assertMorning('Расширяться');
    const expansion = this.nextExpansion();
    if (!expansion) throw new GameError('Все точки уже открыты.');
    const failed = (await this.expansionChecks(expansion)).filter((c) => !c.ok);
    if (failed.length > 0) throw new GameError(`Пока нельзя. Не выполнено: ${failed.map((c) => c.label.toLowerCase()).join('; ')}.`);

    let store: Store;
    if (expansion.code === 'shop') {
      store = this.stores[0]!;
      store.kind = 'shop';
      store.name = STORE_NAMES[0];
      await this.tx.update(t.stores).set({ kind: 'shop', name: store.name }).where(eq(t.stores.id, store.id));
      this.game.stage = 'shop';
    } else {
      const no = this.stores.length + 1;
      store = { id: randomUUID(), gameId: this.game.id, no, name: STORE_NAMES[no - 1]!, kind: 'shop', openedDay: this.game.day };
      await this.tx.insert(t.stores).values(store);
      this.stores.push(store);
      this.game.stage = 'network';
    }
    const added = PRODUCTS.filter((p) => !this.hasProduct(store.id, p.id));
    await this.tx.insert(t.storeProducts).values(added.map((p) => ({ storeId: store.id, productId: p.id, price: p.refPrice })));
    for (const p of added) this.prices.set(key(store.id, p.id), p.refPrice);
    this.post({ type: 'store_open', source: 'player', storeId: store.id, cash: -expansion.price, note: expansion.name });
    return expansion;
  }

  private assertAffordable(price: number, what: string) {
    if (price > this.game.cash) {
      throw new GameError(`${what}: нужно ${money(price)}, а в кассе ${money(this.game.cash)}. Не хватает ${money(price - this.game.cash)}.`);
    }
  }

  // ---------- день ----------

  /** Автозаказ, фиксация спроса и цен. Повторный вызов в открытом дне ничего не делает. */
  openDay() {
    if (this.game.phase === 'open') return;
    this.runAutomation();
    this.lines = this.stores.flatMap((store) => this.productsOf(store.id).map((product) => {
      const price = this.price(store.id, product.id);
      return {
        gameId: this.game.id, day: this.game.day, storeId: store.id, productId: product.id, price,
        demand: dailyDemand({
          product, kind: store.kind, price, seed: this.game.seed, day: this.game.day, storeNo: store.no,
          reputation: this.param('reputation', store.id, null),
          demandCoef: this.param('demand', store.id, product.id),
        }),
        sold: 0, lost: 0, ranOut: false,
      };
    }));
    for (const line of this.lines) this.changedLines.add(line);
    this.game.phase = 'open';
    this.game.nextCustomerNo = 0;
    this.customers = null;
  }

  private runAutomation() {
    const reserve = this.fixedCosts();
    const due = this.rules
      .filter((r) => r.enabled && this.stock(r.storeId, r.productId) < r.minQty)
      .sort((a, b) => this.stock(a.storeId, a.productId) / a.minQty - this.stock(b.storeId, b.productId) / b.minQty
        || this.store(a.storeId).no - this.store(b.storeId).no || a.productId - b.productId);
    for (const rule of due) {
      const stockBefore = this.stock(rule.storeId, rule.productId);
      const cashBefore = this.game.cash;
      const requestedQty = rule.targetQty - stockBefore;
      const affordable = Math.floor(Math.max(0, cashBefore - reserve) / this.unitCost(rule.productId));
      const orderedQty = Math.min(requestedQty, affordable);
      const operationId = orderedQty > 0
        ? this.supply(rule.storeId, [{ productId: rule.productId, qty: orderedQty }], 'automation') : null;
      const status = orderedQty === requestedQty ? 'done' : orderedQty > 0 ? 'partial' : 'rejected';
      this.newRuns.push({
        ruleId: rule.id, gameId: this.game.id, day: this.game.day, operationId, status,
        minQty: rule.minQty, targetQty: rule.targetQty, requestedQty, orderedQty,
        stockBefore, stockAfter: stockBefore + orderedQty, cashBefore, cashAfter: this.game.cash,
        reason: status === 'done' ? `Остаток ${stockBefore} ниже ${rule.minQty}`
          : `Остаток ${stockBefore} ниже ${rule.minQty}. Денег хватило на ${orderedQty} из ${requestedQty}: ${money(reserve)} отложено на расходы дня`,
      });
    }
  }

  private queue(): Customer[] {
    return this.customers ??= buildCustomers(this.lines.map((l) => ({
      storeId: l.storeId, storeNo: this.store(l.storeId).no, productId: l.productId, qty: l.demand,
    })), this.game.seed, this.game.day);
  }
  hasCustomersLeft() { return this.game.phase === 'morning' || this.game.nextCustomerNo < this.queue().length; }

  /** Обслуживает одного покупателя. null: на сегодня покупателей больше нет. */
  serveNext(): Served | null {
    this.openDay();
    const customer = this.queue()[this.game.nextCustomerNo];
    if (!customer) return null;
    this.game.nextCustomerNo++;

    const sold: Served['sold'] = [];
    const missing: number[] = [];
    for (const { productId, qty } of customer.items) {
      const line = this.lines.find((l) => l.storeId === customer.storeId && l.productId === productId)!;
      const take = Math.min(qty, this.stock(customer.storeId, productId));
      if (take > 0) sold.push({ productId, qty: take, price: line.price });
      if (take < qty) { line.ranOut = true; missing.push(productId); }
      line.sold += take;
      line.lost += qty - take;
      this.changedLines.add(line);
    }
    const total = sold.reduce((sum, s) => sum + s.qty * s.price, 0);
    if (sold.length > 0) {
      this.post({ type: 'sale', source: 'customer', storeId: customer.storeId, cash: total, release: sold });
    }
    return { customer, sold, missing, total };
  }

  async finishDay(): Promise<DayResult> {
    while (this.serveNext());
    const day = this.game.day;
    for (const store of this.stores) {
      const expired = this.batches.filter((b) => b.storeId === store.id && b.qtyLeft > 0 && b.expiresDay !== null && b.expiresDay <= day);
      if (expired.length > 0) {
        this.post({ type: 'write_off', source: 'system', storeId: store.id, cash: 0, expire: expired, note: 'Истёк срок годности' });
      }
      const { fixedCost } = STORE_KINDS[store.kind];
      this.post({ type: 'fixed_cost', source: 'system', storeId: store.id, cash: -fixedCost, note: 'Аренда, свет, зарплата' });
    }
    const runs = this.newRuns;
    await this.flush();
    const automation = { done: 0, partial: 0, rejected: 0 };
    if (runs.length > 0) for (const run of runs) automation[run.status]++;
    else {
      // День открыли отдельным запросом: срабатывания уже сохранены.
      const saved = await this.tx.select({ status: t.automationRuns.status }).from(t.automationRuns)
        .where(and(eq(t.automationRuns.gameId, this.game.id), eq(t.automationRuns.day, day)));
      for (const run of saved) automation[run.status]++;
    }

    const report = await this.saveReport(day);
    const ranOut = this.lines.filter((l) => l.ranOut).map(({ storeId, productId }) => ({ storeId, productId }));
    await this.adapt(day);

    this.game.negativeDays = this.game.cash < 0 ? this.game.negativeDays + 1 : 0;
    if (this.game.negativeDays >= NEGATIVE_DAYS_TO_LOSE) this.game.status = 'lost';
    else if (this.game.status === 'active' && await this.winDays() >= WIN_PROFIT_DAYS) this.game.status = 'won';
    this.game.day++;
    this.game.phase = 'morning';
    this.game.nextCustomerNo = 0;
    this.lines = [];
    this.customers = null;
    await this.flush();
    return { report, ranOut, automation };
  }

  /** Сколько прибыльных дней подряд прошло с открытия последней точки. */
  async winDays() {
    if (this.stores.length < WIN_STORES) return 0;
    const reports = await this.tx.select({ profit: t.dayReports.operatingProfit }).from(t.dayReports)
      .where(and(eq(t.dayReports.gameId, this.game.id), gte(t.dayReports.day, this.stores.at(-1)!.openedDay)))
      .orderBy(desc(t.dayReports.day)).limit(WIN_PROFIT_DAYS);
    const firstLoss = reports.findIndex((r) => r.profit <= 0);
    return firstLoss === -1 ? reports.length : firstLoss;
  }

  private async saveReport(day: number): Promise<DayReport> {
    const cash = await this.tx.select({
      type: t.cashEntries.type, sum: sql<number>`sum(${t.cashEntries.amount})::int`,
    }).from(t.cashEntries).where(and(eq(t.cashEntries.gameId, this.game.id), eq(t.cashEntries.day, day)))
      .groupBy(t.cashEntries.type);
    const goods = await this.tx.select({
      type: t.stockMovements.type,
      cost: sql<number>`(-sum(${t.stockMovements.qtyDelta} * ${t.stockMovements.unitCost}))::int`,
    }).from(t.stockMovements).innerJoin(t.operations, eq(t.operations.id, t.stockMovements.operationId))
      .where(and(eq(t.operations.gameId, this.game.id), eq(t.operations.day, day))).groupBy(t.stockMovements.type);
    const sum = (type: string) => cash.find((c) => c.type === type)?.sum ?? 0;
    const cost = (type: string) => goods.find((g) => g.type === type)?.cost ?? 0;
    const change = cash.reduce((total, c) => total + c.sum, 0);
    const revenue = sum('sale'), cogs = cost('sale'), writeOffs = cost('write_off'), fixedCosts = -sum('fixed_cost');
    const report: DayReport = {
      gameId: this.game.id, day, revenue, cogs, writeOffs, fixedCosts,
      operatingProfit: revenue - cogs - writeOffs - fixedCosts,
      supplies: -sum('supply'), investments: -sum('upgrade') - sum('store_open'), withdrawals: -sum('withdrawal'),
      cashStart: this.game.cash - change, cashEnd: this.game.cash,
    };
    await this.tx.insert(t.dayReports).values(report);
    return report;
  }

  // ---------- адаптация ----------

  private async adapt(day: number) {
    const from = Math.max(this.game.adaptationSinceDay, day - ADAPTATION.windowDays + 1);
    const windowDays = day - from + 1;
    if (windowDays < ADAPTATION.minDays) return;
    const signals = await this.collectSignals(from, day, windowDays);
    const changes = computeAdaptation(signals, (p, s, pr) => this.param(p, s, pr));
    const recentHints = await this.tx.select({ storeId: t.adaptationEvents.storeId }).from(t.adaptationEvents)
      .where(and(eq(t.adaptationEvents.gameId, this.game.id), eq(t.adaptationEvents.ruleCode, 'write_off'),
        gt(t.adaptationEvents.day, day - ADAPTATION.minDays)));
    for (const c of changes) {
      if (c.ruleCode === 'write_off' && recentHints.some((h) => h.storeId === c.storeId)) continue;
      if (c.param !== null && c.after !== null) {
        await this.setParam(c.param, c.storeId, c.param === 'reputation' ? null : c.productId, c.after);
      }
      await this.tx.insert(t.adaptationEvents).values({
        gameId: this.game.id, day, storeId: c.storeId, productId: c.productId, ruleCode: c.ruleCode,
        param: c.param, valueBefore: c.before, valueAfter: c.after, evidence: c.evidence,
      });
    }
    if (changes.some((c) => c.param === 'demand' || c.param === 'cost') && !this.game.isDemo) await this.rememberMarket();
  }

  private async collectSignals(from: number, to: number, windowDays: number): Promise<AdaptationSignals> {
    const inWindow = and(eq(t.operations.gameId, this.game.id), sql`${t.operations.day} between ${from} and ${to}`);
    const goods = await this.tx.select({
      storeId: t.stockMovements.storeId, productId: t.stockMovements.productId, type: t.stockMovements.type,
      qty: sql<number>`sum(abs(${t.stockMovements.qtyDelta}))::int`,
      cost: sql<number>`sum(abs(${t.stockMovements.qtyDelta}) * ${t.stockMovements.unitCost})::int`,
      revenue: sql<number>`coalesce(sum(abs(${t.stockMovements.qtyDelta}) * ${t.stockMovements.unitPrice}), 0)::int`,
    }).from(t.stockMovements).innerJoin(t.operations, eq(t.operations.id, t.stockMovements.operationId))
      .where(inWindow).groupBy(t.stockMovements.storeId, t.stockMovements.productId, t.stockMovements.type);
    const lines = await this.tx.select({
      storeId: t.dayReportLines.storeId, productId: t.dayReportLines.productId,
      avgPrice: sql<number>`avg(${t.dayReportLines.price})::float`,
      days: sql<number>`count(*)::int`,
      stockoutDays: sql<number>`(count(*) filter (where ${t.dayReportLines.ranOut}))::int`,
    }).from(t.dayReportLines)
      .where(and(eq(t.dayReportLines.gameId, this.game.id), sql`${t.dayReportLines.day} between ${from} and ${to}`))
      .groupBy(t.dayReportLines.storeId, t.dayReportLines.productId)
      .orderBy(asc(t.dayReportLines.storeId), asc(t.dayReportLines.productId));

    const sales = goods.filter((g) => g.type === 'sale');
    const revenue = sales.reduce((sum, g) => sum + g.revenue, 0);
    const total = (storeId: string, type: string) =>
      goods.filter((g) => g.storeId === storeId && g.type === type).reduce((sum, g) => sum + g.cost, 0);
    return {
      windowDays,
      prices: lines.filter((l) => l.days >= ADAPTATION.minDays).map((l) => {
        const sale = sales.find((g) => g.storeId === l.storeId && g.productId === l.productId);
        // Продаж не было: смотрим на цену, которая стояла на ценнике.
        return {
          storeId: l.storeId, productId: l.productId, refPrice: PRODUCT_BY_ID.get(l.productId)!.refPrice,
          avgPrice: sale ? sale.revenue / sale.qty : l.avgPrice,
        };
      }),
      stockouts: this.stores.flatMap((store) => {
        const own = lines.filter((l) => l.storeId === store.id);
        if (own.length === 0) return [];
        const worst = own.reduce((a, b) => (b.stockoutDays > a.stockoutDays ? b : a));
        return [{
          storeId: store.id, days: Math.max(...own.map((l) => l.days)),
          worstProductId: worst.productId, worstDays: worst.stockoutDays,
        }];
      }),
      revenueShares: PRODUCTS.map((p) => ({
        productId: p.id,
        sharePct: revenue === 0 ? 0
          : sales.filter((g) => g.productId === p.id).reduce((sum, g) => sum + g.revenue, 0) / revenue * 100,
      })),
      writeOffs: this.stores.map((s) => ({
        storeId: s.id, writeOffCost: total(s.id, 'write_off'), supplyCost: total(s.id, 'supply'),
      })),
    };
  }

  /** Возвращает параметры к начальным. Прошлые операции не меняются, окно расчёта начинается заново. */
  async resetAdaptation() {
    let changed = 0;
    for (const row of await this.tx.select().from(t.adaptationParams).where(eq(t.adaptationParams.gameId, this.game.id))) {
      if (row.value === ADAPTATION.initial) continue;
      changed++;
      await this.tx.insert(t.adaptationEvents).values({
        gameId: this.game.id, day: this.game.day, storeId: row.storeId, productId: row.productId, ruleCode: 'reset',
        param: row.param, valueBefore: row.value, valueAfter: ADAPTATION.initial, evidence: {},
      });
    }
    await this.tx.delete(t.adaptationParams).where(eq(t.adaptationParams.gameId, this.game.id));
    await this.tx.delete(t.playerMarketMemory).where(eq(t.playerMarketMemory.playerId, this.game.playerId));
    this.params.clear();
    this.game.adaptationSinceDay = this.game.phase === 'open' ? this.game.day + 1 : this.game.day;
    return changed;
  }

  private async setParam(param: AdaptationParam, storeId: string | null, productId: number | null, value: number) {
    this.params.set(paramKey(param, storeId, productId), value);
    await this.tx.insert(t.adaptationParams).values({ gameId: this.game.id, storeId, productId, param, value })
      .onConflictDoUpdate({
        target: [t.adaptationParams.gameId, t.adaptationParams.storeId, t.adaptationParams.productId, t.adaptationParams.param],
        set: { value },
      });
  }

  private async rememberMarket() {
    const rows = PRODUCTS.map((p) => {
      const coefs = this.stores.filter((s) => this.hasProduct(s.id, p.id)).map((s) => this.param('demand', s.id, p.id));
      const demandCoef = coefs.length === 0 ? this.param('demand', this.stores[0]!.id, p.id)
        : Math.round(coefs.reduce((a, b) => a + b, 0) / coefs.length);
      return { playerId: this.game.playerId, productId: p.id, demandCoef, costCoef: this.param('cost', null, p.id) };
    });
    await this.tx.insert(t.playerMarketMemory).values(rows).onConflictDoUpdate({
      target: [t.playerMarketMemory.playerId, t.playerMarketMemory.productId],
      set: { demandCoef: sql`excluded.demand_coef`, costCoef: sql`excluded.cost_coef` },
    });
  }

  private async recallMarket() {
    const memory = await this.tx.select().from(t.playerMarketMemory)
      .where(eq(t.playerMarketMemory.playerId, this.game.playerId)).orderBy(asc(t.playerMarketMemory.productId));
    for (const m of memory) {
      for (const [param, storeId, value] of [
        ['demand', this.stores[0]!.id, m.demandCoef], ['cost', null, m.costCoef],
      ] as const) {
        if (value === ADAPTATION.initial) continue;
        await this.setParam(param, storeId, m.productId, value);
        await this.tx.insert(t.adaptationEvents).values({
          gameId: this.game.id, day: this.game.day, storeId, productId: m.productId, ruleCode: 'memory', param,
          valueBefore: ADAPTATION.initial, valueAfter: value, evidence: {},
        });
      }
    }
  }

  // ---------- журнал ----------

  /** Единственное место, где меняются деньги и остатки. Товар списывается по FIFO. */
  private post(input: {
    type: Operation['type']; source: Operation['source']; storeId: string | null; cash: number;
    day?: number; note?: string;
    receive?: { productId: number; qty: number; unitCost: number }[];
    release?: { productId: number; qty: number; price: number }[];
    expire?: Batch[];
  }): string {
    const id = randomUUID();
    const day = input.day ?? this.game.day;
    const cashBefore = this.game.cash;
    this.game.cash += input.cash;
    this.newOperations.push({
      id, gameId: this.game.id, seq: ++this.game.lastSeq, day, storeId: input.storeId,
      type: input.type, source: input.source, note: input.note ?? null, cashBefore, cashAfter: this.game.cash,
    });
    if (input.cash !== 0) {
      this.newCash.push({ operationId: id, gameId: this.game.id, storeId: input.storeId, day, type: input.type, amount: input.cash });
    }
    for (const r of input.receive ?? []) {
      const product = PRODUCT_BY_ID.get(r.productId)!;
      const batch: Batch = {
        id: randomUUID(), storeId: input.storeId!, productId: r.productId, supplyOperationId: id, seq: this.game.lastSeq,
        qtyReceived: r.qty, qtyLeft: 0, unitCost: r.unitCost,
        expiresDay: product.shelfLifeDays === null ? null : day + product.shelfLifeDays - 1,
      };
      this.batches.push(batch);
      this.newBatches.add(batch);
      this.move(id, batch, 'supply', r.qty, null);
    }
    for (const r of input.release ?? []) {
      let left = r.qty;
      for (const batch of this.batchesOf(input.storeId!, r.productId)) {
        if (left === 0) break;
        const take = Math.min(left, batch.qtyLeft);
        this.move(id, batch, 'sale', -take, r.price);
        left -= take;
      }
      if (left > 0) throw new Error('Продажа больше остатка');
    }
    for (const batch of input.expire ?? []) this.move(id, batch, 'write_off', -batch.qtyLeft, null);
    return id;
  }

  private move(operationId: string, batch: Batch, type: 'supply' | 'sale' | 'write_off', qtyDelta: number, unitPrice: number | null) {
    const stockBefore = this.stock(batch.storeId, batch.productId);
    batch.qtyLeft += qtyDelta;
    if (!this.newBatches.has(batch)) this.changedBatches.add(batch);
    this.newMovements.push({
      operationId, storeId: batch.storeId, productId: batch.productId, batchId: batch.id, type, qtyDelta,
      unitCost: batch.unitCost, unitPrice, stockBefore, stockAfter: stockBefore + qtyDelta,
    });
  }

  async flush() {
    const { tx } = this;
    const insert = async <R>(rows: R[], write: (chunk: R[]) => Promise<unknown>) => {
      for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
    };
    await insert(this.newOperations, (rows) => tx.insert(t.operations).values(rows));
    await insert([...this.newBatches], (rows) => tx.insert(t.stockBatches).values(rows));
    await insert(this.newMovements, (rows) => tx.insert(t.stockMovements).values(rows));
    await insert(this.newCash, (rows) => tx.insert(t.cashEntries).values(rows));
    await insert(this.newRuns, (rows) => tx.insert(t.automationRuns).values(rows));
    for (const batch of this.changedBatches) {
      await tx.update(t.stockBatches).set({ qtyLeft: batch.qtyLeft }).where(eq(t.stockBatches.id, batch.id));
    }
    await insert([...this.changedLines], (rows) => tx.insert(t.dayReportLines).values(rows).onConflictDoUpdate({
      target: [t.dayReportLines.storeId, t.dayReportLines.day, t.dayReportLines.productId],
      set: { sold: sql`excluded.sold`, lost: sql`excluded.lost`, ranOut: sql`excluded.ran_out` },
    }));
    const { id, playerId: _playerId, createdAt: _createdAt, ...fields } = this.game;
    await tx.update(t.games).set(fields).where(eq(t.games.id, id));
    this.newOperations = []; this.newMovements = []; this.newCash = []; this.newRuns = [];
    this.newBatches = new Set(); this.changedBatches = new Set(); this.changedLines = new Set();
    this.batches = this.batches.filter((b) => b.qtyLeft > 0);
  }
}

const key = (storeId: string, productId: number) => `${storeId}|${productId}`;
const paramKey = (param: string, storeId: string | null, productId: number | null) =>
  `${param}|${storeId ?? ''}|${productId ?? ''}`;
