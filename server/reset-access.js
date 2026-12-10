// Забыли PIN владельца? Запустите на компьютере со складской программой:
//   node server/reset-access.js
// Владельцы отключаются, все входы сбрасываются — приложение снова открывается без PIN.
// Затем в «Отчёты и настройки → Сотрудники и доступ» задайте новый PIN владельца.
import { db } from './db.js';
import './auth.js';

const owners = db.prepare("UPDATE staff SET active = 0 WHERE access = 'owner' AND active = 1").run().changes;
const sessions = db.prepare('DELETE FROM staff_sessions').run().changes;
console.log(`Готово: отключено владельцев — ${owners}, сброшено входов — ${sessions}.`);
console.log('Вход по PIN выключен. Откройте приложение и задайте новый PIN владельца в «Сотрудники и доступ».');
