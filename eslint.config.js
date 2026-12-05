'use strict';
// Минимальный flat-config ESLint. Часть скриптов живёт в браузере
// (renderer/engine), часть в Node (main/preload/tests) — даём оба набора
// глобалей; sourceType script: в рантайме нет ES-модулей. Линтим только
// реальные ошибки, стилистику (форматирование, кавычки) не трогаем.
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // у движка/харнесса плотная математика с переиспользованием
      // переменных; пустые catch с комментарием — сознательный noop
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    files: ['src/renderer/renderer.js'],
    languageOptions: {
      // esc объявлен в engine.js и виден renderer'у через общую область
      // классических скриптов — для ESLint это отдельный файл, объявляем явно
      globals: { esc: 'readonly' },
    },
  },
  { ignores: ['dist/**', 'release/**', 'out/**'] },
];
