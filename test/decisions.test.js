// node test/decisions.test.js — стоп-слова молчания
const assert = require('assert');
const { dangerous } = require('../lib/decisions.js');
for (const t of ['катим на прод', 'Прод готов?', 'влить в main', 'отзывы на Ozon', 'оплатить подписку', 'разослать клиентам']) assert(dangerous(t), 'должно быть опасным: ' + t);
for (const t of ['продолжаем так', 'Какой формат логов брать?', 'выбрать цвет кнопки']) assert(!dangerous(t), 'не должно быть опасным: ' + t);
console.log('ok');
