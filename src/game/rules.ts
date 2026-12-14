// Все числа баланса в одном месте. При изменении расчёта увеличьте RULES_VERSION.

export const RULES_VERSION = 1;
export const START_CASH = 30_000;
export const NEGATIVE_DAYS_TO_LOSE = 3;
export const WIN_STORES = 3;
export const WIN_PROFIT_DAYS = 7;
export const MAX_RUN_DAYS = 30;

export type Stage = 'kiosk' | 'shop' | 'network';
export type StoreKind = 'kiosk' | 'shop';
export type UpgradeCode = 'register' | 'inventory';

export const PRODUCTS = [
  { id: 1, code: 'bread', name: 'Хлеб', baseCost: 100, refPrice: 150, baseDemand: 30, shelfLifeDays: 2, minStage: 'kiosk' },
  { id: 2, code: 'water', name: 'Вода', baseCost: 120, refPrice: 200, baseDemand: 25, shelfLifeDays: null, minStage: 'kiosk' },
  { id: 3, code: 'chips', name: 'Чипсы', baseCost: 250, refPrice: 400, baseDemand: 12, shelfLifeDays: null, minStage: 'kiosk' },
  { id: 4, code: 'chocolate', name: 'Шоколад', baseCost: 200, refPrice: 320, baseDemand: 10, shelfLifeDays: null, minStage: 'kiosk' },
  { id: 5, code: 'milk', name: 'Молоко', baseCost: 180, refPrice: 270, baseDemand: 20, shelfLifeDays: 4, minStage: 'shop' },
  { id: 6, code: 'juice', name: 'Сок', baseCost: 220, refPrice: 350, baseDemand: 12, shelfLifeDays: null, minStage: 'shop' },
  { id: 7, code: 'cookies', name: 'Печенье', baseCost: 160, refPrice: 250, baseDemand: 14, shelfLifeDays: null, minStage: 'shop' },
  { id: 8, code: 'coffee', name: 'Кофе', baseCost: 900, refPrice: 1400, baseDemand: 3, shelfLifeDays: null, minStage: 'shop' },
] as const satisfies readonly {
  id: number; code: string; name: string; baseCost: number; refPrice: number;
  baseDemand: number; shelfLifeDays: number | null; minStage: StoreKind;
}[];

export type Product = {
  id: number; code: string; name: string; baseCost: number; refPrice: number;
  baseDemand: number; shelfLifeDays: number | null; minStage: StoreKind;
};
export const PRODUCT_BY_ID: ReadonlyMap<number, Product> = new Map(PRODUCTS.map((p) => [p.id, p]));

export const STORE_KINDS: Record<StoreKind, { fixedCost: number; demandPct: number }> = {
  kiosk: { fixedCost: 2_500, demandPct: 100 },
  shop: { fixedCost: 8_000, demandPct: 150 },
};

export const STORE_NAMES = ['Магазин у остановки', 'Магазин на рынке', 'Магазин у вокзала'] as const;
export const KIOSK_NAME = 'Ларёк у остановки';

export const UPGRADES: Record<UpgradeCode, { name: string; price: number; gives: string }> = {
  register: { name: 'Касса', price: 5_000, gives: 'Продажи и маржа по каждому товару' },
  inventory: { name: 'Складской учёт', price: 15_000, gives: 'Упущенный спрос в штуках и сроки годности' },
};

export type Expansion = {
  code: 'shop' | 'store2' | 'store3';
  name: string; price: number; minCash: number; profitDays: number; needUpgrades: UpgradeCode[];
  gives: string[];
};
export const EXPANSIONS: readonly Expansion[] = [
  {
    code: 'shop', name: 'Магазин', price: 30_000, minCash: 60_000, profitDays: 3, needUpgrades: [],
    gives: ['Ещё 4 товара: молоко, сок, печенье, кофе', 'Покупателей в 1,5 раза больше', 'Расходы 8 000 в день вместо 2 500'],
  },
  {
    code: 'store2', name: 'Сеть: вторая точка', price: 100_000, minCash: 150_000, profitDays: 7,
    needUpgrades: ['register', 'inventory'],
    gives: ['Вторая точка со своим складом и ценами', 'Сравнение прибыли точек', 'Копирование цен и правил между точками'],
  },
  {
    code: 'store3', name: 'Сеть: третья точка', price: 120_000, minCash: 180_000, profitDays: 7, needUpgrades: [],
    gives: ['Третья точка', `Победа после ${WIN_PROFIT_DAYS} прибыльных дней подряд`],
  },
];

export const ADAPTATION = {
  windowDays: 7,
  minDays: 3,
  initial: 100,
  step: 5,
  demand: { min: 70, max: 100, pricePct: 115 },
  reputation: { min: 70, max: 110, stockoutDays: 3 },
  cost: { min: 100, max: 120, sharePct: 50 },
  writeOffPct: 10,
} as const;
