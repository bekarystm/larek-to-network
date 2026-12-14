import { sql } from 'drizzle-orm';
import {
  boolean, check, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique,
  uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

// Деньги: целые единицы валюты. Коэффициенты: сотые доли (95 = 0,95).

export const players = pgTable('players', {
  id: uuid().primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const products = pgTable('products', {
  id: integer().primaryKey(),
  code: text().notNull().unique(),
  name: text().notNull(),
  baseCost: integer('base_cost').notNull(),
  refPrice: integer('ref_price').notNull(),
  baseDemand: integer('base_demand').notNull(),
  shelfLifeDays: integer('shelf_life_days'),
  minStage: text('min_stage').$type<'kiosk' | 'shop'>().notNull(),
});

/** Память рынка: переживает «Новую игру», очищается сбросом адаптации. */
export const playerMarketMemory = pgTable('player_market_memory', {
  playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  productId: integer('product_id').notNull().references(() => products.id),
  demandCoef: integer('demand_coef').notNull(),
  costCoef: integer('cost_coef').notNull(),
}, (t) => [primaryKey({ columns: [t.playerId, t.productId] })]);

export const games = pgTable('games', {
  id: uuid().primaryKey(),
  playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  isCurrent: boolean('is_current').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(false),
  status: text().$type<'active' | 'won' | 'lost'>().notNull().default('active'),
  stage: text().$type<'kiosk' | 'shop' | 'network'>().notNull().default('kiosk'),
  day: integer().notNull().default(1),
  phase: text().$type<'morning' | 'open'>().notNull().default('morning'),
  nextCustomerNo: integer('next_customer_no').notNull().default(0),
  cash: integer().notNull().default(0),
  negativeDays: integer('negative_days').notNull().default(0),
  seed: integer().notNull(),
  rulesVersion: integer('rules_version').notNull(),
  adaptationSinceDay: integer('adaptation_since_day').notNull().default(1),
  lastSeq: integer('last_seq').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('games_one_current').on(t.playerId).where(sql`${t.isCurrent}`),
]);

const gameRef = () => uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' });

export const gameUpgrades = pgTable('game_upgrades', {
  gameId: gameRef(),
  code: text().$type<'register' | 'inventory'>().notNull(),
  boughtDay: integer('bought_day').notNull(),
}, (t) => [primaryKey({ columns: [t.gameId, t.code] })]);

export const stores = pgTable('stores', {
  id: uuid().primaryKey(),
  gameId: gameRef(),
  no: integer().notNull(),
  name: text().notNull(),
  kind: text().$type<'kiosk' | 'shop'>().notNull(),
  openedDay: integer('opened_day').notNull(),
}, (t) => [unique().on(t.gameId, t.no)]);

const storeRef = () => uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' });
const storeRefOptional = () => uuid('store_id').references(() => stores.id, { onDelete: 'cascade' });
const productRef = () => integer('product_id').notNull().references(() => products.id);

export const storeProducts = pgTable('store_products', {
  storeId: storeRef(),
  productId: productRef(),
  price: integer().notNull(),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.productId] }),
  check('store_products_price_positive', sql`${t.price} > 0`),
]);

/** Единая запись истории: одна операция связывает движения денег и товара. */
export const operations = pgTable('operations', {
  id: uuid().primaryKey(),
  gameId: gameRef(),
  seq: integer().notNull(),
  day: integer().notNull(),
  storeId: storeRefOptional(),
  type: text().$type<
    'start_capital' | 'supply' | 'sale' | 'write_off' | 'fixed_cost' | 'upgrade' | 'store_open' | 'withdrawal'
  >().notNull(),
  source: text().$type<'player' | 'customer' | 'automation' | 'system'>().notNull(),
  note: text(),
  cashBefore: integer('cash_before').notNull(),
  cashAfter: integer('cash_after').notNull(),
}, (t) => [
  unique().on(t.gameId, t.seq),
  index('operations_game_day').on(t.gameId, t.day),
]);

const operationRef = () =>
  uuid('operation_id').notNull().references(() => operations.id, { onDelete: 'cascade' });

export const stockBatches = pgTable('stock_batches', {
  id: uuid().primaryKey(),
  storeId: storeRef(),
  productId: productRef(),
  supplyOperationId: uuid('supply_operation_id').notNull()
    .references(() => operations.id, { onDelete: 'cascade' }),
  seq: integer().notNull(),
  qtyReceived: integer('qty_received').notNull(),
  qtyLeft: integer('qty_left').notNull(),
  unitCost: integer('unit_cost').notNull(),
  expiresDay: integer('expires_day'),
}, (t) => [
  check('stock_batches_left_range', sql`${t.qtyLeft} >= 0 and ${t.qtyLeft} <= ${t.qtyReceived}`),
  index('stock_batches_store').on(t.storeId, t.productId),
]);

export const stockMovements = pgTable('stock_movements', {
  id: serial().primaryKey(),
  operationId: operationRef(),
  storeId: storeRef(),
  productId: productRef(),
  batchId: uuid('batch_id').notNull().references(() => stockBatches.id, { onDelete: 'cascade' }),
  type: text().$type<'supply' | 'sale' | 'write_off'>().notNull(),
  qtyDelta: integer('qty_delta').notNull(),
  unitCost: integer('unit_cost').notNull(),
  unitPrice: integer('unit_price'),
  stockBefore: integer('stock_before').notNull(),
  stockAfter: integer('stock_after').notNull(),
}, (t) => [
  check('stock_movements_balance', sql`${t.stockAfter} = ${t.stockBefore} + ${t.qtyDelta} and ${t.stockAfter} >= 0`),
  index('stock_movements_operation').on(t.operationId),
  index('stock_movements_store').on(t.storeId, t.productId),
]);

export const cashEntries = pgTable('cash_entries', {
  id: serial().primaryKey(),
  operationId: operationRef(),
  gameId: gameRef(),
  storeId: storeRefOptional(),
  day: integer().notNull(),
  type: text().notNull(),
  amount: integer().notNull(),
}, (t) => [
  index('cash_entries_game_day').on(t.gameId, t.day),
  index('cash_entries_operation').on(t.operationId),
]);

export const automationRules = pgTable('automation_rules', {
  id: uuid().primaryKey(),
  storeId: storeRef(),
  productId: productRef(),
  minQty: integer('min_qty').notNull(),
  targetQty: integer('target_qty').notNull(),
  enabled: boolean().notNull().default(true),
}, (t) => [
  unique().on(t.storeId, t.productId),
  check('automation_rules_range', sql`${t.minQty} > 0 and ${t.targetQty} >= ${t.minQty}`),
]);

export const automationRuns = pgTable('automation_runs', {
  id: serial().primaryKey(),
  ruleId: uuid('rule_id').notNull().references(() => automationRules.id, { onDelete: 'cascade' }),
  gameId: gameRef(),
  day: integer().notNull(),
  operationId: uuid('operation_id').references(() => operations.id, { onDelete: 'cascade' }),
  status: text().$type<'done' | 'partial' | 'rejected'>().notNull(),
  minQty: integer('min_qty').notNull(),
  targetQty: integer('target_qty').notNull(),
  requestedQty: integer('requested_qty').notNull(),
  orderedQty: integer('ordered_qty').notNull(),
  stockBefore: integer('stock_before').notNull(),
  stockAfter: integer('stock_after').notNull(),
  cashBefore: integer('cash_before').notNull(),
  cashAfter: integer('cash_after').notNull(),
  reason: text().notNull(),
}, (t) => [index('automation_runs_game').on(t.gameId, t.day)]);

export const adaptationParams = pgTable('adaptation_params', {
  id: serial().primaryKey(),
  gameId: gameRef(),
  storeId: storeRefOptional(),
  productId: integer('product_id').references(() => products.id),
  param: text().$type<'demand' | 'reputation' | 'cost'>().notNull(),
  value: integer().notNull(),
}, (t) => [
  unique('adaptation_params_key').on(t.gameId, t.storeId, t.productId, t.param).nullsNotDistinct(),
]);

export const adaptationEvents = pgTable('adaptation_events', {
  id: serial().primaryKey(),
  gameId: gameRef(),
  day: integer().notNull(),
  storeId: storeRefOptional(),
  productId: integer('product_id').references(() => products.id),
  ruleCode: text('rule_code').$type<
    'price' | 'stockout' | 'concentration' | 'write_off' | 'memory' | 'reset'
  >().notNull(),
  param: text().$type<'demand' | 'reputation' | 'cost'>(),
  valueBefore: integer('value_before'),
  valueAfter: integer('value_after'),
  evidence: jsonb().$type<Record<string, number>>().notNull(),
}, (t) => [index('adaptation_events_game').on(t.gameId, t.day)]);

export const dayReports = pgTable('day_reports', {
  gameId: gameRef(),
  day: integer().notNull(),
  revenue: integer().notNull(),
  cogs: integer().notNull(),
  writeOffs: integer('write_offs').notNull(),
  fixedCosts: integer('fixed_costs').notNull(),
  operatingProfit: integer('operating_profit').notNull(),
  supplies: integer().notNull(),
  investments: integer().notNull(),
  withdrawals: integer().notNull(),
  cashStart: integer('cash_start').notNull(),
  cashEnd: integer('cash_end').notNull(),
}, (t) => [primaryKey({ columns: [t.gameId, t.day] })]);

/** Спрос фиксируется при открытии дня. `demand` и `lost` не отдаются странице без складского учёта. */
export const dayReportLines = pgTable('day_report_lines', {
  gameId: gameRef(),
  day: integer().notNull(),
  storeId: storeRef(),
  productId: productRef(),
  price: integer().notNull(),
  demand: integer().notNull(),
  sold: integer().notNull().default(0),
  lost: integer().notNull().default(0),
  ranOut: boolean('ran_out').notNull().default(false),
}, (t) => [primaryKey({ columns: [t.storeId, t.day, t.productId] })]);
