/**
 * Deterministic 32-bit signed hash (djb2). Used to derive PostgreSQL advisory
 * lock keys from a staff id + time bucket so concurrent booking attempts on the
 * same slot serialize on the same lock.
 */
export function hash32(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (h * 33) ^ input.charCodeAt(i);
  }
  // Force into signed 32-bit range for pg int4.
  return h | 0;
}
