import type { GameState, Outcome, StoreView } from '../../src/shared/api.js';
import { esc } from './util.js';

const GLYPHS: Record<string, string> = {
  bread: '<path fill="#c9803a" d="M3 13c0-5 4-8 9-8s9 3 9 8v6H3z"/><path stroke="#f3c98b" stroke-width="1.6" d="m8 8 2 4m2-5 2 4m2-3 1.500 3"/>',
  water: '<path fill="#58b4e5" d="M9 2h6v4l2 3v13H7V9l2-3z"/><path fill="#fff" d="M7 12h10v5H7z"/><path fill="#1e6f9f" d="M9 2h6v2.500H9z"/>',
  chips: '<path fill="#e5482f" d="m5 3 2 1 2-1 3 1 3-1 2 1 2-1-1 9 1 9H5l1-9z"/><circle cx="12" cy="12" r="4.500" fill="#ffd447"/>',
  chocolate: '<path fill="#5f3524" d="M5 3h14v9H5z"/><path fill="#a13b6b" d="M5 10h14v11H5z"/><path stroke="#87543d" d="M9.700 3v7m4.600-7v7M5 6.500h14"/>',
  milk: '<path fill="#fff" stroke="#9bb5bd" d="m7 8 3-5h4l3 5v13H7z"/><path fill="#3a7fc1" d="M7 12h10v5H7z"/>',
  juice: '<path fill="#f08a24" d="M6 7h12v14H6z"/><circle cx="12" cy="14" r="3.600" fill="#ffd447"/><path stroke="#14292b" stroke-width="1.300" fill="none" d="m13 7 1-5h3"/>',
  cookies: '<circle cx="12" cy="13" r="8.500" fill="#d59a4e"/><g fill="#5f3524"><circle cx="9" cy="10" r="1.400"/><circle cx="14.500" cy="11" r="1.400"/><circle cx="10" cy="15.500" r="1.400"/><circle cx="15" cy="16" r="1.200"/></g>',
  coffee: '<path fill="#6b4130" d="M6 5h12v16H6z"/><path fill="#c9a27c" d="M6 9h12v7H6z"/><ellipse cx="12" cy="12.500" rx="2" ry="3" fill="#3d2219"/>',
};
export const glyph = (code: string, size = 28) =>
  `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${GLYPHS[code] ?? ''}</svg>`;

function shelf(store: StoreView, x: number, y: number, columns: number) {
  return store.products.map((p, i) => {
    const left = x + (i % columns) * 36, top = y + Math.floor(i / columns) * 42;
    const level = Math.min(1, p.stock / 40);
    return `<g transform="translate(${left} ${top})" opacity="${p.stock > 0 ? 1 : 0.22}">
      <g transform="scale(1.1)">${GLYPHS[p.code]}</g>
      <path d="M0 31h27" stroke="#0c3433" stroke-width="4"/>
      ${p.stock > 0 ? `<path d="M0 31h${Math.max(3, 27 * level)}" stroke="${level < 0.2 ? '#ff7a5c' : '#ffd447'}" stroke-width="4"/>` : ''}
    </g>`;
  }).join('');
}

function awning(x: number, y: number, width: number, colors: [string, string]) {
  const step = width / 10;
  return Array.from({ length: 10 }, (_, i) =>
    `<path fill="${colors[i % 2]}" d="M${x + i * step} ${y}h${step}v17a${step / 2} 7 0 0 1-${step} 0z"/>`).join('');
}

function building(store: StoreView) {
  if (store.kind === 'kiosk') {
    return `<svg viewBox="0 0 250 190" aria-hidden="true">
      <path fill="#0f5f59" d="M34 40h182v144H34z"/><path fill="#17877d" d="M40 46h170v132H40z"/>
      <path fill="#12403f" d="M26 22h198v24H26z"/><text x="125" y="40" text-anchor="middle" class="sign">ПРОДУКТЫ</text>
      ${awning(32, 46, 186, ['#e5482f', '#fff'])}
      <path fill="#e9f6f4" d="M50 76h150v50H50z"/>${shelf(store, 56, 84, 4)}
      <path fill="#0c3433" d="M44 128h162v7H44z"/><path fill="#0f6f67" d="M52 144h60v28H52zM138 144h60v28h-60z"/>
    </svg>`;
  }
  const accent = (['#17877d', '#2c5f9e', '#8b4a7c'] as const)[store.no - 1] ?? '#17877d';
  return `<svg viewBox="0 0 320 210" aria-hidden="true">
    <path fill="#dfe5e2" d="M8 24h304v182H8z"/><path fill="${accent}" d="M0 14h320v34H0z"/>
    <text x="160" y="38" text-anchor="middle" class="sign">${esc(store.name.replace('Магазин ', '').toUpperCase())}</text>
    ${awning(14, 48, 210, ['#e5482f', '#fff'])}
    <path fill="#f3faf9" stroke="#12403f" stroke-width="4" d="M20 82h196v102H20z"/>${shelf(store, 46, 92, 4)}
    <path fill="#12403f" d="M236 76h62v130h-62z"/><path fill="#a9d8e0" d="M242 82h23v118h-23zM269 82h23v118h-23z"/>
    <path stroke="#ffd447" stroke-width="3" d="M262 138v18m10-18v18"/>
  </svg>`;
}

export function renderScene(state: GameState, selected: string) {
  const time = state.phase === 'morning' ? 'morning' : 'noon';
  return `<section class="street ${time} count-${state.stores.length}" id="street" aria-label="Улица">
    <div class="sun" aria-hidden="true"></div><div class="skyline" aria-hidden="true"></div>
    <div class="buildings">${state.stores.map((s) => `
      <button class="building ${s.kind}" data-action="store" data-id="${s.id}" aria-pressed="${s.id === selected}">
        ${building(s)}<span class="plate">${esc(s.name)} · репутация ${(s.reputation / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2 })}</span>
      </button>`).join('')}</div>
    <div class="walkers" id="walkers" aria-hidden="true"></div>
  </section>`;
}

const COATS = ['#e5482f', '#2c5f9e', '#8b4a7c', '#d08a1d', '#3d7a3f', '#46585c'];
const SKIN = ['#f0c6a0', '#d9a074', '#a86f4a'];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;

function person() {
  const coat = pick(COATS);
  return `<svg viewBox="0 0 30 62" width="34"><path stroke="#22383a" stroke-width="5" d="M11 42v17m8-17v17"/>
    <path fill="${coat}" d="M5 22q10-8 20 0l1 24H4z"/><circle cx="15" cy="11" r="8" fill="${pick(SKIN)}"/>
    <path fill="${pick(['#3b2a21', '#14292b', '#8a5a2b'])}" d="M7 11q0-9 8-9t8 9q-8-5-16 0z"/></svg>`;
}

/** Покупатель подходит к точке, над ним появляется покупка или причина ухода. */
export function showCustomer(outcome: Outcome) {
  const layer = document.getElementById('walkers');
  const customer = outcome.customer;
  const target = customer && document.querySelector<HTMLElement>(`.building[data-id="${customer.storeId}"]`);
  if (!layer || !customer || !target) return;
  layer.querySelectorAll('.walker').forEach((node) => node.remove());
  const walker = document.createElement('div');
  walker.className = 'walker';
  const text = customer.total > 0 ? `+${customer.total.toLocaleString('ru-RU')}` : `нет: ${customer.missing.join(', ').toLowerCase()}`;
  walker.innerHTML = `<span class="bubble ${customer.total > 0 ? 'good' : 'bad'}">${esc(text)}</span>${person()}`;
  layer.append(walker);
  const stop = target.offsetLeft + target.offsetWidth / 2 - 17;
  if (calm()) { walker.style.left = `${stop}px`; setTimeout(() => walker.remove(), 2500); return; }
  const end = layer.offsetWidth + 40;
  walker.animate([
    { left: '-40px', offset: 0 }, { left: `${stop}px`, offset: 0.3 }, { left: `${stop}px`, offset: 0.7 }, { left: `${end}px`, offset: 1 },
  ], { duration: 2600, easing: 'linear', fill: 'forwards' }).onfinish = () => walker.remove();
  walker.querySelector('.bubble')!.animate([
    { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.32 }, { opacity: 1, offset: 0.85 }, { opacity: 0, offset: 1 },
  ], { duration: 2600, fill: 'forwards' });
}

export function showTruck(storeId: string) {
  const layer = document.getElementById('walkers');
  const target = document.querySelector<HTMLElement>(`.building[data-id="${storeId}"]`);
  if (!layer || !target || calm()) return;
  const truck = document.createElement('div');
  truck.className = 'walker truck';
  truck.innerHTML = `<svg viewBox="0 0 110 56" width="110"><path fill="#fff" stroke="#12403f" stroke-width="3" d="M3 5h68v38H3z"/>
    <path fill="#e5482f" d="M71 17h22l13 14v12H71z"/><path fill="#bfe4ea" d="M77 21h14l8 10H77z"/>
    <path fill="#ffd447" d="M3 20h68v8H3z"/><g fill="#14292b"><circle cx="22" cy="45" r="9"/><circle cx="87" cy="45" r="9"/></g></svg>`;
  layer.append(truck);
  const stop = target.offsetLeft + target.offsetWidth / 2 - 55;
  truck.animate([
    { left: '-120px' }, { left: `${stop}px`, offset: 0.4 }, { left: `${stop}px`, offset: 0.6 }, { left: `${layer.offsetWidth + 20}px` },
  ], { duration: 2200, easing: 'ease-in-out', fill: 'forwards' }).onfinish = () => truck.remove();
}

/** Быстрая смена дня: толпа и темнота. */
export function showDay() {
  const street = document.getElementById('street');
  const layer = document.getElementById('walkers');
  if (!street || !layer || calm()) return;
  street.animate([{ filter: 'none' }, { filter: 'brightness(.45) saturate(.8)' }, { filter: 'none' }], { duration: 1300 });
  for (let i = 0; i < 7; i++) {
    const walker = document.createElement('div');
    walker.className = 'walker';
    walker.innerHTML = person();
    layer.append(walker);
    walker.animate([{ left: '-40px' }, { left: `${layer.offsetWidth + 40}px` }],
      { duration: 900 + Math.random() * 900, delay: Math.random() * 350, fill: 'both', direction: i % 2 ? 'reverse' : 'normal' })
      .onfinish = () => walker.remove();
  }
}
