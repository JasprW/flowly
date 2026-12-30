import { launch, openCard } from '../../promo/shot-lib.mjs';
export { launch, openCard };
export const LAYOUTS = { wide: { width: 1700, height: 1000 }, compact: { width: 400, height: 850 } };
// Like shot-lib's open(), but the Flowly entry may be below the fold of the host sidebar. Ends on the Tinylink board.
export async function openTinylink(browser, layout) {
  const context = await browser.newContext({ viewport: LAYOUTS.wide, locale: 'en-US' });
  await context.grantPermissions(['local-network-access'], { origin: 'https://app.paseo.sh' }).catch(() => undefined);
  const page = await context.newPage();
  await page.goto('https://app.paseo.sh', { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(3000);
  // This throwaway browser asks once per plugin; only the plugin under test (Flowly) is allowed.
  await page.locator('#overlay-root').getByText('Allow plugin in this app?').waitFor({ timeout: 15000 }).catch(() => undefined);
  for (let i = 0; i < 20; i++) {
    const text = await page.locator('#overlay-root').innerText().catch(() => '');
    if (!text.includes('Allow plugin in this app?')) break;
    const name = /\(flowly\)/.test(text) ? 'Allow' : "Don't allow";
    await page.locator('#overlay-root').getByText(name, { exact: true }).click();
    await page.waitForTimeout(800);
  }
  await page.waitForTimeout(1500);
  const left = await page.locator('#overlay-root').innerText().catch(() => '');
  if (left.trim()) console.log('overlay left:', left.replace(/\n+/g, ' | ').slice(0, 250));
  await page.getByTestId('plugin-sidebar-flowly-board').click({ timeout: 30000 });
  await page.locator('button[aria-label^="All projects"], button[aria-label^="Project:"]').first().waitFor({ timeout: 45000 });
  const overlay = await page.locator('#overlay-root').innerText().catch(() => '');
  if (overlay.trim()) console.log('overlay:', overlay.replace(/\n+/g, ' | ').slice(0, 300));
  await page.locator('button[aria-label^="All projects"], button[aria-label^="Project:"]').first().click();
  await page.getByRole('button', { name: 'Tinylink', exact: true }).last().click({ timeout: 15000 });
  await page.setViewportSize(LAYOUTS[layout]);
  await page.locator('[aria-label^="Open task Add rate limiting"]').first().waitFor({ state: 'attached', timeout: 45000 });
  await page.waitForTimeout(4000);
  return { page, context };
}
