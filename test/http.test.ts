import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db/database.js';
import type { ActionResponse, GameState } from '../src/shared/api.js';

test('HTTP: cookie, проверка ввода и сохранение после перезапуска', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'larek-'));
  const start = async () => {
    const database = await openDatabase(path.join(dir, 'db'));
    const app = await createApp(database);
    await app.listen(0, '127.0.0.1');
    return { url: (await app.getUrl()), stop: async () => { await app.close(); await database.close(); } };
  };
  try {
    let server = await start();
    const first = await fetch(`${server.url}/api/state`);
    const setCookie = first.headers.get('set-cookie')!;
    assert.match(setCookie, /HttpOnly/i);
    const cookie = setCookie.split(';')[0]!;
    const state = await first.json() as GameState;
    const post = (url: string, body: unknown) => fetch(`${server.url}/api/${url}`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });

    for (const qty of [-5, 1.5, 0, '10']) {
      const bad = await post('supplies', { storeId: state.stores[0]!.id, lines: [{ productId: 1, qty }] });
      assert.equal(bad.status, 409);
      assert.match((await bad.json() as { message: string }).message, /Количество/);
    }
    const ok = await post('supplies', { storeId: state.stores[0]!.id, lines: [{ productId: 1, qty: 10 }] });
    assert.equal(ok.status, 201);
    const saved = (await ok.json() as ActionResponse).state;
    await server.stop();

    server = await start();
    const restored = await (await fetch(`${server.url}/api/state`, { headers: { cookie } })).json() as GameState;
    assert.deepEqual(restored, saved);
    assert.equal((await fetch(`${server.url}/api/operations?type=supply&page=1`, { headers: { cookie } })).status, 200);
    await server.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
