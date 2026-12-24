import { afterEach, describe, expect, it, vi } from 'vitest';

import { logger } from '../../utils/logger.js';
import { parsePositiveInt, positiveIntEnv, positiveNumberEnv } from '../numberEnv.js';

describe('number settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(['abc', '12abc', '1.5', '5m', '60_000', '1e3', '0', '-5', 'NaN', '99999999999999999999'])(
    'a mistyped whole number (%s) gives a warning and the default',
    value => {
      const name = `TEST_INT_${value}`;
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      vi.stubEnv(name, value);

      expect(positiveIntEnv(name, 7)).toBe(7);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        `${name} is not a whole number above zero; using the default, 7`
      );
    }
  );

  it('reads a good value, and stays silent when the setting is unset or empty', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.stubEnv('TEST_GOOD', ' 01024 ');
    vi.stubEnv('TEST_RATIO', '0.8');
    vi.stubEnv('TEST_EMPTY', '');

    expect(positiveIntEnv('TEST_GOOD', 7)).toBe(1024);
    expect(positiveNumberEnv('TEST_RATIO', 7)).toBe(0.8);
    expect(positiveIntEnv('TEST_EMPTY', 7)).toBe(7);
    expect(positiveIntEnv('TEST_UNSET', 7)).toBe(7);
    expect(parsePositiveInt(undefined)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once about a setting that is read again and again', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.stubEnv('TEST_REPEATED', '0.8x');
    for (let i = 0; i < 3; i++) {
      expect(positiveNumberEnv('TEST_REPEATED', 2)).toBe(2);
    }
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
