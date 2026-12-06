export const OPERATIONS = Object.freeze({
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (left, right) => {
    if (right === 0) throw new Error('Cannot divide by zero');
    return left / right;
  },
});

export const OPERATOR_SYMBOLS = Object.freeze({
  add: '+',
  subtract: '−',
  multiply: '×',
  divide: '÷',
});

export function formatNumber(value) {
  if (!Number.isFinite(value)) throw new Error('Result is not a finite number');
  const rounded = Number.parseFloat(value.toPrecision(12));
  return String(rounded);
}

export function calculate(left, operation, right) {
  if (!(operation in OPERATIONS)) throw new Error('Unsupported binary operation');
  return formatNumber(OPERATIONS[operation](Number(left), Number(right)));
}

export function toggleSign(value) {
  if (value === '0') return '-0';
  if (value === '-0') return '0';
  return value.startsWith('-') ? value.slice(1) : `-${value}`;
}

export function createCalculator() {
  const display = document.querySelector('#display');
  const expressionDisplay = document.querySelector('#expression');
  const status = document.querySelector('#status');
  if (!display || !expressionDisplay) return false;
  let current = '0';
  let stored = null;
  let operation = null;
  let replaceDisplay = false;
  let lastExpression = '';

  const setStatus = (message = '') => {
    if (status) status.textContent = message;
  };

  const render = () => {
    display.textContent = current;
    expressionDisplay.textContent = lastExpression || (stored !== null && operation
      ? `${stored} ${OPERATOR_SYMBOLS[operation]}`
      : '\u00a0');
    display.setAttribute('aria-label', `Calculator result: ${current}`);
  };

  const inputNumber = (value) => {
    if (current === 'Error' || replaceDisplay) {
      current = value === '.' ? '0.' : value;
      replaceDisplay = false;
      lastExpression = '';
      setStatus();
    } else if (value === '.' && current.includes('.')) {
      return;
    } else if (current === '0' && value !== '.') {
      current = value;
    } else if (current === '-0' && value !== '.') {
      current = `-${value}`;
    } else if (current.length < 16) {
      current += value;
    } else {
      setStatus('Maximum input length reached');
      return;
    }
    render();
  };

  const resolve = () => {
    if (stored === null || !operation || replaceDisplay) return;
    const left = stored;
    const symbol = OPERATOR_SYMBOLS[operation];
    const right = Number(current);
    try {
      current = calculate(left, operation, right);
      lastExpression = `${left} ${symbol} ${current === 'Error' ? right : right} =`;
      stored = null;
      operation = null;
      replaceDisplay = true;
      setStatus();
    } catch (error) {
      current = 'Error';
      lastExpression = `${left} ${symbol} ${right}`;
      stored = null;
      operation = null;
      replaceDisplay = true;
      setStatus(error.message);
    }
    render();
  };

  const chooseOperation = (nextOperation) => {
    if (current === 'Error') return;
    if (stored !== null && operation && !replaceDisplay) resolve();
    stored = Number(current);
    operation = nextOperation;
    replaceDisplay = true;
    lastExpression = `${current} ${OPERATOR_SYMBOLS[nextOperation]}`;
    setStatus();
    render();
  };

  const clear = () => {
    current = '0';
    stored = null;
    operation = null;
    replaceDisplay = false;
    lastExpression = '';
    setStatus();
    render();
  };

  const backspace = () => {
    if (current === 'Error' || replaceDisplay) return clear();
    current = current.length > 1 ? current.slice(0, -1) : '0';
    if (current === '-0' || current === '-') current = '0';
    setStatus();
    render();
  };

  const changeSign = () => {
    if (current === 'Error') return;
    current = toggleSign(current);
    replaceDisplay = false;
    render();
  };

  const handleAction = (action) => {
    if (action === 'clear') clear();
    else if (action === 'backspace') backspace();
    else if (action === 'equals') resolve();
    else if (action === 'sign') changeSign();
  };

  document.querySelectorAll('[data-number]').forEach((button) => {
    button.addEventListener('click', () => inputNumber(button.dataset.number === 'decimal' ? '.' : button.dataset.number));
  });
  document.querySelectorAll('[data-operation]').forEach((button) => {
    button.addEventListener('click', () => chooseOperation(button.dataset.operation));
  });
  document.querySelectorAll('[data-action]').forEach((button) => {
    button.addEventListener('click', () => handleAction(button.dataset.action));
  });
  document.addEventListener('keydown', (event) => {
    if (/\d/.test(event.key)) inputNumber(event.key);
    else if (event.key === '.') inputNumber('.');
    else if (event.key === 'Enter' || event.key === '=') handleAction('equals');
    else if (event.key === 'Escape') handleAction('clear');
    else if (event.key === 'Backspace') handleAction('backspace');
    else if (event.key === 'F9') handleAction('sign');
    else if (event.key === '+') chooseOperation('add');
    else if (event.key === '-') chooseOperation('subtract');
    else if (event.key === '*') chooseOperation('multiply');
    else if (event.key === '/') { event.preventDefault(); chooseOperation('divide'); }
  });
  render();
  return true;
}

if (typeof document !== 'undefined' && document.querySelector('#display')) createCalculator();
