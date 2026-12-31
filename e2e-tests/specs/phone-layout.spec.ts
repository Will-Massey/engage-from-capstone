import { test, expect } from '@playwright/test';
import { loginAsPartner } from '../fixtures/helpers';

test.describe('Phone layout', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('staff can reach client tabs and the phone tab bar', async ({ page }) => {
    await loginAsPartner(page);
    await expect(page.getByRole('navigation', { name: 'Primary mobile' })).toBeVisible();

    await page.goto('/clients');
    const firstClient = page.locator('a.card[href^="/clients/"]').first();
    await expect(firstClient).toBeVisible();
    await firstClient.click();

    const tabs = page.getByRole('navigation', { name: 'Client sections' });
    await expect(tabs).toBeVisible();
    await tabs.getByRole('button', { name: 'Documents' }).click();
    await expect(tabs.getByRole('button', { name: 'Lifecycle' })).toBeVisible();
    await tabs.getByRole('button', { name: 'Lifecycle' }).click();
  });

  test('footer keeps the Capstone phone number', async ({ page }) => {
    await loginAsPartner(page);
    await expect(page.getByRole('link', { name: '01327 228522' })).toBeVisible();
  });
});
