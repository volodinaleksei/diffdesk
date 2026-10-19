// Бенчмарк: 1120 строк, реалистичный XML-подобный текст
'use strict';
const { computeView } = require('../src/renderer/engine.js');

// генерация текста, близкого к реальному (XML-кубы как в скриншоте пользователя)
const a = [];
for (let i = 0; i < 1120; i++) {
  if (i % 7 === 0) a.push(`<module outOfLoop="false" keywords="" moduleID="WS${i}" GSLextID="WS Sort${i}" ASLID="WZsor" ASLextID="WZ sort${i}" CyrillicID="Сортировка ${i}">`);
  else if (i % 7 === 1) a.push(`    <shortdesc>Пересортировка данных и создание новых кубов формата WZ ${i}</shortdesc>`);
  else if (i % 7 === 2) a.push(`    <param name="p${i}" value="${'x'.repeat(40)}"/>`);
  else if (i % 7 === 6) a.push('</module>');
  else a.push(`    <step order="${i}">some pipeline step description number ${i}</step>`);
}
// b: то же, но 15% строк изменены, плюс несколько перемещённых блоков
const b = a.slice();
for (let i = 0; i < b.length; i++) if (i % 10 === 3) b[i] = b[i] + ' <!-- edited -->';
const mover = b.splice(100, 40);            // вырезали блок 40 строк
b.splice(800, 0, ...mover.map(s => s + ' ')); // вставили с изменением в другом месте

const sizes = [[a, b, '1120 строк, 10% изменено, 1 перемещение']];
for (const [ta, tb, name] of sizes) {
  let t0 = process.hrtime.bigint();
  let r = computeView(ta, tb, {});
  let t1 = process.hrtime.bigint();
  console.log(`${name}: первый проход ${Number(t1 - t0) / 1e6} мс, блоков=${r.blocks.length}, moved=${r.blocks.filter(x => x.movedTo).length}`);
  t0 = process.hrtime.bigint();
  r = computeView(ta, tb, {});
  t1 = process.hrtime.bigint();
  console.log(`${name}: второй проход ${Number(t1 - t0) / 1e6} мс`);
  // вариант без moved-детектора
  t0 = process.hrtime.bigint();
  r = computeView(ta, tb, { detectMoves: false });
  t1 = process.hrtime.bigint();
  console.log(`${name}: без детектора перемещений ${Number(t1 - t0) / 1e6} мс`);
}

// худший случай: два больших разных текста (полный DP)
const x = Array.from({ length: 1120 }, (_, i) => 'AAA line ' + i);
const y = Array.from({ length: 1120 }, (_, i) => 'BBB line ' + i);
let t0 = process.hrtime.bigint();
computeView(x, y, {});
let t1 = process.hrtime.bigint();
console.log(`худший случай 1120x1120 всё различное: ${Number(t1 - t0) / 1e6} мс`);
