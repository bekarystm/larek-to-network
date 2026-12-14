import { STORE_KINDS, type Product, type StoreKind } from './rules.js';

/** Генератор с зерном из строки: одинаковые входные данные дают одинаковый день. */
export function seededRandom(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function priceMultiplier(price: number, refPrice: number): number {
  return Math.min(2, Math.max(0, 3 - (2 * price) / refPrice));
}

export function dailyDemand(input: {
  product: Product; kind: StoreKind; price: number; reputation: number; demandCoef: number;
  seed: number; day: number; storeNo: number;
}): number {
  const { product } = input;
  const noise = 0.9 + 0.2 * seededRandom(`${input.seed}:${input.day}:${input.storeNo}:${product.id}`)();
  return Math.round(
    product.baseDemand * (STORE_KINDS[input.kind].demandPct / 100)
    * priceMultiplier(input.price, product.refPrice)
    * (input.reputation / 100) * (input.demandCoef / 100) * noise,
  );
}

export type Customer = { storeId: string; items: { productId: number; qty: number }[] };

/** Разбивает спрос дня на покупателей: 1–3 штуки товара, иногда два товара в чеке. */
export function buildCustomers(
  demand: { storeId: string; storeNo: number; productId: number; qty: number }[], seed: number, day: number,
): Customer[] {
  const random = seededRandom(`${seed}:${day}:customers`);
  const sorted = [...demand].sort((a, b) => a.storeNo - b.storeNo || a.productId - b.productId);
  const customers: Customer[] = [];
  for (const storeId of new Set(sorted.map((d) => d.storeId))) {
    const wishes: { productId: number; qty: number }[] = [];
    for (const line of sorted) {
      if (line.storeId !== storeId) continue;
      for (let left = line.qty; left > 0;) {
        const qty = Math.min(left, 1 + Math.floor(random() * 3));
        wishes.push({ productId: line.productId, qty });
        left -= qty;
      }
    }
    shuffle(wishes, random);
    while (wishes.length > 0) {
      const items = [wishes.pop()!];
      const next = wishes.at(-1);
      if (next && next.productId !== items[0]!.productId && random() < 0.35) items.push(wishes.pop()!);
      customers.push({ storeId, items });
    }
  }
  return shuffle(customers, random);
}

function shuffle<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}
