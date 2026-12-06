const MAX_INPUT_DIGITS = 15;
const MAX_ABS_VALUE = Number.MAX_SAFE_INTEGER;

export function sanitizeNumber(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '-' || raw === '.') return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error('عدد نامعتبر است');
  }
  return parsed;
}

export function formatResult(value) {
  if (!Number.isFinite(value)) {
    throw new Error('نتیجه نامعتبر است');
  }
  const rounded = Number.parseFloat(value.toPrecision(12));
  if (Math.abs(rounded) > MAX_ABS_VALUE) {
    throw new Error('عدد خارج از محدوده است');
  }
  return String(rounded);
}

export function calculate(leftValue, rightValue, operator) {
  const left = sanitizeNumber(leftValue);
  const right = sanitizeNumber(rightValue);

  if (operator === '/' && right === 0) {
    throw new Error('تقسیم بر صفر ممکن نیست');
  }

  let result;
  switch (operator) {
    case '+': result = left + right; break;
    case '-': result = left - right; break;
    case '*': result = left * right; break;
    case '/': result = left / right; break;
    default: throw new Error('عملیات نامعتبر است');
  }

  if (!Number.isFinite(result) || Math.abs(result) > MAX_ABS_VALUE) {
    throw new Error('نتیجه خارج از محدوده است');
  }
  return formatResult(result);
}

export function appendDigit(current, digit) {
  if (!/^\d$/.test(String(digit))) return current;
  const value = String(current ?? '');
  const digitCount = value.replace('-', '').replace('.', '').length;
  if (digitCount >= MAX_INPUT_DIGITS) return value;
  if (value === '0') return digit;
  if (value === '-0') return `-${digit}`;
  return `${value}${digit}`;
}

export function appendDecimal(current) {
  const value = String(current ?? '');
  if (value.includes('.')) return value;
  return value ? `${value}.` : '0.';
}

export function toggleSign(current) {
  const value = String(current ?? '0');
  return value.startsWith('-') ? value.slice(1) || '0' : `-${value}`;
}

export { MAX_INPUT_DIGITS };
