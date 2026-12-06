import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate, formatNumber } from './calculator.js';

test('supports addition', () => assert.equal(calculate(12, 'add', 7), '19'));
test('supports subtraction', () => assert.equal(calculate(12, 'subtract', 7), '5'));
test('supports multiplication', () => assert.equal(calculate(12, 'multiply', 7), '84'));
test('supports division', () => assert.equal(calculate(12, 'divide', 4), '3'));
test('handles decimal arithmetic without floating point noise', () => assert.equal(calculate(0.1, 'add', 0.2), '0.3'));
test('formats percentages', () => assert.equal(formatNumber(25 / 100), '0.25'));
test('rejects division by zero', () => assert.throws(() => calculate(12, 'divide', 0), /divide by zero/));
test('rejects unsupported binary operations', () => assert.throws(() => calculate(2, 'percent', 0), /Unsupported/));
test('rejects non-finite results', () => assert.throws(() => formatNumber(Infinity), /finite/));
