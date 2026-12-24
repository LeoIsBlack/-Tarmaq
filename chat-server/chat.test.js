import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { sandbox } from './sandbox.js';

test('две компании, сотрудники, изоляция переписки, фото и блокировка', { timeout: 60000 }, async (t) => {
  const { company, close, password } = await sandbox();
  t.after(close);
  const a = await company(1, 'Алматы Опт');
  const b = await company(2, 'Астана Трейд');
  const c = await company(3, 'Север');
  for (const query of [b.bin_iin, b.phone]) {
    assert.equal((await a.api('/chat/companies/search', { query })).company.id, b.id);
  }
  await a.api('/chat/partnerships', { company_id: a.id }, 400);
  const cancelled = await a.api('/chat/partnerships', { company_id: c.id }, 201);
  assert.equal((await c.api('/chat/unread')).requests, 1);
  await a.api('/chat/partnerships/' + cancelled.id + '/cancel', {});
  const rejected = await a.api('/chat/partnerships', { company_id: c.id }, 201);
  await c.api('/chat/partnerships/' + rejected.id + '/reject', {});
  assert.equal((await c.api('/chat/rooms')).rooms.length, 0);
  const pair = await a.api('/chat/partnerships', { company_id: b.id }, 201);
  await b.api('/chat/partnerships', { company_id: a.id }, 409);
  const change = '/chat/partnerships/' + pair.id;
  await a.api(change + '/accept', {}, 409);
  await c.api(change + '/accept', {}, 404);
  await b.api(change + '/accept', {});
  const [room] = (await a.api('/chat/rooms')).rooms;
  const route = '/chat/rooms/' + room.id;
  const history = route + '/messages';
  const msg = { type: 'text', text: 'Добрый день!', client_message_id: randomUUID() };
  await c.api(history, null, 404);
  await c.api(history, msg, 404);
  const sse = await fetch(b.base + '/events', { headers: { 'X-Tarmaq-Token': b.token } });
  const reader = sse.body.getReader();
  const events = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return false;
      if (Buffer.from(value).toString().includes(room.id)) return true;
    }
  })();
  await Promise.all([a.api(history, msg), a.api(history, msg)]);
  assert.ok(await Promise.race([events, delay(3000, false, { ref: false })]), 'WebSocket → SSE');
  await reader.cancel();
  assert.equal((await b.api('/chat/unread')).total, 1);
  await b.api(route + '/read', { sequence: 1 });
  assert.equal((await b.api('/chat/unread')).total, 0);
  assert.equal((await a.api('/chat/rooms')).rooms[0].partner_seen, 1);
  for (const access of ['office', 'warehouse']) {
    const phone = access === 'office' ? '77070000004' : '77070000005';
    const { staff } = await b.api('/staff', { name: 'Сотрудник', phone, access, password }, 201);
    const user = b.call((await b.call()('/auth/login', { phone, password })).token);
    if (access === 'office') {
      assert.equal((await user('/chat/unread')).total, 1);
      await user('/chat/partnerships', null, 403);
      await user('/chat/company/register', {}, 403);
      const revoke = await fetch(b.base + '/staff/' + staff.id, {
        method: 'DELETE',
        headers: { 'X-Tarmaq-Token': b.token }
      });
      assert.ok(revoke.ok);
      await user(history, null, 401);
    } else await user(history, null, 403);
  }
  const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } })
    .jpeg()
    .toBuffer();
  const photo = await a.api(
    '/chat/attachments',
    { room_id: room.id, data: 'data:image/jpeg;base64,' + jpeg.toString('base64') },
    201
  );
  await b.api('/chat/attachments/' + photo.id, null, 404);
  await b.api(history, { type: 'image', attachment_id: photo.id, client_message_id: randomUUID() }, 404);
  await a.api(history, { type: 'image', attachment_id: photo.id, client_message_id: randomUUID() });
  assert.ok((await b.api('/chat/attachments/' + photo.id)).length);
  await c.api('/chat/attachments/' + photo.id, null, 404);
  await b.api(change + '/block', {});
  await a.api(history, msg, 403);
  await a.api(change + '/unblock', {}, 409);
  await b.api(change + '/unblock', {});
  assert.equal((await b.api(history)).messages.length, 2);
  await Promise.all(Array.from({ length: 32 }, () => a.api(history, { ...msg, client_message_id: randomUUID() })));
  const last = (await b.api(history)).messages;
  assert.equal(last.length, 30);
  assert.equal((await b.api(history + '?before=' + last[0].sequence)).messages.length, 4);
  await b.restart();
  const restored = await b.api('/chat/company');
  assert.equal(restored.company.id, b.id);
  assert.equal((await b.api(history)).messages.at(-1).sequence, 34);
  assert.equal((await b.api('/chat/unread')).total, 33);
  await b.api(route + '/read', { sequence: 34 });
  await b.api(route + '/read', { sequence: 3 });
  assert.equal((await b.api('/chat/unread')).total, 0);
  assert.equal((await b.api('/chat/attachments/' + photo.id)).length > 0, true);
});
