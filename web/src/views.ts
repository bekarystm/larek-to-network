import type {
  AdaptationEventView, AutomationRunView, GameState, OperationPage, OperationView, Outcome, PeriodReport, ProductView,
  ReconcileCheck, StoreView,
} from '../../src/shared/api.js';
import { glyph, renderScene } from './scene.js';
import { coef, esc, num, signed, tone } from './util.js';

export type Page<T> = { rows: T[]; total: number; page: number; pageSize: number };
export type Filters = { q: string; storeId: string; type: string; source: string; productId: string; from: string; to: string };
export type Tab = 'store' | 'products' | 'operations' | 'report' | 'automation' | 'adaptation';

export const STAGES = { kiosk: 'Ларёк', shop: 'Магазин', network: 'Сеть' } as const;
export const TYPES = {
  start_capital: 'Стартовый капитал', supply: 'Поставка', sale: 'Продажа', write_off: 'Списание', fixed_cost: 'Расходы дня',
  upgrade: 'Улучшение', store_open: 'Расширение', withdrawal: 'Вывод владельцу',
} as const;
export const SOURCES = { player: 'Игрок', customer: 'Покупатель', automation: 'Автозаказ', system: 'Игра' } as const;
const PARAMS = { demand: 'Спрос', reputation: 'Репутация', cost: 'Закупочная цена' } as const;

const option = (value: string, label: string, current: string) =>
  `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;
const change = (before: string, after: string) => `<span class="change">${before} <i aria-label="стало">→</i> <b>${after}</b></span>`;

export function topBar(s: GameState) {
  const last = s.history.at(-1);
  return `<div class="brand"><b>День ${s.day}</b><span>${STAGES[s.stage]} · ${s.phase === 'morning' ? 'утро' : 'идёт торговля'}${s.isDemo ? ' · демо' : ''}</span></div>
    <dl class="kpis">
      <div class="main ${s.cash < 0 ? 'down' : ''}"><dt>Деньги бизнеса</dt><dd>${num(s.cash)}</dd></div>
      <div><dt>Прибыль вчера</dt><dd class="${last ? tone(last.operatingProfit) : ''}">${last ? signed(last.operatingProfit) : 'ещё нет'}</dd></div>
      <div><dt>Товар на полках</dt><dd>${num(s.inventoryCost)}</dd></div>
      <div class="owner"><dt>Личные деньги</dt><dd>${num(s.ownerMoney)}</dd></div>
    </dl>
    <button class="ghost" data-action="menu">Партия</button>`;
}

export function tabBar(tab: Tab) {
  const tabs: [Tab, string][] = [
    ['store', 'Магазин'], ['products', 'Товары'], ['operations', 'Операции'], ['report', 'Отчёт и сверка'],
    ['automation', 'Автозаказ'], ['adaptation', 'Адаптация'],
  ];
  return tabs.map(([id, label]) => `<button data-action="tab" data-id="${id}"${id === tab ? ' aria-current="page"' : ''}>${label}</button>`).join('');
}

// ---------- магазин ----------

export type Drafts = { order: Map<string, string>; price: Map<string, string> };
export const draftKey = (storeId: string, productId: number) => `${storeId}|${productId}`;

function productCard(s: GameState, store: StoreView, p: ProductView, drafts: Drafts) {
  const k = draftKey(store.id, p.id);
  const price = drafts.price.get(k) ?? String(p.price);
  const order = drafts.order.get(k) ?? '';
  const y = p.yesterday;
  return `<article class="tag ${p.stock === 0 ? 'empty' : ''}">
    <header>${glyph(p.code, 34)}<h3>${esc(p.name)}</h3><span class="stock"><b>${num(p.stock)}</b> шт.</span></header>
    <label class="price">Цена продажи<input id="price-${k}" data-price="${k}" type="number" inputmode="numeric" min="1" max="100000" value="${esc(price)}"${s.phase === 'open' ? ' disabled title="Цены фиксируются до конца дня"' : ''}></label>
    <p class="facts">Закупка ${num(p.unitCost)}${p.unitCost !== p.baseCost ? ` <span class="down">(обычно ${num(p.baseCost)})</span>` : ''} · обычная цена ${num(p.refPrice)}${p.shelfLifeDays ? ` · хранится ${p.shelfLifeDays} дн.` : ''}</p>
    <p class="facts">${y === null ? 'Вчера не продавался' : [
      y.sold !== null ? `Вчера продано ${y.sold}, маржа ${num(y.margin ?? 0)}` : null,
      y.ranOut ? `<span class="down">${y.lost !== null ? `не хватило ${y.lost}` : 'вчера закончился'}</span>` : null,
      p.expiringToday ? `<span class="warn">сегодня истекает ${p.expiringToday}</span>` : null,
      y.sold === null && !y.ranOut ? 'Вчера хватило всем' : null,
    ].filter(Boolean).join(' · ')}</p>
    <div class="order"><label>Заказать<input id="order-${k}" data-order="${k}" type="number" inputmode="numeric" min="0" max="1000" placeholder="0" value="${esc(order)}"></label>
      <button type="button" data-action="add" data-id="${k}" data-qty="10" aria-label="${esc(p.name)}: добавить 10">+10</button>
      <button type="button" data-action="add" data-id="${k}" data-qty="50" aria-label="${esc(p.name)}: добавить 50">+50</button></div>
  </article>`;
}

export function orderTotal(store: StoreView, drafts: Drafts) {
  return store.products.reduce((sum, p) => sum + (Number(drafts.order.get(draftKey(store.id, p.id))) || 0) * p.unitCost, 0);
}
export function orderSummary(s: GameState, store: StoreView, drafts: Drafts) {
  const total = orderTotal(store, drafts);
  const left = s.cash - total;
  return total === 0 ? 'Укажите, сколько товара заказать.'
    : left < 0 ? `Заказ ${num(total)}. <b class="down">Не хватает ${num(-left)}</b>`
      : `Заказ ${num(total)}. Останется <b>${num(left)}</b>${left < s.fixedCosts ? `, а вечером расходы ${num(s.fixedCosts)}` : ''}`;
}

export function outcomePanel(o: Outcome | null) {
  if (!o) {
    return `<section class="receipt" aria-live="polite"><h2>Что изменилось</h2><p>Здесь появится результат каждого действия: деньги и остатки до и после.</p></section>`;
  }
  return `<section class="receipt" aria-live="polite"><h2>${esc(o.title)}</h2>
    <p class="row"><span>Деньги бизнеса</span>${o.cashBefore === o.cashAfter ? `<span>без изменений, ${num(o.cashAfter)}</span>` : `${change(num(o.cashBefore), num(o.cashAfter))}`}</p>
    ${o.cashBefore === o.cashAfter ? '' : `<p class="row total"><span>Изменение</span><b class="${tone(o.cashAfter - o.cashBefore)}">${signed(o.cashAfter - o.cashBefore)}</b></p>`}
    ${o.notes.length ? `<ul>${o.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${o.stock.length ? `<details${o.stock.length <= 8 ? ' open' : ''}><summary>Остатки изменились: ${o.stock.length}</summary>${o.stock.map((x) =>
      `<p class="row"><span>${esc(x.product)}${new Set(o.stock.map((i) => i.store)).size > 1 ? `, ${esc(x.store)}` : ''}</span>${change(num(x.before), num(x.after))}</p>`).join('')}</details>` : ''}
    ${o.days && o.days.length > 1 ? `<details><summary>По дням</summary>${o.days.map((d) =>
      `<p class="row"><span>День ${d.day}</span><b class="${tone(d.operatingProfit)}">${signed(d.operatingProfit)}</b></p>`).join('')}</details>` : ''}
  </section>`;
}

function growth(s: GameState) {
  const e = s.expansion;
  const win = `<p>Точек: ${s.win.stores} из ${s.win.storesNeeded}. ${s.win.stores >= s.win.storesNeeded ? `Прибыльных дней подряд: ${s.win.days} из ${s.win.daysNeeded}.` : `Для победы нужны ${s.win.storesNeeded} точки и ${s.win.daysNeeded} прибыльных дней подряд.`}</p>`;
  const tight = e && e.cashAfter < e.fullStockCost;
  return `<section class="panel"><h2>${e ? `Следующий шаг: ${esc(e.name)}` : s.status === 'won' ? 'Сеть построена' : 'Осталось удержать прибыль'}</h2>
    ${e ? `<ul class="checks">${e.checks.map((c) => `<li class="${c.ok ? 'ok' : ''}"><span>${esc(c.label)}</span><b>${esc(c.current)}</b></li>`).join('')}</ul>
      <p class="label">Что даст</p><ul>${e.gives.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
      ${e.checks.every((c) => c.ok) ? `<p class="${tight ? 'warn' : ''}">После оплаты останется ${num(e.cashAfter)}. Полная закупка для одного магазина стоит около ${num(e.fullStockCost)}.</p>` : ''}
      <button data-action="expand"${e.checks.every((c) => c.ok) && s.phase === 'morning' ? '' : ' disabled'}>Открыть за ${num(e.price)}</button>` : ''}${win}</section>
    <section class="panel"><h2>Улучшения</h2>${s.upgrades.map((u) => `<div class="buy"><div><b>${esc(u.name)}</b><p>${esc(u.gives)}</p></div>
      ${u.owned ? '<span class="done">Есть</span>' : `<button data-action="upgrade" data-id="${u.code}"${s.cash < u.price ? ' disabled' : ''}>${num(u.price)}</button>`}</div>`).join('')}</section>
    <form class="panel" data-form="withdraw"><h2>Забрать себе</h2><p>Можно забрать до <b>${num(s.withdrawable)}</b>: заработанная прибыль, которая есть в кассе. Стартовый капитал остаётся в бизнесе.</p>
      <div class="inline"><label>Сумма<input id="withdraw" name="amount" type="number" inputmode="numeric" min="1" max="${s.withdrawable}" required${s.withdrawable ? '' : ' disabled'}></label>
      <button${s.withdrawable ? '' : ' disabled'}>Забрать</button></div></form>`;
}

export function storeView(s: GameState, store: StoreView, drafts: Drafts, outcome: Outcome | null) {
  const lost = s.status === 'lost';
  return `${renderScene(s, store.id)}
    ${lost ? '<p class="banner bad"><span>Три дня подряд баланс был отрицательным. Партия окончена, но её историю можно изучить.</span><button data-action="new-game">Новая игра</button></p>'
      : s.status === 'won' ? '<p class="banner good"><span>Вы прошли путь от ларька до сети. Можно играть дальше.</span></p>' : ''}
    ${lost ? '' : `<div class="actions"><button data-action="customer"${s.customersLeft ? '' : ' disabled'}>${s.customersLeft ? 'Принять покупателя' : 'Покупателей больше нет'}</button>
      <button class="primary" data-action="finish">Завершить день</button>
      <form class="inline" data-form="run"><label>Прожить дней<input id="run" name="count" type="number" inputmode="numeric" min="1" max="30" value="7" required></label><button>Вперёд</button></form></div>`}
    <div class="columns"><div>
    ${s.hints.length && !lost ? `<ul class="hints">${s.hints.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
      <div class="shelf-head"><h2>${esc(store.name)}</h2><p>Постоянные расходы: ${num(store.fixedCost)} в день</p></div>
      <form data-form="order"><div class="goods">${store.products.map((p) => productCard(s, store, p, drafts)).join('')}</div>
        <div class="order-bar"><p id="order-summary">${orderSummary(s, store, drafts)}</p>
          <button type="button" data-action="prices"${s.phase === 'open' || lost ? ' disabled' : ''}>Сохранить цены</button>
          <button class="primary"${lost ? ' disabled' : ''}>Принять поставку</button></div></form>
    </div><aside>${outcomePanel(outcome)}${lost ? '' : growth(s)}</aside></div>`;
}

// ---------- товары ----------

export type ProductFilters = { q: string; storeId: string; status: string };
export function productRows(s: GameState, f: ProductFilters) {
  const rows = s.stores.filter((x) => !f.storeId || x.id === f.storeId).flatMap((store) => store.products.map((p) => ({ store, p })))
    .filter(({ p }) => p.name.toLowerCase().includes(f.q.trim().toLowerCase()))
    .filter(({ p }) => f.status === 'empty' ? p.stock === 0 : f.status === 'low' ? p.stock > 0 && p.stock < (p.rule?.minQty ?? 10)
      : f.status === 'auto' ? !!p.rule?.enabled : f.status === 'manual' ? !p.rule?.enabled : true);
  if (rows.length === 0) return '<p class="none">Ничего не найдено. Измените поиск или фильтр.</p>';
  return `<table><thead><tr><th>Товар</th><th>Точка</th><th class="n">Остаток</th><th class="n">Закупка</th><th class="n">Цена</th><th class="n">Обычная</th><th class="n">Наценка</th><th class="n">Спрос</th><th>Автозаказ</th><th>Вчера</th></tr></thead><tbody>
    ${rows.map(({ store, p }) => `<tr><td data-label="Товар"><span class="with-glyph">${glyph(p.code, 22)}${esc(p.name)}</span></td><td data-label="Точка">${esc(store.name)}</td>
      <td class="n ${p.stock === 0 ? 'down' : ''}" data-label="Остаток">${num(p.stock)}</td><td class="n" data-label="Закупка">${num(p.unitCost)}</td><td class="n" data-label="Цена">${num(p.price)}</td>
      <td class="n" data-label="Обычная">${num(p.refPrice)}</td><td class="n" data-label="Наценка">${num(Math.round((p.price / p.unitCost - 1) * 100))}%</td><td class="n" data-label="Спрос">${coef(p.demandCoef)}</td>
      <td data-label="Автозаказ">${p.rule?.enabled ? `ниже ${p.rule.minQty} → до ${p.rule.targetQty}` : 'нет'}</td>
      <td data-label="Вчера">${p.yesterday === null ? 'не продавался' : `${p.yesterday.sold === null ? '' : `продано ${p.yesterday.sold}`}${p.yesterday.ranOut ? ' <span class="down">закончился</span>' : p.yesterday.sold === null ? 'хватило' : ''}`}</td></tr>`).join('')}
  </tbody></table><p class="foot">Показано: ${rows.length}. Остаток: ${num(rows.reduce((a, r) => a + r.p.stock, 0))} шт.</p>`;
}
export function productsView(s: GameState, f: ProductFilters) {
  return `<h1>Товары</h1><div class="filters" data-filters="products">
    <label>Поиск<input id="pf-q" name="q" type="search" placeholder="Например, хлеб" value="${esc(f.q)}"></label>
    <label>Точка<select name="storeId">${option('', 'Все', f.storeId)}${s.stores.map((x) => option(x.id, x.name, f.storeId)).join('')}</select></label>
    <label>Состояние<select name="status">${[['', 'Все'], ['empty', 'Нет в наличии'], ['low', 'Заканчивается'], ['auto', 'С автозаказом'], ['manual', 'Без автозаказа']].map(([v, l]) => option(v!, l!, f.status)).join('')}</select></label>
  </div><div id="product-rows" class="table">${productRows(s, f)}</div>`;
}

// ---------- операции ----------

function pager(p: { total: number; page: number; pageSize: number }, name: string) {
  const pages = Math.max(1, Math.ceil(p.total / p.pageSize));
  return pages === 1 ? '' : `<div class="pager"><button data-action="page" data-id="${name}" data-page="${p.page - 1}"${p.page <= 1 ? ' disabled' : ''}>Новее</button>
    <span>Страница ${num(p.page)} из ${num(pages)}</span><button data-action="page" data-id="${name}" data-page="${p.page + 1}"${p.page >= pages ? ' disabled' : ''}>Старее</button></div>`;
}
function operationRow(o: OperationView) {
  return `<tr><td class="n" data-label="№">${o.seq}</td><td class="n" data-label="День">${o.day || 'старт'}</td>
    <td data-label="Операция"><span class="type ${o.type}">${TYPES[o.type]}</span>${o.note && o.type !== 'start_capital' ? `<small>${esc(o.note)}</small>` : ''}</td>
    <td data-label="Точка">${o.store ? esc(o.store) : 'Общая'}<small>${SOURCES[o.source]}</small></td>
    <td data-label="Товары и остатки">${o.items.map((i) => `<div class="item">${esc(i.product)} <b>${signed(i.qtyDelta)}</b> × ${num(i.unitPrice ?? i.unitCost)} <span class="dim">остаток ${num(i.stockBefore)} → ${num(i.stockAfter)}</span></div>`).join('') || '<span class="dim">без товара</span>'}</td>
    <td class="n" data-label="Сумма"><b class="${tone(o.amount)}">${signed(o.amount)}</b></td><td class="n" data-label="Деньги">${num(o.cashBefore)} → ${num(o.cashAfter)}</td></tr>`;
}
export function operationRows(p: OperationPage) {
  if (p.total === 0) return '<p class="none">Операций с такими условиями нет.</p>';
  return `<p class="sums">Найдено <b>${num(p.total)}</b>. Поступило <b class="up">${num(p.sums.income)}</b>, ушло <b class="down">${num(p.sums.outcome)}</b>, изменение денег <b>${signed(p.sums.change)}</b>.</p>
    <div class="table"><table><thead><tr><th class="n">№</th><th class="n">День</th><th>Операция</th><th>Точка</th><th>Товары и остатки</th><th class="n">Сумма</th><th class="n">Деньги</th></tr></thead>
    <tbody>${p.rows.map(operationRow).join('')}</tbody></table></div>${pager(p, 'operations')}`;
}
export function operationsView(s: GameState, f: Filters) {
  const products = s.adaptation.costs;
  return `<h1>Операции</h1><p class="lead">Журнал только пополняется: проведённые записи не меняются. У закупки и списания цена по себестоимости, у продажи по ценнику.</p>
    <div class="filters" data-filters="operations">
    <label>Поиск<input id="of-q" name="q" type="search" placeholder="Товар, точка или №" value="${esc(f.q)}"></label>
    <label>Операция<select name="type">${option('', 'Все', f.type)}${Object.entries(TYPES).map(([v, l]) => option(v, l, f.type)).join('')}</select></label>
    <label>Точка<select name="storeId">${option('', 'Все', f.storeId)}${s.stores.map((x) => option(x.id, x.name, f.storeId)).join('')}</select></label>
    <label>Товар<select name="productId">${option('', 'Все', f.productId)}${products.map((p) => option(String(p.productId), p.name, f.productId)).join('')}</select></label>
    <label>Кто<select name="source">${option('', 'Все', f.source)}${Object.entries(SOURCES).map(([v, l]) => option(v, l, f.source)).join('')}</select></label>
    <label class="short">С дня<input id="of-from" name="from" type="number" min="0" value="${esc(f.from)}"></label>
    <label class="short">По день<input id="of-to" name="to" type="number" min="0" value="${esc(f.to)}"></label>
    <button data-action="clear-filters">Сбросить фильтры</button></div><div id="rows"><p class="loading">Загружаем…</p></div>`;
}

// ---------- отчёт ----------

export function reportView(s: GameState, from: number, to: number) {
  return `<h1>Отчёт и сверка</h1><form class="filters" data-form="period">
    <label class="short">С дня<input id="rf" name="from" type="number" min="1" max="${s.day}" value="${from}" required></label>
    <label class="short">По день<input id="rt" name="to" type="number" min="1" max="${s.day}" value="${to}" required></label><button>Показать</button>
    <button type="button" data-action="period" data-from="1" data-to="${s.day}">Вся игра</button>
    <button type="button" data-action="period" data-from="${Math.max(1, s.day - 7)}" data-to="${Math.max(1, s.day - 1)}">Последние 7 дней</button></form>
    <div id="rows"><p class="loading">Считаем…</p></div>`;
}
export function reportRows(r: PeriodReport, checks: ReconcileCheck[], s: GameState) {
  const t = r.total;
  const line = (label: string, value: number, cls = '') => `<p class="row ${cls}"><span>${label}</span><b>${num(value)}</b></p>`;
  const stockGrowth = t.inventoryEnd - t.inventoryStart;
  const ok = checks.every((c) => c.ok);
  return `<div class="statements"><section class="panel"><h2>Прибыль</h2>${line('Выручка', t.revenue)}${line('Себестоимость проданного', -t.cogs)}${line('Списания', -t.writeOffs)}${line('Постоянные расходы', -t.fixedCosts)}${line('Операционная прибыль', t.operatingProfit, 'total')}</section>
    <section class="panel"><h2>Деньги бизнеса</h2>${line('Было', t.cashStart)}${line('Выручка', t.revenue)}${line('Поставки', -t.supplies)}${line('Постоянные расходы', -t.fixedCosts)}${line('Вложения в развитие', -t.investments)}${line('Забрал владелец', -t.withdrawals)}${line('Стало', t.cashEnd, 'total')}</section>
    <section class="panel"><h2>Почему числа разные</h2><p>Прибыль − изменение денег = ${num(t.operatingProfit)} − ${t.cashChange < 0 ? `(${num(t.cashChange)})` : num(t.cashChange)} = <b>${num(t.operatingProfit - t.cashChange)}</b>. Эти деньги ушли сюда:</p>
      ${line('Прирост запасов', stockGrowth)}${line('Вложения в развитие', t.investments)}${line('Забрал владелец', t.withdrawals)}${line('Вместе', stockGrowth + t.investments + t.withdrawals, 'total')}
      <p class="dim">Закупка не уменьшает прибыль сразу: себестоимость учитывается при продаже или списании. Вывод владельцу расходом не считается.</p></section></div>
    <h2 class="${ok ? 'up' : 'down'}">${ok ? 'Сверка: всё сходится' : 'Сверка: есть расхождения'}</h2><div class="table"><table><thead><tr><th>Что сверяем</th><th>Одна сторона</th><th>Другая сторона</th><th class="n">Разница</th><th>Итог</th></tr></thead><tbody>
      ${checks.map((c) => `<tr><td data-label="Что сверяем">${esc(c.title)}</td><td data-label="Одна сторона">${esc(c.leftLabel)}: <b>${num(c.left)}</b></td><td data-label="Другая сторона">${esc(c.rightLabel)}: <b>${num(c.right)}</b></td><td class="n" data-label="Разница">${num(c.left - c.right)}</td><td data-label="Итог" class="${c.ok ? 'up' : 'down'}">${c.ok ? 'Сходится' : 'Расходится'}</td></tr>`).join('')}</tbody></table></div>
    <h2>По точкам</h2><div class="table"><table><thead><tr><th>Точка</th><th class="n">Выручка</th><th class="n">Себестоимость</th><th class="n">Списания</th><th class="n">Расходы</th><th class="n">Прибыль</th></tr></thead><tbody>
      ${r.stores.map((x) => `<tr><td data-label="Точка">${esc(x.name)}</td><td class="n" data-label="Выручка">${num(x.revenue)}</td><td class="n" data-label="Себестоимость">${num(x.cogs)}</td><td class="n" data-label="Списания">${num(x.writeOffs)}</td><td class="n" data-label="Расходы">${num(x.fixedCosts)}</td><td class="n ${tone(x.operatingProfit)}" data-label="Прибыль"><b>${num(x.operatingProfit)}</b></td></tr>`).join('')}</tbody></table></div>
    <h2>По товарам</h2>${r.products === null ? '<p class="none">Продажи и маржу по товарам откроет касса. Купить её можно на экране «Магазин».</p>' : `<div class="table"><table><thead><tr><th>Товар</th><th class="n">Продано</th><th class="n">Выручка</th><th class="n">Маржа</th><th class="n">Упущено, шт.</th></tr></thead><tbody>
      ${r.products.map((x) => `<tr><td data-label="Товар">${esc(x.name)}</td><td class="n" data-label="Продано">${num(x.sold)}</td><td class="n" data-label="Выручка">${num(x.revenue)}</td><td class="n" data-label="Маржа">${num(x.margin)}</td><td class="n" data-label="Упущено, шт.">${x.lost === null ? 'нужен складской учёт' : num(x.lost)}</td></tr>`).join('')}</tbody></table></div>`}
    ${s.history.length ? `<h2>Последние дни</h2><div class="table"><table><thead><tr><th class="n">День</th><th class="n">Выручка</th><th class="n">Прибыль</th><th class="n">Деньги вечером</th></tr></thead><tbody>
      ${[...s.history].reverse().map((d) => `<tr><td class="n" data-label="День">${d.day}</td><td class="n" data-label="Выручка">${num(d.revenue)}</td><td class="n ${tone(d.operatingProfit)}" data-label="Прибыль">${signed(d.operatingProfit)}</td><td class="n" data-label="Деньги вечером">${num(d.cashEnd)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

// ---------- автозаказ ----------

export function automationView(s: GameState, store: StoreView, outcome: Outcome | null) {
  return `<h1>Автозаказ</h1><p class="lead">Перед первым покупателем игра проверяет остатки. Если товара меньше порога, она докупает его до нормы. ${num(s.fixedCosts)} на расходы дня всегда остаются в кассе: если денег мало, заказ будет частичным.</p>
    <div class="columns"><div>${storePicker(s, store)}
    <form data-form="rules"><div class="table"><table class="rules"><thead><tr><th>Включить</th><th>Товар</th><th class="n">Сейчас</th><th>Если меньше</th><th>Докупить до</th></tr></thead><tbody>
    ${store.products.map((p) => `<tr data-rule="${p.id}"><td data-label="Включить"><input type="checkbox" name="enabled" aria-label="${esc(p.name)}: включить"${p.rule?.enabled ? ' checked' : ''}></td>
      <td data-label="Товар"><span class="with-glyph">${glyph(p.code, 22)}${esc(p.name)}</span></td><td class="n" data-label="Сейчас">${num(p.stock)}</td>
      <td data-label="Если меньше"><input type="number" name="minQty" min="1" max="1000" aria-label="${esc(p.name)}: порог" value="${p.rule?.minQty ?? 10}"></td>
      <td data-label="Докупить до"><input type="number" name="targetQty" min="1" max="1000" aria-label="${esc(p.name)}: норма" value="${p.rule?.targetQty ?? 30}"></td></tr>`).join('')}</tbody></table></div>
    <div class="order-bar"><p>Правила начнут работать со следующего открытия.</p><button class="primary"${s.status === 'lost' ? ' disabled' : ''}>Сохранить правила</button></div></form>
    ${s.stores.length > 1 ? `<form class="filters" data-form="copy"><label>Скопировать цены и правила отсюда в<select name="toId">${s.stores.filter((x) => x.id !== store.id).map((x) => option(x.id, x.name, '')).join('')}</select></label><button${s.phase === 'morning' ? '' : ' disabled title="Цены меняются только утром"'}>Скопировать</button></form>` : ''}
    </div><aside>${outcomePanel(outcome)}</aside></div>
    <h2>Когда срабатывало</h2><div id="rows"><p class="loading">Загружаем…</p></div>`;
}
export function storePicker(s: GameState, store: StoreView) {
  return s.stores.length === 1 ? '' : `<div class="picker">${s.stores.map((x) => `<button data-action="store" data-id="${x.id}" aria-pressed="${x.id === store.id}">${esc(x.name)}</button>`).join('')}</div>`;
}
export function runRows(p: Page<AutomationRunView>) {
  if (p.total === 0) return '<p class="none">Автозаказ ещё не срабатывал.</p>';
  const status = { done: 'Выполнен', partial: 'Частично', rejected: 'Не хватило денег' };
  return `<div class="table"><table><thead><tr><th class="n">День</th><th>Точка</th><th>Товар</th><th>Итог</th><th class="n">Заказано</th><th class="n">Остаток</th><th class="n">Деньги</th><th>Причина</th></tr></thead><tbody>
    ${p.rows.map((r) => `<tr><td class="n" data-label="День">${r.day}</td><td data-label="Точка">${esc(r.store)}</td><td data-label="Товар">${esc(r.product)}</td>
      <td data-label="Итог" class="${r.status === 'done' ? 'up' : 'down'}">${status[r.status]}${r.operationSeq ? `<small>операция № ${r.operationSeq}</small>` : ''}</td><td class="n" data-label="Заказано">${r.orderedQty} из ${r.requestedQty}</td>
      <td class="n" data-label="Остаток">${r.stockBefore} → ${r.stockAfter}</td><td class="n" data-label="Деньги">${num(r.cashBefore)} → ${num(r.cashAfter)}</td><td data-label="Причина">${esc(r.reason)}</td></tr>`).join('')}</tbody></table></div>${pager(p, 'automation')}`;
}

// ---------- адаптация ----------

export function adaptationView(s: GameState) {
  const value = (v: number, better: 'high' | 'low') => `<b class="${v === 100 ? '' : (v > 100) === (better === 'high') ? 'up' : 'down'}">${coef(v)}</b>`;
  const products = s.adaptation.costs.filter((c) => s.stores.some((x) => x.products.some((p) => p.id === c.productId)));
  return `<h1>Адаптация</h1><p class="lead">Рынок отвечает на ваши решения. Каждый вечер игра смотрит операции последних ${s.adaptation.windowDays} дней и сдвигает параметры на 0,05. Изменение действует со следующего дня и не трогает прошлые операции. Сейчас учитываются данные с дня ${s.adaptation.sinceDay}, первый расчёт после ${s.adaptation.minDays} дней.</p>
    <div class="columns even"><div><h2>Параметры сейчас</h2><div class="table"><table><thead><tr><th>Параметр</th>${s.stores.map((x) => `<th class="n">${esc(x.name)}</th>`).join('')}<th class="n">Начало</th></tr></thead><tbody>
      <tr><td data-label="Параметр">Репутация точки</td>${s.stores.map((x) => `<td class="n" data-label="${esc(x.name)}">${value(x.reputation, 'high')}</td>`).join('')}<td class="n" data-label="Начало">1,00</td></tr>
      ${products.map((c) => `<tr><td data-label="Параметр">Спрос: ${esc(c.name.toLowerCase())}</td>${s.stores.map((x) => { const p = x.products.find((i) => i.id === c.productId); return `<td class="n" data-label="${esc(x.name)}">${p ? value(p.demandCoef, 'high') : 'нет'}</td>`; }).join('')}<td class="n" data-label="Начало">1,00</td></tr>`).join('')}</tbody></table></div>
      <h2>Закупочные цены</h2><div class="table"><table><thead><tr><th>Товар</th><th class="n">Коэффициент</th><th class="n">Начало</th><th class="n">Обычная цена</th><th class="n">Сейчас</th></tr></thead><tbody>${products.map((c) => `<tr><td data-label="Товар">${esc(c.name)}</td><td class="n" data-label="Коэффициент">${value(c.coef, 'low')}</td><td class="n" data-label="Начало">1,00</td><td class="n" data-label="Обычная цена">${num(c.baseCost)}</td><td class="n" data-label="Сейчас">${num(c.unitCost)}</td></tr>`).join('')}</tbody></table></div>
    </div><div><h2>Как это работает</h2><dl class="rules-list">
      <dt>Цена продаж выше обычной больше чем на 15%</dt><dd>Спрос на товар в точке снижается, минимум 0,70. Вернёте цену, спрос восстановится до 1,00.</dd>
      <dt>Товар заканчивался в 3 днях из 7</dt><dd>Репутация точки падает, минимум 0,70. Если неделю всего хватало, растёт до 1,10.</dd>
      <dt>Один товар даёт больше половины выручки</dt><dd>Поставщик поднимает его закупочную цену, максимум 1,20.</dd>
      <dt>Списано больше 10% закупки</dt><dd>Вы получите подсказку. Параметры не меняются.</dd></dl>
      <section class="panel"><h2>Сбросить адаптацию</h2><p>Все параметры вернутся к 1,00, партия продолжится. Новый расчёт начнётся без старых продаж.</p><button data-action="reset-adaptation"${s.status === 'lost' ? ' disabled' : ''}>Сбросить адаптацию</button></section></div></div>
    <h2>Что и почему изменилось</h2><div id="rows"><p class="loading">Загружаем…</p></div>`;
}
export function eventRows(p: Page<AdaptationEventView>) {
  if (p.total === 0) return '<p class="none">Параметры ещё не менялись. Первый расчёт будет вечером третьего дня.</p>';
  return `<div class="table"><table><thead><tr><th class="n">День</th><th>Что</th><th class="n">Было и стало</th><th>Какие данные повлияли</th></tr></thead><tbody>
    ${p.rows.map((e) => `<tr><td class="n" data-label="День">${e.day}</td><td data-label="Что">${e.param ? PARAMS[e.param] : 'Подсказка'}${e.param !== 'reputation' && e.product ? `: ${esc(e.product.toLowerCase())}` : ''}${e.store ? `<small>${esc(e.store)}</small>` : ''}</td>
      <td class="n" data-label="Было и стало">${e.before !== null && e.after !== null ? change(coef(e.before), coef(e.after)) : 'без изменений'}</td><td data-label="Какие данные повлияли">${esc(e.reason)}</td></tr>`).join('')}</tbody></table></div>${pager(p, 'adaptation')}`;
}

export function menuView() {
  const item = (action: string, title: string, text: string, label: string, cls = '') =>
    `<div class="buy"><div><b>${title}</b><p>${text}</p></div><button class="${cls}" data-action="${action}">${label}</button></div>`;
  return `<div class="dialog-head"><h2 id="menu-title">Партия</h2><button class="ghost" data-action="close-menu">Закрыть</button></div>
    <p>Игра сохраняется сама после каждого действия.</p>
    ${item('new-game', 'Новая игра', 'Начать с ларька. Рынок запомнит спрос и закупочные цены из прошлой партии.', 'Начать')}
    ${item('demo', 'Демо-партия', 'Сеть из трёх точек с накопленной историей. Текущая партия уйдёт в архив.', 'Открыть')}
    ${item('reset-adaptation', 'Сбросить адаптацию', 'Параметры вернутся к начальным, партия продолжится.', 'Сбросить')}
    ${item('reset-all', 'Сбросить всё', 'Удалить все партии и память рынка. Вернуть их будет нельзя.', 'Удалить', 'danger')}`;
}
