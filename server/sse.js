const clients = new Set();
// Кто за каким подключением: по нему видно, у кого Tarmaq открыт прямо сейчас
const owners = new Map();

/**
 * Register SSE client connection and keepalive heartbeat.
 */
export function sseHandler(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);

  clients.add(res);
  if (req.staff) {
    owners.set(res, { staffId: req.staff.id, session: req.staff.token_hash, chat: req.perms.includes('chat') });
    broadcast('staff_online');
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (owners.delete(res)) broadcast('staff_online');
  });
}

/** id сотрудников, у которых программа сейчас открыта и на связи */
export function onlineStaffIds() {
  return new Set([...owners.values()].map((o) => o.staffId));
}

// В событии только сигнал обновления. Тексты и фото доступны через авторизованный API.
export function chatChanged(activeSession, room = null) {
  for (const [res, owner] of owners) {
    if (!owner.chat || !activeSession(owner.session)) continue;
    res.write('event: chat_changed\ndata: ' + JSON.stringify({ room }) + '\n\n');
  }
}

/** Сотрудника отключили или сменили ему доступ: открытые у него экраны сразу уходят на вход. keepSession — это устройство оставить */
export function signOutStaff(staffId, keepSession = '') {
  for (const [res, o] of [...owners]) {
    if (o.staffId !== staffId || o.session === keepSession) continue;
    try {
      res.write('event: signed_out\ndata: {}\n\n');
      res.end();
    } catch {
      /* устройство уже ушло со связи */
    }
  }
}

/**
 * Broadcast an event to all connected SSE clients.
 */
export function broadcast(eventType, payload = {}) {
  const frame = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

