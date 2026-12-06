import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendDecimal,
  appendDigit,
  calculate,
  formatResult,
  toggleSign,
} from './calculator-core.js';

test('calculates the four basic operations', () => {
  assert.equal(calculate('12', '7', '+'), '19');
  assert.equal(calculate('5', '9', '-'), '-4');
  assert.equal(calculate('3.5', '2', '*'), '7');
  assert.equal(calculate('10', '2', '/'), '5');
});

test('supports negative and decimal values with precision cleanup', () => {
  assert.equal(calculate('-5', '3', '+'), '-2');
  assert.equal(calculate('0.1', '0.2', '+'), '0.3');
  assert.equal(toggleSign('5'), '-5');
  assert.equal(toggleSign('-5'), '5');
});

test('rejects division by zero and invalid operators', () => {
  assert.throws(() => calculate('10', '0', '/'), /تقسیم بر صفر/);
  assert.throws(() => calculate('10', '2', '%'), /عملیات نامعتبر/);
});

test('handles digit, decimal, and input length rules', () => {
  assert.equal(appendDigit('0', '7'), '7');
  assert.equal(appendDigit('-0', '7'), '-7');
  assert.equal(appendDecimal('3'), '3.');
  assert.equal(appendDecimal('3.1'), '3.1');
  assert.equal(appendDigit('123456789012345', '6'), '123456789012345');
});

test('formats finite results and rejects non-finite results', () => {
  assert.equal(formatResult(0.30000000000000004), '0.3');
  assert.throws(() => formatResult(Infinity), /نتیجه نامعتبر/);
});
