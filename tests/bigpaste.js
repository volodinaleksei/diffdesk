// Проверяем реальное время в раннерере: генерим 1120 строк и замеряем вставки+рендер
// через executeJavaScript в main-скрипте (DIFFDESK_BIG=1)
(() => {
  const N = 1120;
  const mk = (tag) => {
    const lines = [];
    for (let i = 0; i < N; i++) {
      if (i % 7 === 0) lines.push(`${tag}module outOfLoop="false" keywords="" moduleID="WS${i}" GSLextID="WS Sort${i}" ASLID="WZsor" ASLextID="WZ sort${i}" CyrillicID="Сортировка ${i}">`);
      else if (i % 7 === 1) lines.push(`    <shortdesc>Пересортировка данных и создание новых кубов формата WZ ${i}</shortdesc>`);
      else if (i % 7 === 6) lines.push('</module>');
      else lines.push(`    <step order="${i}">notable pipeline step description number ${i} with some more words to look real</step>`);
    }
    return lines.join('\n');
  };
  const t0 = performance.now();
  const left = mk('<');
  const rightLines = left.split('\n');
  // переставим кусок и изменим 10%
  const moved = rightLines.splice(100, 30);
  rightLines.splice(900, 0, ...moved);
  for (let i = 0; i < rightLines.length; i++) if (i % 10 === 3) rightLines[i] = rightLines[i] + ' <!-- edited -->';
  const right = rightLines.join('\n');
  const li = document.getElementById('left-input');
  const ri = document.getElementById('right-input');
  const t1 = performance.now();
  li.value = left; ri.value = right;
  li.dispatchEvent(new Event('input'));
  li.blur(); ri.blur();
  const t2 = performance.now();
  return JSON.stringify({ gen: Math.round(t1 - t0), inputBlur: Math.round(t2 - t1) });
})();
