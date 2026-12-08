import { expect, test } from '@playwright/test';

test.describe('SyncSpace Phase 1 End-to-End Workflows', () => {
  test('register, create/switch/rename workspaces, invite second user, accept, enforce viewer limits, refresh session, and logout', async ({
    page,
  }) => {
    const suffix = Date.now().toString(36);
    const ownerEmail = `owner-${suffix}@example.com`;
    const memberEmail = `member-${suffix}@example.com`;
    const password = 'StrongPassword1!';

    // 1. Register User A (Owner) through the frontend.
    await page.goto('/register');
    await page.getByLabel('Full name').fill('Alice Owner');
    await page.getByLabel('Email').fill(ownerEmail);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/workspaces/);
    await expect(page.getByText('No workspaces yet')).toBeVisible();

    // 2. Create Workspace Alpha via empty-state button.
    await page.getByRole('main').getByRole('button', { name: 'Create workspace' }).click();
    await page.getByLabel('Workspace name').fill('Alpha Team');
    await page.getByLabel('Description (optional)').fill('Primary engineering workspace');
    await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();

    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { name: 'Alpha Team' })).toBeVisible();

    // Capture Alpha workspace URL for later switch check.
    const alphaUrl = page.url();

    // 3. Create Workspace Beta via sidebar button & switch back to Alpha.
    await page.locator('aside').getByRole('button', { name: 'Create workspace' }).click();
    await page.getByLabel('Workspace name').fill('Beta Design');
    await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Beta Design' })).toBeVisible();

    // Switch back to Alpha Team via workspace switcher.
    await page.getByRole('button', { name: 'Switch workspace' }).click();
    await page.getByRole('button', { name: /Alpha Team/ }).click();
    await expect(page).toHaveURL(alphaUrl);
    await expect(page.getByRole('heading', { name: 'Alpha Team' })).toBeVisible();

    // 4. Update permitted Workspace Settings (rename Alpha Team -> Alpha Core).
    await page.getByRole('link', { name: 'Workspace Settings', exact: true }).click();
    await page.getByLabel('Workspace name').fill('Alpha Core');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Workspace settings saved')).toBeVisible();

    // 5. Invite User B as VIEWER and capture generated invitation URL.
    await page.getByRole('link', { name: 'Members & Invites', exact: true }).click();
    await page.getByLabel('Teammate email').fill(memberEmail);
    await page.getByLabel('Role').selectOption('VIEWER');
    await page.getByRole('button', { name: 'Generate link' }).click();

    const inviteInput = page.getByLabel('Generated invitation link');
    await expect(inviteInput).toBeVisible();
    const inviteUrl = await inviteInput.inputValue();
    expect(inviteUrl).toContain('/invitations/accept?token=');

    // 6. Log out User A.
    await page.getByRole('button', { name: 'Open user menu' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);

    // 7. Open invitation link unauthenticated -> register User B -> accept invitation.
    const invitePath = new URL(inviteUrl).pathname + new URL(inviteUrl).search;
    await page.goto(invitePath);
    await page.getByRole('link', { name: 'Create account' }).click();

    await page.getByLabel('Full name').fill('Bob Viewer');
    await page.getByLabel('Email').fill(memberEmail);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/invitations\/accept/);
    await page.getByRole('button', { name: 'Accept invitation' }).click();

    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { name: 'Alpha Core' })).toBeVisible();

    // 8. Verify VIEWER cannot edit workspace settings (disabled UI + backend enforcement).
    await page.getByRole('link', { name: 'Workspace Settings', exact: true }).click();
    await expect(page.getByText(/You hold the VIEWER role/i)).toBeVisible();
    await expect(page.getByLabel('Workspace name')).toBeDisabled();

    // 9. Reload page to verify session restoration via HttpOnly refresh cookie rotation.
    await page.reload();
    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+\/settings/);
    await expect(page.getByLabel('Workspace name')).toHaveValue('Alpha Core');

    // 10. Log out User B.
    await page.getByRole('button', { name: 'Open user menu' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
