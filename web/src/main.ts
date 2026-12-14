import type {
  ActionResponse, AdaptationEventView, AutomationRunView, GameState, OperationPage, Outcome, PeriodReport, ReconcileCheck,
} from '../../src/shared/api.js';
import { showCustomer, showDay, showTruck } from './scene.js';
import { api, esc } from './util.js';
import * as view from './views.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const emptyFilters = (): view.Filters => ({ q: '', storeId: '', type: '', source: '', productId: '', from: '', to: '' });

let state: GameState;
let tab: view.Tab = 'store';
let storeId = '';
let outcome: Outcome | null = null;
let busy = false;
let request = 0;
let filters = emptyFilters();
let productFilters: view.ProductFilters = { q: '', storeId: '', status: '' };
const pages: Record<string, number> = { operations: 1, automation: 1, adaptation: 1 };
let period: { from: number; to: number } | null = null;
const drafts: view.Drafts = { order: new Map(), price: new Map() };

const currentStore = () => state.stores.find((s) => s.id === storeId) ?? state.stores[0]!;

function toast(text: string) {
  const node = $('toast');
  node.innerHTML = `<span>${esc(text)}</span><button data-action="close-toast">Понятно</button>`;
  node.classList.add('shown');
}
const closeToast = () => $('toast').classList.remove('shown');

function accept(next: GameState) {
  state = next;
  storeId = currentStore().id;
  if (state.day === 1) {
    for (const store of state.stores) for (const p of store.products) {
      const key = view.draftKey(store.id, p.id);
      if (p.starterQty !== null && !drafts.order.has(key)) drafts.order.set(key, String(p.starterQty));
    }
  }
}

function render() {
  const focused = document.activeElement?.id;
  $('top').innerHTML = view.topBar(state);
  $('tabs').innerHTML = view.tabBar(tab);
  const main = $('view');
  const store = currentStore();
  const range = period ?? { from: 1, to: state.day };
  switch (tab) {
    case 'store': main.innerHTML = view.storeView(state, store, drafts, outcome); break;
    case 'products': main.innerHTML = view.productsView(state, productFilters); break;
    case 'operations': main.innerHTML = view.operationsView(state, filters); break;
    case 'report': main.innerHTML = view.reportView(state, range.from, range.to); break;
    case 'automation': main.innerHTML = view.automationView(state, store, outcome); break;
    case 'adaptation': main.innerHTML = view.adaptationView(state); break;
  }
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  void loadRows();
}

/** Загружает таблицу текущего раздела. Ответ на устаревший запрос отбрасывается. */
async function loadRows() {
  const mine = ++request;
  const draw = (html: string) => { if (mine === request) { const rows = document.getElementById('rows'); if (rows) rows.innerHTML = html; } };
  try {
    if (tab === 'operations') {
      const query = new URLSearchParams({ page: String(pages.operations) });
      for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key, value.trim());
      draw(view.operationRows(await api<OperationPage>(`operations?${query}`)));
    } else if (tab === 'report') {
      const { from, to } = period ?? { from: 1, to: state.day };
      const [report, checks] = await Promise.all([
        api<PeriodReport>(`report?from=${from}&to=${to}`), api<ReconcileCheck[]>(`reconcile?from=${from}&to=${to}`),
      ]);
      draw(view.reportRows(report, checks, state));
    } else if (tab === 'automation') {
      draw(view.runRows(await api<view.Page<AutomationRunView>>(`automation-runs?page=${pages.automation}`)));
    } else if (tab === 'adaptation') {
      draw(view.eventRows(await api<view.Page<AdaptationEventView>>(`adaptation-events?page=${pages.adaptation}`)));
    }
  } catch (error) {
    draw(`<p class="none down">${esc((error as Error).message)}</p>`);
  }
}

async function act(path: string, method: string, body: unknown, after?: (response: ActionResponse) => void) {
  if (busy) return false;
  busy = true;
  document.body.classList.add('busy');
  closeToast();
  try {
    const response = await api<ActionResponse>(path, method, body);
    outcome = response.outcome;
    after?.(response);
    accept(response.state);
    render();
    return true;
  } catch (error) {
    toast((error as Error).message);
    // Страница могла отстать от сервера, например в другой вкладке.
    await api<GameState>('state').then((fresh) => { accept(fresh); render(); }, () => undefined);
    return false;
  } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}

function changedPrices() {
  const store = currentStore();
  return store.products.flatMap((p) => {
    const draft = drafts.price.get(view.draftKey(store.id, p.id));
    return draft !== undefined && Number(draft) !== p.price ? [{ productId: p.id, price: Number(draft) }] : [];
  });
}
async function savePrices() {
  const prices = changedPrices();
  if (prices.length === 0) return true;
  return act('prices', 'PUT', { storeId: currentStore().id, prices }, () => drafts.price.clear());
}

/** Несохранённые цены применяются до открытия дня: иначе игрок торговал бы по старым. */
async function runDays(count: number) {
  if (state.phase === 'morning' && !await savePrices()) return;
  if (await act('days/run', 'POST', { day: state.day, count })) showDay();
}

function startOver() {
  drafts.order.clear(); drafts.price.clear();
  filters = emptyFilters(); productFilters = { q: '', storeId: '', status: '' };
  period = null; tab = 'store'; storeId = '';
  for (const key of Object.keys(pages)) pages[key] = 1;
}

const actions: Record<string, (data: DOMStringMap) => unknown> = {
  tab: ({ id }) => { tab = id as view.Tab; render(); scrollTo({ top: 0 }); },
  store: ({ id }) => { storeId = id!; drafts.price.clear(); render(); },
  add: ({ id, qty }) => {
    drafts.order.set(id!, String(Math.min(1000, (Number(drafts.order.get(id!)) || 0) + Number(qty))));
    $<HTMLInputElement>(`order-${id}`).value = drafts.order.get(id!)!;
    updateSummary();
  },
  prices: async () => { if (changedPrices().length === 0) toast('Сначала измените цену на ценнике.'); else await savePrices(); },
  customer: async () => {
    if (state.phase === 'morning' && !await savePrices()) return;
    if (await act('customers/next', 'POST', { day: state.day }) && outcome) showCustomer(outcome);
  },
  finish: () => runDays(1),
  expand: () => act('expand', 'POST', {}),
  upgrade: ({ id }) => act('upgrades', 'POST', { code: id }),
  page: ({ id, page }) => { pages[id!] = Number(page); void loadRows(); document.getElementById('rows')?.scrollIntoView({ block: 'start' }); },
  period: ({ from, to }) => { period = { from: Number(from), to: Number(to) }; render(); },
  'clear-filters': () => { filters = emptyFilters(); pages.operations = 1; render(); },
  menu: () => { $('menu').innerHTML = view.menuView(); $<HTMLDialogElement>('menu').showModal(); },
  'close-menu': () => $<HTMLDialogElement>('menu').close(),
  'close-toast': closeToast,
  'new-game': () => confirmAct('Начать новую игру с ларька? Текущая партия уйдёт в архив.', 'games/new', startOver),
  demo: () => confirmAct('Открыть демо-партию? Текущая партия уйдёт в архив.', 'games/demo', startOver),
  'reset-all': () => confirmAct('Удалить все партии и память рынка? Вернуть их будет нельзя.', 'games/reset-all', startOver),
  'reset-adaptation': () => confirmAct('Вернуть параметры адаптации к начальным?', 'adaptation/reset', () => { pages.adaptation = 1; }),
};
async function confirmAct(question: string, path: string, after: () => void) {
  if (!confirm(question)) return;
  $<HTMLDialogElement>('menu').close();
  if (await act(path, 'POST', {}, after) && tab !== 'store' && outcome) toast([outcome.title, ...outcome.notes].join('. ').replaceAll('..', '.'));
}

const forms: Record<string, (form: HTMLFormElement, data: FormData) => unknown> = {
  order: async () => {
    const store = currentStore();
    const lines = store.products.map((p) => ({ productId: p.id, qty: Number(drafts.order.get(view.draftKey(store.id, p.id))) || 0 }))
      .filter((l) => l.qty !== 0);
    if (lines.length === 0) return toast('Укажите количество хотя бы одного товара.');
    const ok = await act('supplies', 'POST', { storeId: store.id, lines }, () => {
      for (const l of lines) drafts.order.set(view.draftKey(store.id, l.productId), '');
    });
    if (ok) showTruck(store.id);
  },
  run: (_form, data) => runDays(Number(data.get('count'))),
  withdraw: (_form, data) => act('withdrawals', 'POST', { amount: Number(data.get('amount')) }),
  period: (_form, data) => { period = { from: Number(data.get('from')), to: Number(data.get('to')) }; void loadRows(); },
  copy: (_form, data) => act('stores/copy-settings', 'POST', { fromId: currentStore().id, toId: data.get('toId') }),
  rules: (form) => {
    const store = currentStore();
    const rules = [...form.querySelectorAll<HTMLElement>('[data-rule]')].map((row) => {
      const input = (name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!;
      return {
        productId: Number(row.dataset.rule), enabled: input('enabled').checked,
        minQty: Number(input('minQty').value), targetQty: Number(input('targetQty').value),
      };
    }).filter((r) => {
      const old = store.products.find((p) => p.id === r.productId)!.rule;
      return old ? old.enabled !== r.enabled || old.minQty !== r.minQty || old.targetQty !== r.targetQty : r.enabled;
    });
    return rules.length === 0 ? toast('Измените порог или норму либо включите правило.') : act('rules', 'PUT', { storeId: store.id, rules });
  },
};

const updateSummary = () => { $('order-summary').innerHTML = view.orderSummary(state, currentStore(), drafts); };

document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('[data-action]');
  if (button) void actions[button.dataset.action!]?.(button.dataset);
});
document.addEventListener('submit', (event) => {
  const form = event.target as HTMLFormElement;
  if (!form.dataset.form) return;
  event.preventDefault();
  void forms[form.dataset.form]?.(form, new FormData(form));
});
let typing = 0;
document.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement;
  if (input.dataset.order) { drafts.order.set(input.dataset.order, input.value); updateSummary(); }
  if (input.dataset.price) drafts.price.set(input.dataset.price, input.value);
  const group = input.closest<HTMLElement>('[data-filters]')?.dataset.filters;
  if (group === 'products') {
    productFilters = { ...productFilters, [input.name]: input.value };
    $('product-rows').innerHTML = view.productRows(state, productFilters);
  } else if (group === 'operations') {
    filters = { ...filters, [input.name]: input.value };
    pages.operations = 1;
    clearTimeout(typing);
    typing = window.setTimeout(() => void loadRows(), 250);
  }
});

api<GameState>('state').then((first) => { accept(first); render(); }, (error: Error) => {
  $('view').innerHTML = `<p class="none down">${esc(error.message)}</p>`;
});
