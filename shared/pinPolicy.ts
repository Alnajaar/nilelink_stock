/**
 * PIN policy for every place a PIN is *set* (first owner, invited employee,
 * PIN reset). Login still accepts any 6–8 digits so an existing weak PIN keeps
 * working; the next change forces a strong one.
 *
 * A PIN is the only secret guarding a till, so "123456" and "000000" are
 * rejected outright, together with runs, repeats and the common keyboard
 * patterns. Everything here is pure and shared by the API and the client.
 */

export const PIN_MIN_LENGTH = 6;
export const PIN_MAX_LENGTH = 8;

/** Documented rejections, used by the tests and the error message. */
export const WEAK_PIN_PATTERNS = [
  '000000',
  '111111',
  '123456',
  '654321',
  '121212',
  '112233',
  '123123',
  '789012',
  '159753',
  '12345678',
  '87654321'
];

export type PinProblem =
  | 'pin_format'
  | 'pin_repeated'
  | 'pin_sequential'
  | 'pin_common';

export interface PinCheck {
  valid: boolean;
  problem?: PinProblem;
}

function allSame(digits: string): boolean {
  return digits.split('').every(digit => digit === digits[0]);
}

/**
 * True when every step between neighbouring digits is the same, so 123456,
 * 654321, 135790 and 9876543 are caught without listing them.
 */
function isArithmeticRun(digits: string): boolean {
  if (digits.length < 3) return false;
  const step = Number(digits[1]) - Number(digits[0]);
  if (Math.abs(step) !== 1 && Math.abs(step) !== 2) return false;
  for (let index = 1; index < digits.length - 1; index += 1) {
    if (Number(digits[index + 1]) - Number(digits[index]) !== step) return false;
  }
  return true;
}

function isRepeatingBlock(digits: string): boolean {
  for (let size = 1; size <= Math.floor(digits.length / 2); size += 1) {
    const block = digits.slice(0, size);
    if (block.repeat(Math.ceil(digits.length / size)).slice(0, digits.length) === digits) {
      return true;
    }
  }
  return false;
}

export function checkPin(pin: unknown): PinCheck {
  if (typeof pin !== 'string' || !new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin)) {
    return { valid: false, problem: 'pin_format' };
  }
  if (WEAK_PIN_PATTERNS.includes(pin)) return { valid: false, problem: 'pin_common' };
  if (allSame(pin)) return { valid: false, problem: 'pin_repeated' };
  if (isArithmeticRun(pin)) return { valid: false, problem: 'pin_sequential' };
  if (isRepeatingBlock(pin)) return { valid: false, problem: 'pin_repeated' };
  return { valid: true };
}

/** Maps a problem to the error code the API returns and the client translates. */
export function pinErrorCode(problem: PinProblem | undefined): string {
  switch (problem) {
    case 'pin_repeated':
      return 'pin_too_repetitive';
    case 'pin_sequential':
      return 'pin_sequential';
    case 'pin_common':
      return 'pin_too_common';
    default:
      return 'invalid_pin_format';
  }
}
