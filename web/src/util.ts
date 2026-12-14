export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const num = (value: number) => (value || 0).toLocaleString('ru-RU').replace('-', '−');
export const signed = (value: number) => (value > 0 ? '+' : '') + num(value);
export const coef = (value: number) => (value / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2 });
export const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : '');

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('Сервер не отвечает. Проверьте, что игра запущена, и повторите.');
  }
  const data = await response.json().catch(() => null) as (T & { message?: string }) | null;
  if (!response.ok || data === null) throw new Error(data?.message ?? `Ошибка сервера (${response.status}).`);
  return data;
}
