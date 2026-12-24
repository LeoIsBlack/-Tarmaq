import { randomUUID } from 'node:crypto';
import { sandbox } from './sandbox.js';

const { company, password, close } = await sandbox();
try {
  const a = await company(1, 'Алматы Опт', 'Арман');
  const b = await company(2, 'Астана Трейд', 'Айдана', 'Астана');
  const pair = await a.api('/chat/partnerships', { company_id: b.id }, 201);
  await b.api('/chat/partnerships/' + pair.id + '/accept', {});
  const [room] = (await a.api('/chat/rooms')).rooms;
  for (const [store, text] of [
    [b, 'Добрый день! Подскажите, есть кофе Nescafe Gold 95 г в наличии?'],
    [a, 'Здравствуйте! Да, осталось 12 коробок.'],
    [b, 'Сколько банок в коробке?'],
    [a, '12 штук. Оптовая цена 1 850 ₸ за банку.'],
    [b, 'Отлично! Отложите две коробки, заберём сегодня.']
  ]) {
    await store.api('/chat/rooms/' + room.id + '/messages', { type: 'text', text, client_message_id: randomUUID() });
  }
  console.log('Демонстрация на этом компьютере. После остановки данные удалятся.');
  for (const shop of [a, b]) console.log(shop.base.slice(0, -4), '+' + shop.phone);
  console.log('Временный пароль для обеих компаний', password);
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  await close();
}
