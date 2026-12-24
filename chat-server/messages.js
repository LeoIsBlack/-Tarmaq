import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { fail, one, transaction, uuid, field } from './core.js';

async function room(db, req, id, writing = false) {
  const r = await one(
    db,
    `SELECT r.id,r.last_sequence,p.status,p.company_a_id,p.company_b_id
    FROM chat_rooms r JOIN partnerships p ON p.id=r.partnership_id
    WHERE r.id=$1 AND $2 IN (p.company_a_id,p.company_b_id)
    ${writing ? 'FOR UPDATE OF p,r' : ''}`,
    [uuid(id), req.company]
  );
  if (!r) fail(404, 'Чат не найден');
  if (writing && r.status !== 'active') fail(403, 'Переписка заблокирована');
  return r;
}

const roomsQuery = `SELECT r.id,r.last_sequence,r.partnership_id,p.status,c.name,c.city,c.id AS partner_id,
  coalesce(mine.last_read_sequence,0) AS seen,
  coalesce(mine.last_delivered_sequence,0) AS received,
  coalesce(partner.seen,0) AS partner_seen,coalesce(partner.received,0) AS partner_received,
  (SELECT count(*)::int FROM messages u WHERE u.room_id=r.id AND u.sender_company_id=c.id
    AND u.sequence>coalesce(mine.last_read_sequence,0)) AS unread,
  left(m.text,120) AS preview,m.type,m.sender_company_id,r.last_message_at
  FROM partnerships p JOIN chat_rooms r ON r.partnership_id=p.id
  JOIN companies c ON c.id=CASE WHEN p.company_a_id=$1 THEN p.company_b_id ELSE p.company_a_id END
  LEFT JOIN messages m ON m.room_id=r.id AND m.sequence=r.last_sequence
  LEFT JOIN chat_participants mine ON mine.room_id=r.id AND mine.company_id=$1 AND mine.staff_id=$2
  LEFT JOIN LATERAL (SELECT max(last_read_sequence) seen,max(last_delivered_sequence) received
    FROM chat_participants WHERE room_id=r.id AND company_id=c.id) partner ON true
  WHERE $1 IN(p.company_a_id,p.company_b_id) ORDER BY coalesce(r.last_message_at,r.created_at) DESC`;

export function messageRoutes(app, db, limit, publish, storage) {
  const rooms = async (req) => (await db.query(roomsQuery, [req.company, req.staff])).rows;
  app.get('/rooms', async (req, res) => res.json({ rooms: await rooms(req) }));
  app.get('/unread', async (req, res) => {
    const { rows: list } = await db.query(
      `SELECT r.id,r.last_sequence,coalesce(cp.last_delivered_sequence,0) AS received,
      (SELECT count(*)::int FROM messages m WHERE m.room_id=r.id AND m.sender_company_id<>$1
        AND m.sequence>coalesce(cp.last_read_sequence,0)) AS unread
      FROM chat_rooms r JOIN partnerships p ON r.partnership_id=p.id
      LEFT JOIN chat_participants cp ON cp.room_id=r.id AND cp.company_id=$1 AND cp.staff_id=$2
      WHERE $1 IN (p.company_a_id,p.company_b_id) AND r.last_sequence>coalesce(cp.last_read_sequence,0)`,
      [req.company, req.staff]
    );
    const total = list.reduce((sum, r) => sum + r.unread, 0);
    const deliveries = list
      .filter((r) => r.unread && r.received < r.last_sequence)
      .map((r) => ({ id: r.id, sequence: r.last_sequence }));
    const { count } = await one(
      db,
      `SELECT count(*)::int AS count FROM partnerships WHERE
      status='pending' AND requested_by<>$1 AND $1 IN (company_a_id,company_b_id)`,
      [req.company]
    );
    res.json({ total, requests: count, deliveries });
  });

  app.get('/rooms/:id/messages', async (req, res) => {
    const r = await room(db, req, req.params.id);
    const before = Number(req.query.before ?? 2147483647);
    if (!Number.isSafeInteger(before) || before < 1 || before > 2147483647) fail(400, 'Неверный номер сообщения');
    const { rows } = await db.query(
      'SELECT * FROM messages WHERE room_id=$1 AND sequence<$2 ORDER BY sequence DESC LIMIT 30',
      [r.id, before]
    );
    res.json({ messages: rows.reverse() });
  });

  app.post('/rooms/:id/messages', async (req, res) => {
    limit('send:' + req.company, 240);
    const { type, attachment_id } = req.body;
    const clientId = uuid(req.body.client_message_id);
    if (!['text', 'image'].includes(type)) fail(400, 'Неизвестный тип сообщения');
    const text = type === 'image' && !req.body.text ? '' : field(req.body.text, 4000);
    const name = field(decodeURIComponent(req.get('x-chat-name') || ''), 160);
    const result = await transaction(db, async (conn) => {
      const r = await room(conn, req, req.params.id, true);
      const args = [r.id, req.company, req.staff, clientId];
      const existing = await one(
        conn,
        `SELECT * FROM messages WHERE room_id=$1 AND sender_company_id=$2
        AND sender_staff_id=$3 AND client_message_id=$4`,
        args
      );
      if (existing) return { message: existing, r };
      let media = null;
      if (type === 'image') {
        media = await one(
          conn,
          `SELECT id,width,height FROM attachments WHERE room_id=$1 AND company_id=$2
          AND staff_id=$3 AND id=$4 FOR UPDATE`,
          [r.id, req.company, req.staff, uuid(attachment_id)]
        );
        if (!media) fail(404, 'Фотография не найдена');
      }
      const message = await one(
        conn,
        `INSERT INTO messages(room_id,sender_company_id,sender_staff_id,client_message_id,
        sender_name,type,text,attachment_id,payload,sequence) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [...args, name, type, text, media?.id, media || {}, r.last_sequence + 1]
      );
      await conn.query('UPDATE chat_rooms SET last_sequence=$2,last_message_at=$3 WHERE id=$1', [
        r.id,
        message.sequence,
        message.created_at
      ]);
      return { message, r };
    });
    publish([result.r.company_a_id, result.r.company_b_id], result.r.id);
    res.json({ message: result.message });
  });

  for (const action of ['read', 'delivered']) {
    app.post('/rooms/:id/' + action, async (req, res) => {
      const r = await room(db, req, req.params.id);
      const seq = req.body.sequence;
      if (!Number.isInteger(seq) || seq < 1 || seq > r.last_sequence) fail(400, 'Неверный номер сообщения');
      const updated = await one(
        db,
        `INSERT INTO chat_participants AS cp
        (room_id,company_id,staff_id,last_delivered_sequence,last_read_sequence,last_read_at)
        VALUES($1,$2,$3,$4,$5,CASE WHEN $5::int>0 THEN now() END)
        ON CONFLICT (room_id,company_id,staff_id) DO UPDATE SET
        last_delivered_sequence=greatest(cp.last_delivered_sequence,$4),
        last_read_sequence=greatest(cp.last_read_sequence,$5),
        last_read_at=CASE WHEN cp.last_read_sequence<$5 THEN now() ELSE cp.last_read_at END
        WHERE cp.last_read_sequence<$5 OR cp.last_delivered_sequence<$4 RETURNING room_id`,
        [r.id, req.company, req.staff, seq, action === 'read' ? seq : 0]
      );
      if (updated) publish([r.company_a_id, r.company_b_id], r.id);
      res.json({ ok: true });
    });
  }

  // Закрытый каталог можно разместить на отдельном томе. Вне /photos и каталога PWA.
  app.post('/attachments', async (req, res) => {
    limit('image:' + req.company, 24);
    const r = await room(db, req, req.body.room_id, true);
    const data = field(req.body.data, 3000000);
    if (!data.startsWith('data:image/jpeg;base64,')) fail(400, 'Нужно изображение JPEG');
    const photo = await sharp(Buffer.from(data.slice(23), 'base64'), { limitInputPixels: 16000000 })
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true })
      .catch(() => fail(400, 'Не удалось открыть фотографию'));
    const key = randomUUID() + '.jpg';
    await storage.put(key, photo.data);
    try {
      const item = await one(
        db,
        `INSERT INTO attachments(room_id,company_id,staff_id,storage_key,width,height)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
        [r.id, req.company, req.staff, key, photo.info.width, photo.info.height]
      );
      res.status(201).json(item);
    } catch (err) {
      await storage.remove(key).catch(() => {});
      throw err;
    }
  });
  app.get('/attachments/:id', async (req, res) => {
    const a = await one(
      db,
      `SELECT a.storage_key FROM attachments a JOIN messages m ON m.attachment_id=a.id
      JOIN chat_rooms r ON r.id=m.room_id JOIN partnerships p ON p.id=r.partnership_id
      WHERE a.id=$1 AND $2 IN(p.company_a_id,p.company_b_id)`,
      [uuid(req.params.id), req.company]
    );
    if (!a) fail(404, 'Фотография не найдена');
    res.type('jpeg').send(await storage.get(a.storage_key));
  });
}
