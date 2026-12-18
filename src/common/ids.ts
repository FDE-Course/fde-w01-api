import { monotonicFactory } from 'ulid';

/**
 * ULID = 48-bit timestamp + 80 random bits, Crockford base32, 26 chars.
 * Sorting ULIDs as strings sorts them by creation time — so `order by id`
 * gives chronological order and makes a perfect pagination cursor.
 *
 * `monotonicFactory()`: two ids created in the SAME millisecond (user message,
 * then assistant message) are still strictly increasing. Plain `ulid()` would
 * randomise their order within that millisecond.
 */
export const newId = monotonicFactory();
