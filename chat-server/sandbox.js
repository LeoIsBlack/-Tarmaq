import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createHub } from './index.js';
import { database } from './core.js';
import { review } from './companies.js';

export async function sandbox() {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  if (!process.env.CHAT_TEST_DATABASE_URL) throw Error('Для демо и тестов задайте CHAT_TEST_DATABASE_URL');
  const admin = database(process.env.CHAT_TEST_DATABASE_URL);
  await admin.query('CREATE SCHEMA ' + schema);
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  url.searchParams.set('options', '-c search_path=' + schema);
  const db = database(url.href);
  const root = await mkdtemp(path.join(tmpdir(), 'tarmaq-chat-'));
  const codes = new Map();
  const hub = await createHub(db, {
    sms: (phone, code) => codes.set(phone, code),
    storage: path.join(root, 'media')
  });
  hub.listen(0, '127.0.0.1');
  await once(hub, 'listening');
  const children = [];
  async function close() {
    for (const child of children) if (child.exitCode === null) child.kill();
    hub.close();
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  }

  const password = 'T-' + randomUUID().slice(0, 8);
  async function company(i, name, person = name, city = 'Алматы') {
    async function launch() {
      const child = spawn(process.execPath, ['server/index.js'], {
        windowsHide: true,
        env: {
          ...process.env,
          PORT: '0',
          TARMAQ_HOST: '127.0.0.1',
          TARMAQ_DATA_DIR: path.join(root, String(i)),
          TARMAQ_CHAT_URL: 'http://127.0.0.1:' + hub.address().port
        },
        stdio: ['ignore', 'pipe', 'inherit']
      });
      children.push(child);
      const port = await new Promise((resolve, reject) => {
        child.stdout.on('data', (buf) => {
          const match = buf.toString().match(/localhost:(\d+)/);
          if (match) resolve(match[1]);
        });
        child.on('exit', () => reject(Error('Сервер остановился')));
      });
      return { child, base: 'http://127.0.0.1:' + port + '/api' };
    }
    let { child, base } = await launch();
    async function restart() {
      const closed = once(child, 'exit');
      child.kill();
      await closed;
      ({ child, base } = await launch());
    }
    const call =
      (token = '') =>
      async (route, data, status = 200) => {
        const res = await fetch(base + route, {
          method: data ? 'POST' : 'GET',
          headers: { 'Content-Type': 'application/json', 'X-Tarmaq-Token': token },
          body: data ? JSON.stringify(data) : undefined
        });
        if (res.headers.get('content-type')?.startsWith('image/')) {
          assert.equal(res.status, status);
          return Buffer.from(await res.arrayBuffer());
        }
        const response = await res.json();
        assert.equal(res.status, status, route + ' ' + JSON.stringify(response));
        return response;
      };
    const phone = '7707000000' + i;
    await call()('/chat/company', null, 403);
    const { token } = await call()('/staff', { name: person, phone, access: 'owner', password }, 201);
    const api = call(token);
    const bin_iin = '12345678900' + i;
    await api('/chat/company/register', { name, city, phone, bin_iin });
    await api('/chat/company/verify', { code: '000000' }, 400);
    const { company: c } = await api('/chat/company/verify', { code: codes.get(phone) });
    await api('/chat/rooms', null, 403);
    await review(db, c.id, true);
    assert.equal((await api('/chat/company')).company.verification_status, 'verified');
    const settings = await fetch(base + '/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Tarmaq-Token': token },
      body: JSON.stringify({ company_name: name, bin: bin_iin, city, phone })
    });
    assert.ok(settings.ok);
    return { api, call, token, base, id: c.id, bin_iin, phone, restart };
  }
  return { close, company, password };
}
