import { database, ownFields } from './core.js';
import { review } from './companies.js';

const db = database();
const [, , action, id] = process.argv;
try {
  if (action === 'approve' || action === 'reject') console.log(await review(db, id, action === 'approve'));
  else
    console.table(
      (await db.query(`SELECT ${ownFields} FROM companies WHERE verification_status='review' ORDER BY created_at`))
        .rows
    );
} catch (err) {
  console.error(err.code === '23505' ? 'БИН/ИИН или телефон уже зарегистрирован' : err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
