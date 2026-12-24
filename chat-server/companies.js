import { randomInt } from 'node:crypto';
import {
  companyFor,
  digest,
  fail,
  field,
  installation,
  one,
  ownFields,
  phone,
  publicFields,
  transaction,
  uuid
} from './core.js';

export async function sendSMS(to, code) {
  if (process.env.CHAT_DEV_SMS === '1' && process.env.NODE_ENV !== 'production') {
    console.log('Тестовый код для …' + to.slice(-4), code);
    return;
  }
  const url = process.env.CHAT_SMS_URL;
  const key = process.env.CHAT_SMS_TOKEN;
  if (!url?.startsWith('https://') || !key) fail(503, 'Оператор Tarmaq Chat ещё не подключил SMS');
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ to, text: 'Код Tarmaq Chat: ' + code + '. Никому не сообщайте его.' })
  }).catch(() => null);
  if (!response?.ok) fail(503, 'Не удалось отправить SMS. Попробуйте позже');
}

export function companyRoutes(app, db, limit, send) {
  app.use((req, res, next) => {
    req.installation = installation(req);
    next();
  });
  app.get('/company', async (req, res) => {
    res.json({ company: (await companyFor(db, req.installation)) || null });
  });
  app.post('/company/register', async (req, res) => {
    const { name, city, bin_iin } = req.body;
    const to = phone(req.body.phone);
    if (!/^\d{12}$/.test(String(bin_iin))) fail(400, 'БИН или ИИН должен содержать 12 цифр');
    limit('sms-ip:' + req.ip, 20, 3600000);
    limit('sms-phone:' + to, 3, 600000);
    limit('sms:' + req.installation, 5, 600000);
    const code = String(randomInt(100000, 1000000));
    const company = await one(
      db,
      `INSERT INTO companies(installation_hash,name,city,phone,bin_iin,code_hash,code_expires)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '5 minutes')
      ON CONFLICT(installation_hash) DO UPDATE SET
      name=excluded.name,city=excluded.city,phone=excluded.phone,bin_iin=excluded.bin_iin,
      code_hash=excluded.code_hash,code_expires=excluded.code_expires,attempts=0,verification_status='sms'
      WHERE companies.verification_status IN ('sms','rejected') RETURNING ${ownFields}`,
      [req.installation, field(name, 120), field(city, 80), to, bin_iin, digest(req.installation + code)]
    );
    if (!company) fail(409, 'Профиль уже отправлен на проверку');
    try {
      await send(to, code);
    } catch (err) {
      await db.query("DELETE FROM companies WHERE id=$1 AND verification_status='sms' AND code_hash=$2", [
        company.id,
        digest(req.installation + code)
      ]);
      throw err;
    }
    res.json({ company });
  });
  app.post('/company/verify', async (req, res) => {
    limit('verify:' + req.installation, 8);
    const company = await one(
      db,
      `UPDATE companies SET attempts=attempts+1,
      verification_status=CASE WHEN code_hash=$2 THEN 'review' ELSE 'sms' END,
      code_hash=CASE WHEN code_hash=$2 THEN NULL ELSE code_hash END
      WHERE installation_hash=$1 AND verification_status='sms' AND code_expires>now() AND attempts<5
      RETURNING ${ownFields}`,
      [req.installation, digest(req.installation + field(req.body.code, 6))]
    );
    if (company?.verification_status !== 'review')
      fail(400, 'Код неверный или устарел. Проверьте SMS или запросите новый код');
    res.json({ company });
  });

  app.use(async (req, res, next) => {
    const company = await companyFor(db, req.installation);
    if (company?.verification_status !== 'verified') fail(403, 'Подтвердите профиль компании');
    req.company = company.id;
    req.staff = uuid(req.get('x-chat-staff'));
    next();
  });
  app.post('/companies/search', async (req, res) => {
    limit('search:' + req.company, 15);
    const q = field(req.body.query, 32).replace(/\s/g, '');
    const tax = /^\d{12}$/.test(q);
    const company = await one(
      db,
      `SELECT ${publicFields} FROM companies c
      WHERE verification_status='verified' AND ${tax ? 'bin_iin' : 'phone'}=$1 AND id<>$2
      AND NOT EXISTS(SELECT 1 FROM partnerships p WHERE p.status='blocked'
        AND p.company_a_id=least(c.id,$2::uuid) AND p.company_b_id=greatest(c.id,$2::uuid))`,
      [tax ? q : phone(q), req.company]
    );
    res.json({ company: company || null });
  });
}

export async function review(db, id, approve) {
  return transaction(db, async (conn) => {
    const result = await one(
      conn,
      `UPDATE companies SET verification_status=$2,reviewed_at=now()
      WHERE id=$1 AND verification_status='review' RETURNING ${publicFields}`,
      [uuid(id), approve ? 'verified' : 'rejected']
    );
    if (!result) fail(404, 'Нет такой заявки с подтверждённым телефоном');
    await conn.query('INSERT INTO chat_audit(company_id,action) VALUES($1,$2)', [id, result.verification_status]);
    return result;
  });
}
