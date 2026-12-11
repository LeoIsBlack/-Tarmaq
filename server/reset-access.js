// Забыли пароль владельца? Запустите на компьютере со складской программой:
//   node server/reset-access.js
// Владельцы отключаются, все входы сбрасываются — приложение снова открывается без входа.
// Затем в «Отчёты и настройки → Сотрудники и доступ» задайте номер и пароль владельца заново.
// Сброс тоже попадает в журнал доступа.
import { db } from './db.js';
import { audit } from './auth.js';

const owners = db.prepare("SELECT * FROM staff WHERE access = 'owner' AND active = 1").all();
db.exec('BEGIN IMMEDIATE');
try {
  for (const o of owners) {
    db.prepare('UPDATE staff SET active = 0, updated_at = ? WHERE id = ?').run(new Date().toISOString(), o.id);
    audit({
      action: 'deactivated',
      actorName: 'Сброс с компьютера (reset-access)',
      target: o,
      note: 'Сброс доступа владельца на складском компьютере'
    });
  }
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
const sessions = db.prepare('DELETE FROM staff_sessions').run().changes;
console.log(`Готово: отключено владельцев — ${owners.length}, сброшено входов — ${sessions}.`);
console.log('Вход выключен. Откройте приложение и задайте номер и пароль владельца в «Сотрудники и доступ».');
