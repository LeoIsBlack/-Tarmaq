import { fail, one, transaction, uuid } from './core.js';

export function partnershipRoutes(app, db, limit, publish) {
  app.get('/partnerships', async (req, res) => {
    const result = await db.query(
      `SELECT p.id,p.status,p.requested_by,p.blocked_by,p.created_at,
      c.id AS partner_id,c.name,c.city,r.id AS room_id
      FROM partnerships p JOIN companies c ON c.id=CASE WHEN p.company_a_id=$1 THEN p.company_b_id ELSE p.company_a_id END
      LEFT JOIN chat_rooms r ON r.partnership_id=p.id
      WHERE $1 IN (p.company_a_id,p.company_b_id)
      ORDER BY (p.status='pending') DESC,p.created_at DESC`,
      [req.company]
    );
    res.json({ partnerships: result.rows });
  });

  app.post('/partnerships', async (req, res) => {
    const me = req.company;
    const other = uuid(req.body.company_id);
    if (me === other) fail(400, 'Нельзя добавить свою компанию');
    limit('invite:' + me, 20);
    const pair = await transaction(db, async (conn) => {
      const p = await one(
        conn,
        `INSERT INTO partnerships(company_a_id,company_b_id,requested_by)
        SELECT least($1::uuid,id),greatest($1::uuid,id),$1 FROM companies WHERE id=$2 AND verification_status='verified'
        ON CONFLICT DO NOTHING RETURNING id`,
        [me, other]
      );
      if (!p) fail(409, 'Заявка уже есть или компания недоступна');
      await audit(conn, req, p.id, 'request');
      return p;
    });
    publish([me, other]);
    res.status(201).json(pair);
  });

  app.post('/partnerships/:id/:action', async (req, res) => {
    const id = uuid(req.params.id);
    const me = req.company;
    const action = req.params.action;
    const pair = await transaction(db, async (conn) => {
      const p = await one(
        conn,
        `SELECT * FROM partnerships WHERE id=$1 AND $2 IN (company_a_id,company_b_id) FOR UPDATE`,
        [id, me]
      );
      if (!p) fail(404, 'Партнёр не найден');
      const incoming = p.status === 'pending' && p.requested_by !== me;
      const outgoing = p.status === 'pending' && p.requested_by === me;
      const unblock = p.status === 'blocked' && p.blocked_by === me && action === 'unblock';
      if ((action === 'accept' && incoming) || (unblock && p.accepted_at)) {
        await conn.query(
          `UPDATE partnerships SET status='active',blocked_by=NULL,accepted_at=coalesce(accepted_at,now()) WHERE id=$1`,
          [id]
        );
        await conn.query('INSERT INTO chat_rooms(partnership_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
      } else if ((action === 'reject' && incoming) || (action === 'cancel' && outgoing) || unblock) {
        await conn.query('DELETE FROM partnerships WHERE id=$1', [id]);
      } else if (action === 'block' && (incoming || p.status === 'active')) {
        await conn.query(`UPDATE partnerships SET status='blocked',blocked_by=$2 WHERE id=$1`, [id, me]);
      } else fail(409, 'Действие недоступно. Обновите список партнёров');
      await audit(conn, req, id, action);
      return p;
    });
    publish([pair.company_a_id, pair.company_b_id]);
    res.json({ ok: true });
  });
}

function audit(conn, req, id, action) {
  return conn.query('INSERT INTO chat_audit(company_id,actor_id,partnership_id,action) VALUES($1,$2,$3,$4)', [
    req.company,
    req.staff,
    id,
    action
  ]);
}
