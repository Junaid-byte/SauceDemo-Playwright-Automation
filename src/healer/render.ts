import type { Locator, Page } from '@playwright/test';
import type { ReplacementArg, ReplacementStep } from './types';

// One representation of a replacement locator, two outputs: the live Locator the runtime retries
// with, and the source text written to the POM. Both come from the same steps, so what was verified
// in the browser is exactly what lands in the file.

type Root = Page | Locator;

function isLocatorArg(arg: ReplacementArg): arg is { $locator: ReplacementStep[] } {
  return typeof arg === 'object' && arg !== null && '$locator' in arg;
}

function toRuntimeArg(page: Page, arg: ReplacementArg): unknown {
  if (isLocatorArg(arg)) return buildLocator(page, arg.$locator);
  if (typeof arg === 'object' && arg !== null) {
    return Object.fromEntries(Object.entries(arg).map(([k, v]) => [k, toRuntimeArg(page, v)]));
  }
  return arg;
}

export function buildLocator(page: Page, steps: ReplacementStep[]): Locator {
  let current: Root = page;
  for (const step of steps) {
    const args = step.args.map((arg) => toRuntimeArg(page, arg));
    const method: ((...a: unknown[]) => Root) | undefined = (
      current as unknown as Record<string, (...a: unknown[]) => Root>
    )[step.method];
    if (typeof method !== 'function') throw new Error(`Unsupported locator step ${step.method}`);
    current = method.apply(current, args);
  }
  return current as Locator;
}

export function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function renderArg(arg: ReplacementArg, receiver: string): string {
  if (typeof arg === 'string') return quote(arg);
  if (typeof arg === 'number' || typeof arg === 'boolean') return String(arg);
  if (isLocatorArg(arg)) return renderSteps(arg.$locator, receiver);
  const entries = Object.entries(arg).map(([key, value]) => {
    const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key);
    return `${name}: ${renderArg(value, receiver)}`;
  });
  return entries.length ? `{ ${entries.join(', ')} }` : '{}';
}

/** `page.getByRole('button', { name: 'Login' })` */
export function renderSteps(steps: ReplacementStep[], receiver = 'page'): string {
  return (
    receiver +
    steps.map((step) => `.${step.method}(${step.args.map((a) => renderArg(a, receiver)).join(', ')})`).join('')
  );
}
