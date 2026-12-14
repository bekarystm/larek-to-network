// Договор между сервером и страницей. Только типы.

export type OperationType =
  | 'start_capital' | 'supply' | 'sale' | 'write_off' | 'fixed_cost' | 'upgrade' | 'store_open' | 'withdrawal';
export type Source = 'player' | 'customer' | 'automation' | 'system';

export interface ProductView {
  id: number; code: string; name: string; refPrice: number; price: number; unitCost: number; baseCost: number;
  stock: number; shelfLifeDays: number | null;
  /** null: складской учёт не куплен. */
  expiringToday: number | null;
  demandCoef: number;
  /** Подсказка для первой закупки, дальше null. */
  starterQty: number | null;
  rule: { minQty: number; targetQty: number; enabled: boolean } | null;
  yesterday: { sold: number | null; margin: number | null; lost: number | null; ranOut: boolean } | null;
}
export interface StoreView {
  id: string; no: number; name: string; kind: 'kiosk' | 'shop'; fixedCost: number; reputation: number;
  products: ProductView[];
}
export interface ReportView {
  revenue: number; cogs: number; writeOffs: number; fixedCosts: number; operatingProfit: number;
  supplies: number; investments: number; withdrawals: number; cashStart: number; cashEnd: number;
  cashChange: number; inventoryStart: number; inventoryEnd: number;
}
export interface GameState {
  day: number; phase: 'morning' | 'open'; status: 'active' | 'won' | 'lost'; stage: 'kiosk' | 'shop' | 'network';
  isDemo: boolean; cash: number; ownerMoney: number; withdrawable: number; inventoryCost: number; fixedCosts: number;
  negativeDays: number; negativeDaysToLose: number; customersLeft: boolean;
  stores: StoreView[];
  upgrades: { code: 'register' | 'inventory'; name: string; price: number; gives: string; owned: boolean }[];
  expansion: {
    name: string; price: number; gives: string[]; cashAfter: number; fullStockCost: number;
    checks: { label: string; current: string; ok: boolean }[];
  } | null;
  win: { stores: number; storesNeeded: number; days: number; daysNeeded: number };
  history: { day: number; revenue: number; operatingProfit: number; cashEnd: number }[];
  hints: string[];
  adaptation: { sinceDay: number; windowDays: number; minDays: number; costs: { productId: number; name: string; coef: number; baseCost: number; unitCost: number }[] };
}

/** Что изменило действие игрока. */
export interface Outcome {
  title: string;
  cashBefore: number; cashAfter: number;
  stock: { store: string; product: string; before: number; after: number }[];
  notes: string[];
  days?: { day: number; revenue: number; operatingProfit: number; cashEnd: number }[];
  customer?: { storeId: string; items: { productId: number; qty: number }[]; missing: string[]; total: number } | null;
}
export interface ActionResponse { state: GameState; outcome: Outcome }

export interface OperationView {
  id: string; seq: number; day: number; type: OperationType; source: Source; store: string | null; note: string | null;
  cashBefore: number; cashAfter: number; amount: number;
  items: {
    product: string; qtyDelta: number; unitCost: number; unitPrice: number | null; stockBefore: number; stockAfter: number;
  }[];
}
export interface OperationPage {
  rows: OperationView[]; total: number; page: number; pageSize: number;
  sums: { income: number; outcome: number; change: number };
}
export interface PeriodReport {
  from: number; to: number; total: ReportView;
  stores: { name: string; revenue: number; cogs: number; writeOffs: number; fixedCosts: number; operatingProfit: number }[];
  /** null: касса не куплена. */
  products: { name: string; sold: number; revenue: number; margin: number; lost: number | null }[] | null;
}
export interface ReconcileCheck { title: string; leftLabel: string; left: number; rightLabel: string; right: number; ok: boolean }
export interface AutomationRunView {
  id: number; day: number; store: string; product: string; status: 'done' | 'partial' | 'rejected';
  orderedQty: number; requestedQty: number; stockBefore: number; stockAfter: number;
  cashBefore: number; cashAfter: number; reason: string; operationSeq: number | null;
}
export interface AdaptationEventView {
  id: number; day: number; ruleCode: 'price' | 'stockout' | 'concentration' | 'write_off' | 'memory' | 'reset';
  param: 'demand' | 'reputation' | 'cost' | null; store: string | null; product: string | null;
  before: number | null; after: number | null; reason: string;
}
