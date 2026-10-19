'use strict';
const { computeView } = require('../src/renderer/engine.js');

// длинный XML-файл: строки по ~300-600 токенов (как реальные config/WSD с атрибутами)
function longLine(seed) {
  let s = `<section id="s${seed}">`;
  for (let k = 0; k < 60; k++) s += `<item name="field_${seed}_${k}" type="string" required="true" len="${k}"/>`;
  return s + '</section>';
}
const a = [], b = [];
for (let i = 0; i < 1120; i++) {
  a.push(longLine(i));
  b.push(i % 4 === 0 ? longLine(i) + ` <!-- v2 -->` : a[i]);
}
const t0 = Date.now();
const r = computeView(a, b, {});
console.log(`длинностросочный XML 1120x1120, 25% изменено: ${Date.now() - t0} мс (слово), блоков=${r.blocks.length}`);

// ещё хуже: изменённые строки похожи, но различаются во многих местах
const c = [], d = [];
for (let i = 0; i < 1120; i++) {
  c.push(longLine(i));
  d.push(longLine(i) + ' ' + Array.from({length: 30}, (_,k)=>`<new x="${k}"/>`).join(''));
}
const t1 = Date.now();
computeView(c, d, {});
console.log(`тот же формат, каждая строка изменена в хвосте: ${Date.now() - t1} мс`);
