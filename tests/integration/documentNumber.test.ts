import { beforeEach, describe, expect, it } from 'vitest';
import { nextDocumentNumber } from '../../src/shared/utils/documentNumber';
import { runInTransaction } from '../../src/shared/utils/transaction';
import { truncateAll } from '../setup';

beforeEach(truncateAll);

describe('document numbers', () => {
  it('increments per prefix and year', async () => {
    const issued = await runInTransaction(async (tx) => [
      await nextDocumentNumber(tx, 'PO', new Date('2030-06-01T00:00:00Z')),
      await nextDocumentNumber(tx, 'PO', new Date('2030-07-01T00:00:00Z')),
      await nextDocumentNumber(tx, 'GR', new Date('2030-07-01T00:00:00Z')),
      await nextDocumentNumber(tx, 'PO', new Date('2031-01-01T00:00:00Z')),
    ]);
    expect(issued).toEqual(['PO-2030-000001', 'PO-2030-000002', 'GR-2030-000001', 'PO-2031-000001']);
  });

  it('issues unique numbers under concurrency', async () => {
    const numbers = await Promise.all(
      Array.from({ length: 15 }, () => runInTransaction((tx) => nextDocumentNumber(tx, 'PO', new Date('2030-01-01T00:00:00Z')))),
    );
    expect(new Set(numbers).size).toBe(15);
    expect([...numbers].sort().at(-1)).toBe('PO-2030-000015');
  });
});
