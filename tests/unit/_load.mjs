/* Общий загрузчик для юнит-тестов.
 * lib/shared.js и content/media-scanner.js — обычные CJS-совместимые скрипты:
 * они сами кладут MG в globalThis и отдают его через module.exports.
 * В Node обвязка content script не запускается (нет browser/document),
 * поэтому один и тот же файл работает и в расширении, и в тестах.
 * jsdom берётся из внешнего каталога через NODE_PATH (в проекте зависимостей нет).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

require(path.join(ROOT, 'lib', 'shared.js'));
export const MG = globalThis.MG;
require(path.join(ROOT, 'content', 'media-scanner.js'));

export const { JSDOM } = require('jsdom');
