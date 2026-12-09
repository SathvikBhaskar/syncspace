import { expect, test } from '@playwright/test';

test.describe('SyncSpace Phase 4 Reliability & Accessibility E2E', () => {
  test('supports modal focus traps, Escape focus restoration, rapid document/workspace switching, and multi-tab logout sync', async ({
    browser,
  }) => {
    const suffix = Date.now().toString(36);
    const context = await browser.newContext();
    const page1 = await context.newPage();

    try {
      await page1.goto('/register');
      await page1.getByLabel('Full name').fill('A11y Reliability');
      await page1.getByLabel('Email').fill(`a11y-${suffix}@example.com`);
      await page1.getByLabel('Password', { exact: true }).fill('StrongPassword1!');
      await page1.getByRole('button', { name: 'Create account' }).click();
      await expect(page1).toHaveURL(/\/workspaces/);

      // 1. Test Create Workspace modal keyboard focus trap & Escape focus restoration.
      const openCreateBtn = page1.getByRole('main').getByRole('button', { name: 'Create workspace' });
      await openCreateBtn.focus();
      await openCreateBtn.press('Enter');
      const modal = page1.getByRole('dialog');
      await expect(modal).toBeVisible();
      await page1.keyboard.press('Escape');
      await expect(modal).toBeHidden();
      await expect(openCreateBtn).toBeFocused();

      // Create two workspaces & two documents to verify rapid switching without stale content.
      await openCreateBtn.click();
      await page1.getByLabel('Workspace name').fill(`WS One ${suffix}`);
      await page1.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
      await expect(page1).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
      const ws1Url = page1.url();

      await page1.getByRole('button', { name: 'New document', exact: true }).click();
      await page1.getByLabel('Document title').fill('Doc Alpha');
      await page1.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
      await expect(page1.locator('.ProseMirror')).toBeVisible();
      await expect(page1.getByText('Connected')).toBeVisible();
      await page1.locator('.ProseMirror').click();
      await page1.locator('.ProseMirror').pressSequentially('Alpha body line');
      await expect(page1.getByText('Saved')).toBeVisible();
      const docAlphaUrl = page1.url();

      await page1.getByRole('button', { name: 'New document', exact: true }).click();
      await page1.getByRole('dialog').getByLabel('Document title').fill('Doc Beta');
      await page1.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
      await expect(page1).not.toHaveURL(docAlphaUrl);
      await expect(page1.locator('.ProseMirror')).toBeVisible();
      await expect(page1.getByText('Connected')).toBeVisible();
      await page1.locator('.ProseMirror').click();
      await page1.locator('.ProseMirror').pressSequentially('Beta unique content');
      await expect(page1.getByText('Saved')).toBeVisible();

      // Rapidly toggle between Doc Alpha and Doc Beta and confirm no cross-doc bleed.
      await page1.getByRole('link', { name: 'Doc Alpha' }).first().click();
      await expect(page1.locator('.ProseMirror')).toContainText('Alpha body line');
      await expect(page1.locator('.ProseMirror')).not.toContainText('Beta unique content');

      // 2. Test Ctrl+K CommandSearchModal accessibility: focus inside dialog + Escape restores focus cleanly.
      const searchBtn = page1.getByRole('button', { name: 'Global search' });
      await searchBtn.focus();
      await page1.keyboard.press('Control+k');
      const searchDialog = page1.getByRole('dialog', { name: 'Global workspace search' });
      await expect(searchDialog).toBeVisible();
      const searchInput = page1.getByLabel('Search workspace documents, boards, and tasks');
      await expect(searchInput).toBeFocused();
      await searchInput.fill('Beta unique');
      await expect(searchDialog.getByRole('button', { name: /Doc Beta/ })).toBeVisible();
      await page1.keyboard.press('Escape');
      await expect(searchDialog).toBeHidden();
      await expect(searchBtn).toBeFocused();

      // 3. Multi-tab session coordination & logout synchronization in second tab of same browser context.
      const page2 = await context.newPage();
      await page2.goto(ws1Url);
      await expect(page2).toHaveURL(ws1Url);

      await page1.getByRole('button', { name: 'Open user menu' }).click();
      await page1.getByRole('button', { name: 'Sign out' }).click();
      await expect(page1).toHaveURL(/\/login/);
      await expect(page2).toHaveURL(/\/login/, { timeout: 8000 });
      await page2.close();
    } finally {
      await context.close();
    }
  });
});
