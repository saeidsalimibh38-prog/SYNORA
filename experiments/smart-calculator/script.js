import {
  appendDecimal,
  appendDigit,
  calculate,
  toggleSign,
} from './calculator-core.js';

const expressionElement = document.querySelector('#expression');
const resultElement = document.querySelector('#result');
const state = {
  current: '0',
  stored: null,
  operator: null,
  expression: '',
  justCalculated: false,
  error: false,
};

const operatorLabels = { '+': '+', '-': '−', '*': '×', '/': '÷' };

function render() {
  expressionElement.textContent = state.expression;
  resultElement.textContent = state.error ? state.error : state.current;
  resultElement.classList.toggle('is-error', Boolean(state.error));
}

function resetError() {
  if (state.error) {
    state.current = '0';
    state.error = false;
    state.expression = '';
  }
}

function inputDigit(digit) {
  resetError();
  if (state.justCalculated) {
    state.current = '0';
    state.expression = '';
    state.justCalculated = false;
  }
  state.current = appendDigit(state.current, digit);
  render();
}

function inputDecimal() {
  resetError();
  if (state.justCalculated) {
    state.current = '0';
    state.expression = '';
    state.justCalculated = false;
  }
  state.current = appendDecimal(state.current);
  render();
}

function chooseOperator(nextOperator) {
  resetError();
  if (state.operator && state.stored !== null && state.current !== '') {
    try {
      state.stored = calculate(state.stored, state.current, state.operator);
    } catch (error) {
      showError(error.message);
      return;
    }
  } else if (state.stored === null) {
    state.stored = state.current;
  }
  state.operator = nextOperator;
  state.expression = `${state.stored} ${operatorLabels[nextOperator]}`;
  state.current = '0';
  state.justCalculated = false;
  render();
}

function equals() {
  resetError();
  if (!state.operator || state.stored === null) return;
  try {
    const left = state.stored;
    const right = state.current;
    const expression = `${left} ${operatorLabels[state.operator]} ${right}`;
    state.current = calculate(left, right, state.operator);
    state.expression = `${expression} =`;
    state.stored = null;
    state.operator = null;
    state.justCalculated = true;
    render();
  } catch (error) {
    showError(error.message);
  }
}

function clearAll() {
  Object.assign(state, { current: '0', stored: null, operator: null, expression: '', justCalculated: false, error: false });
  render();
}

function deleteLast() {
  resetError();
  if (state.justCalculated) state.justCalculated = false;
  state.current = state.current.length > 1 ? state.current.slice(0, -1) : '0';
  if (state.current === '-') state.current = '0';
  render();
}

function changeSign() {
  resetError();
  state.current = toggleSign(state.current);
  state.justCalculated = false;
  render();
}

function showError(message) {
  state.error = message;
  state.current = '0';
  state.stored = null;
  state.operator = null;
  state.expression = '';
  state.justCalculated = false;
  render();
}

function handleAction(action) {
  if (action === 'clear') clearAll();
  if (action === 'delete') deleteLast();
  if (action === 'decimal') inputDecimal();
  if (action === 'equals') equals();
  if (action === 'sign') changeSign();
}

document.querySelector('.keypad').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.digit) inputDigit(button.dataset.digit);
  else if (button.dataset.operator) chooseOperator(button.dataset.operator);
  else if (button.dataset.action) handleAction(button.dataset.action);
});

document.addEventListener('keydown', (event) => {
  if (/^\d$/.test(event.key)) return inputDigit(event.key);
  if (event.key === '.') return inputDecimal();
  if (['+', '-', '*', '/'].includes(event.key)) return chooseOperator(event.key);
  if (event.key === 'Enter' || event.key === '=') return equals();
  if (event.key === 'Backspace') return deleteLast();
  if (event.key === 'Escape') return clearAll();
});

render();
