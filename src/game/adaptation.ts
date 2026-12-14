import { ADAPTATION as A } from './rules.js';

export type AdaptationParam = 'demand' | 'reputation' | 'cost';
export type AdaptationChange = {
  storeId: string | null;
  productId: number | null;
  ruleCode: 'price' | 'stockout' | 'concentration' | 'write_off';
  /** null у подсказки: она ничего не меняет. */
  param: AdaptationParam | null;
  before: number | null;
  after: number | null;
  evidence: Record<string, number>;
};

/** Сводка операций за окно. Других входных данных у адаптации нет. */
export type AdaptationSignals = {
  windowDays: number;
  prices: { storeId: string; productId: number; avgPrice: number; refPrice: number }[];
  stockouts: { storeId: string; days: number; worstProductId: number; worstDays: number }[];
  revenueShares: { productId: number; sharePct: number }[];
  writeOffs: { storeId: string; writeOffCost: number; supplyCost: number }[];
};

export type ReadParam = (param: AdaptationParam, storeId: string | null, productId: number | null) => number;

const clamp = (value: number, range: { min: number; max: number }) =>
  Math.min(range.max, Math.max(range.min, value));

export function computeAdaptation(signals: AdaptationSignals, read: ReadParam): AdaptationChange[] {
  if (signals.windowDays < A.minDays) return [];
  const changes: AdaptationChange[] = [];
  const push = (
    ruleCode: AdaptationChange['ruleCode'], param: AdaptationParam, storeId: string | null,
    productId: number | null, direction: -1 | 0 | 1, evidence: Record<string, number>,
    eventProductId = productId,
  ) => {
    const before = read(param, storeId, productId);
    const after = clamp(before + direction * A.step, A[param]);
    if (after === before) return;
    changes.push({ storeId, productId: eventProductId, ruleCode, param, before, after, evidence });
  };

  for (const s of signals.prices) {
    const expensive = s.avgPrice * 100 > s.refPrice * A.demand.pricePct;
    push('price', 'demand', s.storeId, s.productId, expensive ? -1 : 1, {
      avgPrice: Math.round(s.avgPrice), refPrice: s.refPrice,
      overPct: Math.round((s.avgPrice / s.refPrice - 1) * 100), days: signals.windowDays,
    });
  }
  for (const s of signals.stockouts) {
    if (s.days < A.minDays) continue;
    const direction = s.worstDays >= A.reputation.stockoutDays ? -1 : s.worstDays === 0 ? 1 : 0;
    push('stockout', 'reputation', s.storeId, null, direction,
      { stockoutDays: s.worstDays, days: s.days }, s.worstDays > 0 ? s.worstProductId : null);
  }
  for (const s of signals.revenueShares) {
    push('concentration', 'cost', null, s.productId, s.sharePct > A.cost.sharePct ? 1 : -1,
      { sharePct: Math.round(s.sharePct), days: signals.windowDays });
  }
  for (const s of signals.writeOffs) {
    if (s.supplyCost <= 0 || s.writeOffCost * 100 <= s.supplyCost * A.writeOffPct) continue;
    changes.push({
      storeId: s.storeId, productId: null, ruleCode: 'write_off', param: null, before: null, after: null,
      evidence: {
        writeOffCost: s.writeOffCost, supplyCost: s.supplyCost,
        pct: Math.round((s.writeOffCost / s.supplyCost) * 100), days: signals.windowDays,
      },
    });
  }
  return changes;
}
