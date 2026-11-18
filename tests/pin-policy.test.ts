import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPin, pinErrorCode } from '../shared/pinPolicy';

test('PIN policy rejects the patterns that make a terminal guessable', () => {
  const rejected: Array<[string, string]> = [
    ['123456', 'pin_common'],
    ['654321', 'pin_common'],
    ['000000', 'pin_common'],
    ['111111', 'pin_common'],
    ['789012', 'pin_common'],
    ['112233', 'pin_common'],
    ['123123', 'pin_common'],
    ['121212', 'pin_common'],
    ['2345678', 'pin_sequential'],
    ['444444', 'pin_repeated'],
    ['22222222', 'pin_repeated'],
    ['12345', 'pin_format'],
    ['123456789', 'pin_format'],
    ['12 34 56', 'pin_format'],
    ['abcdef', 'pin_format']
  ];

  for (const [pin, problem] of rejected) {
    const result = checkPin(pin);
    assert.equal(result.valid, false, `${pin} should be rejected`);
    assert.equal(result.problem, problem, `${pin} -> ${result.problem}`);
    if (problem !== 'pin_format') assert.notEqual(pinErrorCode(result.problem), 'invalid_pin_format');
  }
});

test('PIN policy accepts ordinary 6 to 8 digit PINs', () => {
  for (const pin of ['428913', '704917', '62840155', '91827364']) {
    assert.deepEqual(checkPin(pin), { valid: true }, `${pin} should be accepted`);
  }
});

test('PIN policy rejects non-strings and empty values without throwing', () => {
  for (const value of [undefined, null, 123456, '', {}, []]) {
    assert.equal(checkPin(value).valid, false);
    assert.equal(checkPin(value).problem, 'pin_format');
  }
  assert.equal(pinErrorCode('pin_format'), 'invalid_pin_format');
});
