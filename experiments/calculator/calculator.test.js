import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate, formatNumber, toggleSign } from './calculator.js';

test('supports addition', () => assert.equal(calculate(12, 'add', 7), '19'));
test('supports subtraction and negative results', () => assert.equal(calculate(7, 'subtract', 10), '-3'));
test('supports multiplication', () => assert.equal(calculate(2.5, 'multiply', 4), '10'));
test('supports division', () => assert.equal(calculate(9, 'divide', 3), '3'));
test('handles decimal arithmetic without floating point noise', () => assert.equal(calculate(0.1, 'add', 0.2), '0.3'));
test('formats negative decimal values', () => assert.equal(formatNumber(-1.25), '-1.25'));
test('toggles signs', () => {
  assert.equal(toggleSign('12'), '-12');
  assert.equal(toggleSign('-12'), '12');
  assert.equal(toggleSign('0'), '-0');
});
test('rejects division by zero', () => assert.throws(() => calculate(12, 'divide', 0), /divide by zero/));
test('rejects unsupported operations', () => assert.throws(() => calculate(2, 'percent', 0), /Unsupported/));
test('rejects non-finite results', () => assert.throws(() => formatNumber(Infinity), /finite/));
