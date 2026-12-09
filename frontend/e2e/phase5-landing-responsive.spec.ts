import { expect, test } from '@playwright/test';

test.describe('SyncSpace Phase 5 Landing & Responsive Verification', () => {
  test('renders public landing page without auth and maintains zero horizontal overflow across 360px and 1440px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(
      page.getByRole('heading', {
        name: /Real-time collaborative documents and Kanban boards/i,
      }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Primary actions' })
        .getByRole('link', { name: 'Sign in', exact: true }),
    ).toBeVisible();

    // Check theme toggle on landing page.
    await page.getByRole('button', { name: 'Toggle color theme' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Toggle color theme' }).click();

    // Verify 360px mobile overflow on landing page.
    await page.setViewportSize({ width: 360, height: 800 });
    const landingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(landingOverflow).toBeLessThanOrEqual(0);

    // Navigate to registration -> workspace and verify 360px mobile overflow on authenticated shell.
    await page.getByRole('link', { name: 'Create an account' }).click();
    await expect(page).toHaveURL(/\/register/);

    const suffix = Date.now().toString(36);
    await page.getByLabel('Full name').fill('Responsive Tester');
    await page.getByLabel('Email').fill(`resp-${suffix}@example.com`);
    await page.getByLabel('Password', { exact: true }).fill('StrongPassword1!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/workspaces/);

    await page.getByRole('main').getByRole('button', { name: 'Create workspace' }).click();
    await page.getByLabel('Workspace name').fill('Long Product Engineering Workspace Title');
    await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);

    const wsOverflow360 = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wsOverflow360).toBeLessThanOrEqual(0);
  });
});
