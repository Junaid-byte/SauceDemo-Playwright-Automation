export function getBaseUrl(): string {
  return process.env.BASE_URL ?? 'https://playwright.dev';
}
