import { describe, expect, it } from 'vitest';
import { formatDocumentNumber } from '../../src/shared/utils/documentNumber';

describe('formatDocumentNumber', () => {
  it('uses prefix, year and 6-digit zero padding', () => {
    expect(formatDocumentNumber('PO', 2026, 1)).toBe('PO-2026-000001');
    expect(formatDocumentNumber('PO', 2026, 42)).toBe('PO-2026-000042');
    expect(formatDocumentNumber('SO', 2031, 999_999)).toBe('SO-2031-999999');
  });

  it('does not truncate numbers longer than 6 digits', () => {
    expect(formatDocumentNumber('GR', 2030, 1_234_567)).toBe('GR-2030-1234567');
  });
});
