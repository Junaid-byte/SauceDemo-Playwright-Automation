import { randomInt } from 'node:crypto';

// Values a test needs to be different on every run.

let sequence = 0;

/**
 * Returns the recorded email with a run-unique number added to its local part
 * (`tony@yopmail.com` -> `tony1766312345678000042@yopmail.com`).
 *
 * A sign-up can only succeed once per address, so a generated sign-up spec registers a fresh one
 * each run instead of the one typed while recording. No `+` or other separator is added: some
 * sign-up forms reject them, but every form accepts letters and digits.
 *
 * The number is the time, then a counter (calls in one worker never repeat), then a random part
 * (two workers starting in the same millisecond stay apart).
 */
export function uniqueEmail(recordedEmail: string): string {
  const counter = String(sequence++ % 1000).padStart(3, '0');
  const random = String(randomInt(1000)).padStart(3, '0');
  const suffix = `${Date.now()}${counter}${random}`;
  const at = recordedEmail.lastIndexOf('@');
  if (at <= 0) return `${recordedEmail}${suffix}`;
  return `${recordedEmail.slice(0, at)}${suffix}${recordedEmail.slice(at)}`;
}
