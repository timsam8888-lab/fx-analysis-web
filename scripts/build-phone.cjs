'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const source = readFileSync(join(root, 'index.html'), 'utf8');

function replace(html, search, replacement) {
  if (!html.includes(search)) throw new Error(`Phone template marker missing: ${search}`);
  return html.replace(search, replacement);
}

// Both pages use the same chart, indicators, data sources and scan handlers.
let phone = replace(source, '<title>FX-analysis</title>', [
  '<base href="../">',
  '  <title>FX-analysis 手機版</title>',
  '  <link rel="stylesheet" href="./FX-analysis-phone/phone.css?v=2">',
].join('\n'));
phone = replace(phone, '</head>', [
  '  <link rel="canonical" href="https://timsam8888-lab.github.io/fx-analysis-web/FX-analysis-phone/">',
  '</head>',
].join('\n'));
phone = replace(phone, './app.js?v=', './app.js?v=phone-');
phone = replace(phone, '<body>', '<body class="phone-view">');
phone = replace(phone, 'id="ssc-news-warn" class="ssc-news-warn" hidden',
  'id="ssc-news-warn" class="ssc-news-warn" role="status" hidden');
phone = replace(phone, '      <div class="header-right">', [
  '      <div class="header-right">',
  '        <a href="./FX-analysis-phone/#chart-stage" class="header-guide-btn">K 線</a>',
].join('\n'));
phone = replace(phone, '<a href="#smart-rotation-panel" class="header-guide-btn">🎯 今日輪動</a>',
  '<a href="./FX-analysis-phone/#smart-rotation-panel" class="header-guide-btn">今日輪動</a>');
phone = replace(phone, '外匯 ＆ 貴金屬技術分析</h1>', 'FX-analysis 手機版</h1>');
phone = replace(phone, '        <fieldset class="control indicator-control">', [
  '        <details class="phone-indicators">',
  '          <summary>技術指標</summary>',
  '        <fieldset class="control indicator-control">',
].join('\n'));
phone = replace(phone, '      </div>\n      <div class="market-header">', [
  '        </details>',
  '      </div>',
  '      <div class="market-header">',
].join('\n'));
phone = replace(phone, '        <div class="header-actions">', [
  '        <div class="phone-zoom" role="group" aria-label="K 線縮放">',
  '          <button type="button" id="chart-zoom-out" class="button" aria-label="縮小 K 線" disabled>−</button>',
  '          <button type="button" id="chart-zoom-in" class="button" aria-label="放大 K 線" disabled>+</button>',
  '        </div>',
  '        <div class="header-actions">',
].join('\n'));

const workspaceStart = phone.indexOf('    <section class="workspace"');
const workspaceEnd = phone.indexOf('    <p class="attribution">', workspaceStart);
if (workspaceStart < 0 || workspaceEnd < 0) throw new Error('Phone chart section markers missing');
const workspace = phone.slice(workspaceStart, workspaceEnd);
phone = replace(phone.slice(0, workspaceStart) + phone.slice(workspaceEnd),
  '    <section id="macro-radar"', workspace + '    <section id="macro-radar"');

const rotationStart = phone.indexOf('    <section id="smart-rotation-panel"');
const rotationEnd = phone.indexOf('    <section id="strategy-leaderboard"', rotationStart);
if (rotationStart < 0 || rotationEnd < 0) throw new Error('Phone rotation section markers missing');
let rotation = replace(phone.slice(rotationStart, rotationEnd),
  '<option value="limit" selected>📌 掛單進出（方案 1～6）</option>',
  '<option value="limit">📌 掛單進出（方案 1～6）</option>');
rotation = replace(rotation, '<option value="all">🔀 全部（掛單＋市價 1～12）</option>',
  '<option value="all" selected>🔀 全部（掛單＋市價 1～12）</option>');
phone = replace(phone.slice(0, rotationStart) + phone.slice(rotationEnd),
  '    <section class="workspace"', rotation + '    <section class="workspace"');

writeFileSync(join(root, 'FX-analysis-phone', 'index.html'),
  replace(phone, '<!doctype html>', '<!doctype html>\n<!-- Generated from index.html by node scripts/build-phone.cjs -->'));
