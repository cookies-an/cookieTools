'use strict';

const api = window.ct;

const input = document.getElementById('mainInput');
const statusEl = document.getElementById('status');
const resultsEl = document.getElementById('results');
const nowButton = document.getElementById('nowButton');
const copyAllButton = document.getElementById('copyAll');
const toastEl = document.getElementById('toast');

let current = null;
let toastTimer = 0;

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function formatLocal(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

function formatUtc(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`;
}

function relative(date) {
  const diff = date.getTime() - Date.now();
  const abs = Math.abs(diff);
  const units = [
    [1000, '秒'],
    [60 * 1000, '分钟'],
    [3600 * 1000, '小时'],
    [86400 * 1000, '天'],
    [30 * 86400 * 1000, '个月'],
    [365 * 86400 * 1000, '年'],
  ];
  if (abs < 1500) return '刚刚';
  let value = abs;
  let label = '秒';
  for (const [size, name] of units) {
    if (abs >= size) {
      value = abs / size;
      label = name;
    }
  }
  const amount = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return diff < 0 ? `${amount} ${label}前` : `${amount} ${label}后`;
}

function parseInput(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;

  if (/^-?\d{1,16}$/.test(value)) {
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    const isSeconds = Math.abs(num) < 1e11;
    const ms = isSeconds ? num * 1000 : num;
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;
    return { date, ms, unit: isSeconds ? '秒级时间戳' : '毫秒级时间戳' };
  }

  const normalized = value.replace(/\//g, '-').replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;
  return { date, ms: date.getTime(), unit: '日期时间' };
}

const FIELDS = [
  { label: '本地时间', get: ({ date }) => formatLocal(date) },
  { label: 'UTC 时间', get: ({ date }) => formatUtc(date) },
  { label: 'ISO 8601', get: ({ date }) => date.toISOString() },
  { label: '时间戳（秒）', get: ({ ms }) => String(Math.floor(ms / 1000)) },
  { label: '时间戳（毫秒）', get: ({ ms }) => String(ms) },
  { label: '相对现在', get: ({ date }) => relative(date) },
];

function render() {
  resultsEl.innerHTML = '';
  if (!current) {
    statusEl.textContent = '无法识别输入，请检查时间戳或日期格式';
    statusEl.classList.add('error');
    for (const field of FIELDS) {
      resultsEl.appendChild(createRow(field.label, '—', false));
    }
    return;
  }

  statusEl.textContent = `已识别为${current.unit} · ${formatLocal(current.date)}`;
  statusEl.classList.remove('error');
  for (const field of FIELDS) {
    const value = field.get(current);
    resultsEl.appendChild(createRow(field.label, value, true));
  }
}

function createRow(label, value, copyable) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'result-item';
  row.disabled = !copyable;

  const labelEl = document.createElement('span');
  labelEl.className = 'result-label';
  labelEl.textContent = label;
  row.appendChild(labelEl);

  const valueEl = document.createElement('span');
  valueEl.className = 'result-value';
  valueEl.textContent = value;
  valueEl.title = value;
  row.appendChild(valueEl);

  const copyEl = document.createElement('span');
  copyEl.className = 'result-copy';
  copyEl.textContent = '复制';
  row.appendChild(copyEl);

  if (copyable) {
    row.addEventListener('click', () => {
      api.copyText(value).then(() => showToast(`已复制：${value}`));
    });
  }
  return row;
}

function update() {
  current = parseInput(input.value);
  render();
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
}

nowButton.addEventListener('click', () => {
  input.value = String(Math.floor(Date.now() / 1000));
  update();
});

input.addEventListener('input', update);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') update();
});

copyAllButton.addEventListener('click', () => {
  if (!current) return;
  const text = FIELDS.map((field) => `${field.label}: ${field.get(current)}`).join('\n');
  api.copyText(text).then(() => showToast('已复制全部转换结果'));
});

api.onEnter((action) => {
  const payload = String((action && action.payload) || '').trim();
  if (payload && parseInput(payload)) {
    input.value = payload;
    update();
  } else if (!input.value.trim()) {
    input.value = String(Math.floor(Date.now() / 1000));
    update();
  }
  input.focus();
  input.select();
});

input.value = String(Math.floor(Date.now() / 1000));
update();
