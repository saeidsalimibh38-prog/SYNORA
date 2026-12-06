export const OPERATIONS = Object.freeze({
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (left, right) => {
    if (right === 0) throw new Error('Cannot divide by zero');
    return left / right;
  },
  percent: (value) => value / 100,
});

export function calculate(left, operation, right) {
  if (!(operation in OPERATIONS) || operation === 'percent') throw new Error('Unsupported binary operation');
  return formatNumber(OPERATIONS[operation](Number(left), Number(right)));
}

export function formatNumber(value) {
  if (!Number.isFinite(value)) throw new Error('Result is not a finite number');
  const rounded = Number.parseFloat(value.toPrecision(12));
  return String(rounded);
}

function createCalculator() {
  const display = document.querySelector('#display');
  const expression = document.querySelector('#expression');
  let current = '0';
  let stored = null;
  let operation = null;
  let replaceDisplay = false;
  const operationButtons = document.querySelectorAll('[data-operation]:not([data-operation="percent"])');

  const render = () => {
    display.textContent = current;
    expression.textContent = stored !== null && operation ? `${stored} ${symbolFor(operation)}` : '\u00a0';
    operationButtons.forEach((button) => {
      const isSelected = button.dataset.operation === operation && stored !== null;
      button.classList.toggle('is-selected', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
    });
  };
  const inputNumber = (value) => {
    if (replaceDisplay || current === 'Error') { current = value === '.' ? '0.' : value; replaceDisplay = false; }
    else if (value === '.' && current.includes('.')) return;
    else if (current === '0' && value !== '.') current = value;
    else if (current.length < 16) current += value;
    render();
  };
  const chooseOperation = (nextOperation) => {
    if (nextOperation === 'percent') { current = formatNumber(Number(current) / 100); render(); return; }
    if (stored !== null && operation && !replaceDisplay) resolve();
    stored = Number(current); operation = nextOperation; replaceDisplay = true; render();
  };
  const resolve = () => {
    if (stored === null || !operation) return;
    try { current = calculate(stored, operation, Number(current)); } catch { current = 'Error'; }
    stored = null; operation = null; replaceDisplay = true; render();
  };
  const clear = () => { current = '0'; stored = null; operation = null; replaceDisplay = false; render(); };
  const backspace = () => { if (replaceDisplay || current === 'Error') return clear(); current = current.length > 1 ? current.slice(0, -1) : '0'; render(); };
  const handleAction = (action) => ({ clear, backspace, equals: resolve }[action] || (() => {}))();
  document.querySelectorAll('[data-number]').forEach((button) => button.addEventListener('click', () => inputNumber(button.dataset.number === 'decimal' ? '.' : button.dataset.number)));
  document.querySelectorAll('[data-operation]').forEach((button) => button.addEventListener('click', () => chooseOperation(button.dataset.operation)));
  document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => handleAction(button.dataset.action)));
  document.addEventListener('keydown', (event) => {
    if (/\d/.test(event.key)) inputNumber(event.key);
    else if (event.key === '.') inputNumber('.');
    else if (event.key === 'Enter' || event.key === '=') handleAction('equals');
    else if (event.key === 'Escape') handleAction('clear');
    else if (event.key === 'Backspace') backspace();
    else if (event.key === '+') chooseOperation('add');
    else if (event.key === '-') chooseOperation('subtract');
    else if (event.key === '*') chooseOperation('multiply');
    else if (event.key === '/') { event.preventDefault(); chooseOperation('divide'); }
    else if (event.key === '%') chooseOperation('percent');
  });
  render();
}

function symbolFor(operation) { return { add: '+', subtract: '−', multiply: '×', divide: '÷' }[operation] || ''; }

if (typeof document !== 'undefined') createCalculator();
