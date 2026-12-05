'use strict';

const api = window.ct;

const expressionInput = document.getElementById('expression');
const resultEl = document.getElementById('result');
const errorEl = document.getElementById('error');
const toastEl = document.getElementById('toast');

let lastResult = '0';
let justEvaluated = false;
let toastTimer = 0;

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1600);
}

function formatNumber(value) {
  if (!Number.isFinite(value)) throw new Error('结果超出可计算范围');
  if (Number.isInteger(value)) return String(value);
  const rounded = Number(value.toPrecision(12));
  return String(rounded);
}

function normalizeSource(input) {
  return String(input || '')
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/[＋]/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[＝]/g, '=')
    .replace(/[×✕]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\*\*/g, '^')
    .replace(/=+$/g, '')
    .replace(/[,\s]/g, '');
}

function calculate(input) {
  const source = normalizeSource(input);
  if (!source) throw new Error('请输入表达式');

  let position = 0;

  function parseExpression() {
    let value = parseTerm();
    while (position < source.length && (source[position] === '+' || source[position] === '-')) {
      const operator = source[position];
      position += 1;
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  function parseTerm() {
    let value = parseUnary();
    while (position < source.length && ['*', '/', '%'].includes(source[position])) {
      const operator = source[position];
      position += 1;
      const right = parseUnary();
      if ((operator === '/' || operator === '%') && right === 0) {
        throw new Error('不能除以 0');
      }
      if (operator === '*') value *= right;
      else if (operator === '/') value /= right;
      else value %= right;
    }
    return value;
  }

  function parseUnary() {
    if (source[position] === '+' || source[position] === '-') {
      const operator = source[position];
      position += 1;
      const value = parseUnary();
      return operator === '-' ? -value : value;
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    if (source[position] === '^') {
      position += 1;
      const exponent = parseUnary();
      return Math.pow(base, exponent);
    }
    return base;
  }

  function parsePrimary() {
    if (source[position] === '(') {
      position += 1;
      const value = parseExpression();
      if (source[position] !== ')') throw new Error('括号不匹配');
      position += 1;
      return value;
    }

    const start = position;
    while (position < source.length && /[0-9.]/.test(source[position])) position += 1;
    if (start === position) throw new Error('表达式有误');

    const numberText = source.slice(start, position);
    if ((numberText.match(/\./g) || []).length > 1) throw new Error('数字格式有误');
    const value = Number(numberText);
    if (Number.isNaN(value)) throw new Error('表达式有误');
    return value;
  }

  const value = parseExpression();
  if (position !== source.length) throw new Error('表达式有误');
  if (!Number.isFinite(value)) throw new Error('结果超出可计算范围');
  return value;
}

function clearError() {
  errorEl.textContent = '';
  resultEl.classList.remove('error');
}

function showError(message) {
  resultEl.textContent = '—';
  resultEl.classList.add('error');
  errorEl.textContent = message || '表达式有误';
  lastResult = '';
  justEvaluated = false;
}

function evaluate() {
  const raw = expressionInput.value.trim();
  if (!raw) {
    clearError();
    resultEl.textContent = '0';
    lastResult = '0';
    return;
  }

  try {
    const value = calculate(raw);
    lastResult = formatNumber(value);
    resultEl.textContent = lastResult;
    resultEl.classList.remove('error');
    errorEl.textContent = '';
    justEvaluated = true;
    expressionInput.value = normalizeSourceForDisplay(raw);
    expressionInput.focus();
    expressionInput.setSelectionRange(expressionInput.value.length, expressionInput.value.length);
  } catch (err) {
    showError(err.message);
  }
}

function normalizeSourceForDisplay(input) {
  return String(input || '')
    .replace(/=+$/g, '')
    .trim();
}

function clearAll() {
  expressionInput.value = '';
  resultEl.textContent = '0';
  lastResult = '0';
  justEvaluated = false;
  clearError();
  expressionInput.focus();
}

function appendKey(key) {
  if (key === 'C') {
    clearAll();
    return;
  }
  if (key === 'back') {
    expressionInput.value = expressionInput.value.slice(0, -1);
    justEvaluated = false;
    clearError();
    return;
  }
  if (key === '=') {
    evaluate();
    return;
  }

  if (justEvaluated) {
    if (/^[0-9.]$/.test(key)) {
      expressionInput.value = '';
    } else if (/^[+\-*/%^]$/.test(key)) {
      expressionInput.value = lastResult;
    } else {
      expressionInput.value = '';
    }
    justEvaluated = false;
  }

  expressionInput.value += key;
  expressionInput.focus();
  expressionInput.setSelectionRange(expressionInput.value.length, expressionInput.value.length);
  clearError();
}

document.getElementById('keys').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-key]');
  if (!button) return;
  appendKey(button.dataset.key);
});

document.querySelector('.extra-keys').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-key]');
  if (!button) return;
  appendKey(button.dataset.key);
});

document.getElementById('copyResult').addEventListener('click', async () => {
  if (!lastResult) {
    showToast('还没有可复制的结果');
    return;
  }
  try {
    await api.copyText(lastResult);
    showToast('结果已复制');
  } catch (err) {
    showToast(err.message || '复制失败');
  }
});

expressionInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    evaluate();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    clearAll();
  }
});

expressionInput.addEventListener('input', () => {
  justEvaluated = false;
  clearError();
});

api.onEnter((action) => {
  const payload = String((action && action.payload) || '').trim();
  if (payload) {
    expressionInput.value = payload;
    evaluate();
    expressionInput.focus();
    expressionInput.setSelectionRange(expressionInput.value.length, expressionInput.value.length);
  } else {
    expressionInput.focus();
  }
});

expressionInput.focus();
resultEl.textContent = '0';
