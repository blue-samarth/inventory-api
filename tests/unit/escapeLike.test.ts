import { describe, expect, it } from 'vitest';
import { escapeLike } from '../../src/shared/utils/escapeLike';

describe('escapeLike', () => {
  it('escapes percent, underscore and backslash', () => {
    expect(escapeLike('100%')).toBe('100\\%');
    expect(escapeLike('a_b')).toBe('a\\_b');
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('%_\\')).toBe('\\%\\_\\\\');
  });

  it('leaves ordinary text untouched', () => {
    expect(escapeLike('Plain Shirt 42')).toBe('Plain Shirt 42');
  });
});
