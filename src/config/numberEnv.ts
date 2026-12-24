/**
 * Number settings from environment variables. Every one is read here, so a
 * mistyped value always means a warning and the default, never `NaN`.
 */
import { logger } from '../utils/logger.js';

/** Settings already warned about: some are read again on every write. */
const warned = new Set<string>();

/** The whole number above zero that `raw` spells out, or undefined if it is anything else. */
export function parsePositiveInt(raw: string | undefined): number | undefined {
  const text = raw?.trim() ?? '';
  const value = Number(text);
  return /^\d+$/.test(text) && value > 0 && Number.isSafeInteger(value) ? value : undefined;
}

/** A setting that must be a whole number above zero. Unset or empty means `fallback`. */
export function positiveIntEnv(name: string, fallback: number): number {
  return read(name, fallback, parsePositiveInt, 'a whole number above zero');
}

/** A setting that must be a number above zero. Unset or empty means `fallback`. */
export function positiveNumberEnv(name: string, fallback: number): number {
  const parse = (raw: string): number | undefined => {
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };
  return read(name, fallback, parse, 'a number above zero');
}

function read(
  name: string,
  fallback: number,
  parse: (raw: string) => number | undefined,
  expected: string
): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = parse(raw);
  if (value !== undefined) {
    return value;
  }
  if (!warned.has(name)) {
    warned.add(name);
    // The value itself stays out of the log: it may be a misplaced secret.
    logger.warn(`${name} is not ${expected}; using the default, ${fallback}`);
  }
  return fallback;
}
