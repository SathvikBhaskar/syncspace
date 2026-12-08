import { expect, test, type Browser, type Page } from '@playwright/test';

async function registerAndCreateWorkspace(
  page: Page,
  name: string,
  email: string,
  workspaceName: string,
): Promise<string> {
  const password = 'StrongPassword1!';
  await page.goto('/register');
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/workspaces/);

  await page.getByRole('main').getByRole('button', { name: 'Create workspace' }).click();
  await page.getByLabel('Workspace name').fill(workspaceName);
  await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
  return page.url();
}

async function inviteAndAcceptInSecondContext(
  browser: Browser,
  ownerPage: Page,
  memberName: string,
  memberEmail: string,
  role: 'EDITOR' | 'VIEWER',
) {
  await ownerPage.getByRole('link', { name: 'Members & Invites', exact: true }).click();
  await ownerPage.getByLabel('Teammate email').fill(memberEmail);
  await ownerPage.getByLabel('Role').selectOption(role);
  await ownerPage.getByRole('button', { name: 'Generate link' }).click();

  const inviteInput = ownerPage.getByLabel('Generated invitation link');
  await expect(inviteInput).toBeVisible();
  const inviteUrl = await inviteInput.inputValue();
  const invitePath = new URL(inviteUrl).pathname + new URL(inviteUrl).search;

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await pageB.goto(invitePath);
  await pageB.getByRole('link', { name: 'Create account' }).click();
  await pageB.getByLabel('Full name').fill(memberName);
  await pageB.getByLabel('Email').fill(memberEmail);
  await pageB.getByLabel('Password', { exact: true }).fill('StrongPassword1!');
  await pageB.getByRole('button', { name: 'Create account' }).click();
  await expect(pageB).toHaveURL(/\/invitations\/accept/);
  await pageB.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(pageB).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);

  return { contextB, pageB };
}

test.describe('SyncSpace Phase 2 Multi-User Collaboration E2E', () => {
  test('supports nested document hierarchy, rename, move, archive, and restore', async ({ page }) => {
    const suffix = `${Date.now().toString(36)}-hier`;
    await registerAndCreateWorkspace(
      page,
      'Alice Hierarchy',
      `alice-${suffix}@example.com`,
      'Hierarchy WS',
    );

    // Create root document.
    await page.getByRole('button', { name: 'New document', exact: true }).click();
    await page.getByLabel('Document title').fill('Engineering Root');
    await page.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
    await expect(page).toHaveURL(/\/documents\/[0-9a-f-]+$/);
    await expect(page.getByText('Connected')).toBeVisible();

    // Create nested child document under Engineering Root.
    await page.getByRole('button', { name: 'Document actions for Engineering Root' }).click();
    await page.getByRole('button', { name: 'New sub-document' }).click();
    await page.getByRole('dialog').getByLabel('Document title').fill('RFC 001');
    await page.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
    await expect(page.getByRole('main').getByLabel('Document title')).toHaveValue('RFC 001');

    // Rename RFC 001 -> RFC 001 Revised.
    const titleInput = page.getByRole('main').getByLabel('Document title');
    await titleInput.fill('RFC 001 Revised');
    await titleInput.blur();
    await expect(page.getByText('Title updated')).toBeVisible();

    // Move RFC 001 Revised to root.
    await page.getByRole('button', { name: 'Document actions for RFC 001 Revised' }).click();
    await page.getByRole('button', { name: 'Move document' }).click();
    await page.getByRole('dialog').getByLabel('Destination parent').selectOption('');
    await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click();
    await expect(page.getByText('Moved "RFC 001 Revised"')).toBeVisible();

    // Archive and restore via sidebar menu.
    await page.getByRole('button', { name: 'Document actions for RFC 001 Revised' }).click();
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText('Document archived')).toBeVisible();

    await page.getByRole('button', { name: 'Show archived' }).click();
    await page.getByRole('button', { name: 'Document actions for RFC 001 Revised' }).click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByText('Document restored')).toBeVisible();
  });

  test('synchronizes simultaneous multi-user edits, shows live presence, and persists across reload', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-sync`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Alice Editor',
        `alice-${suffix}@example.com`,
        'Sync WS',
      );

      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Bob Editor',
        `bob-${suffix}@example.com`,
        'EDITOR',
      );

      try {
        // User A creates a shared document.
        await pageA.getByRole('button', { name: 'New document', exact: true }).click();
        await pageA.getByLabel('Document title').fill('Shared Spec');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
        await expect(pageA).toHaveURL(/\/documents\/[0-9a-f-]+$/);
        await expect(pageA.getByText('Connected')).toBeVisible();

        const docUrl = new URL(pageA.url()).pathname;

        // User B opens the exact same document.
        await pageB.goto(docUrl);
        await expect(pageB.getByText('Connected')).toBeVisible();

        // Presence avatars appear on both sides.
        await expect(pageA.getByTestId('collaborator-avatars').locator('> div')).toHaveCount(2);

        const editorA = pageA.locator('.ProseMirror');
        const editorB = pageB.locator('.ProseMirror');

        await editorA.click();
        await editorA.pressSequentially('Hello from Alice. ');
        await expect(editorB).toContainText('Hello from Alice.');

        await editorB.click();
        await editorB.press('End');
        await editorB.pressSequentially('Hello from Bob.');

        await expect(editorA).toContainText('Hello from Bob.');
        await expect(editorB).toContainText('Hello from Alice.');
        await expect(pageA.getByText('Saved')).toBeVisible();

        // Reload User A's page and verify durable PostgreSQL persistence.
        await pageA.reload();
        await expect(pageA.getByText('Connected')).toBeVisible();
        await expect(pageA.locator('.ProseMirror')).toContainText('Hello from Alice.');
        await expect(pageA.locator('.ProseMirror')).toContainText('Hello from Bob.');
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });

  test('recovers edits across temporary client disconnect and enforces live role downgrade to VIEWER', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-reconn`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Alice Owner',
        `alice-${suffix}@example.com`,
        'Reconnect WS',
      );

      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Bob Collaborator',
        `bob-${suffix}@example.com`,
        'EDITOR',
      );

      try {
        await pageA.getByRole('button', { name: 'New document', exact: true }).click();
        await pageA.getByLabel('Document title').fill('Offline Recovery Doc');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
        await expect(pageA.getByText('Connected')).toBeVisible();

        const docPath = new URL(pageA.url()).pathname;
        await pageB.goto(docPath);
        await expect(pageB.getByText('Connected')).toBeVisible({ timeout: 10_000 });

        // User B goes temporarily offline while both edit.
        await contextB.setOffline(true);
        await expect(pageB.getByText(/^(Offline|Reconnecting)$/)).toBeVisible();

        await pageA.locator('.ProseMirror').click();
        await pageA.locator('.ProseMirror').pressSequentially('OnlineEdit ');

        await pageB.locator('.ProseMirror').click();
        await pageB.locator('.ProseMirror').pressSequentially('OfflineEdit ');

        // User B comes back online -> resyncs and converges.
        await contextB.setOffline(false);
        await expect(pageB.getByText('Connected')).toBeVisible({ timeout: 15_000 });
        await expect(pageA.locator('.ProseMirror')).toContainText('OfflineEdit', { timeout: 15_000 });
        await expect(pageB.locator('.ProseMirror')).toContainText('OnlineEdit', { timeout: 15_000 });

        // Live role downgrade: Owner downgrades Bob to VIEWER in a separate tab/navigation.
        await pageA.getByRole('link', { name: 'Members & Invites', exact: true }).click();
        await pageA
          .getByLabel(`Change role for bob-${suffix}@example.com`)
          .selectOption('VIEWER');
        await expect(pageA.getByText('Updated role to VIEWER')).toBeVisible();

        // User B immediately transitions to read-only mode without reloading.
        await expect(pageB.getByText(/Read-only mode \(VIEWER\)/i)).toBeVisible({
          timeout: 10_000,
        });
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });

  test('saves named version snapshot and synchronizes version restoration across active editors', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-ver`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Alice Version',
        `alice-${suffix}@example.com`,
        'Version WS',
      );

      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Bob Version',
        `bob-${suffix}@example.com`,
        'EDITOR',
      );

      try {
        await pageA.getByRole('button', { name: 'New document', exact: true }).click();
        await pageA.getByLabel('Document title').fill('Versioned Doc');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
        await expect(pageA.getByText('Connected')).toBeVisible();

        const docPath = new URL(pageA.url()).pathname;
        await pageB.goto(docPath);
        await expect(pageB.getByText('Connected')).toBeVisible({ timeout: 10_000 });

        // Type v1 content and wait for Saved.
        await pageA.locator('.ProseMirror').click();
        await pageA.locator('.ProseMirror').pressSequentially('Snapshot V1 Content');
        await expect(pageA.getByText('Saved')).toBeVisible();
        await expect(pageB.locator('.ProseMirror')).toContainText('Snapshot V1 Content');

        // Save named snapshot v1.
        await pageA.getByRole('button', { name: 'History' }).click();
        await pageA.getByLabel('Save named snapshot').fill('Clean V1');
        await pageA.getByRole('button', { name: 'Save snapshot' }).click();
        await expect(pageA.getByText(/v1 — Clean V1/)).toBeVisible();

        // Close drawer, add extra text.
        await pageA.getByRole('button', { name: 'Close version history' }).click();
        await pageA.locator('.ProseMirror').click();
        await pageA.locator('.ProseMirror').press('End');
        await pageA.locator('.ProseMirror').pressSequentially(' EXTRA_UNWANTED');
        await expect(pageB.locator('.ProseMirror')).toContainText('EXTRA_UNWANTED');

        // Restore v1 -> both A and B lose EXTRA_UNWANTED and preserve Snapshot V1 Content.
        await pageA.getByRole('button', { name: 'History' }).click();
        await pageA.getByRole('button', { name: 'Restore v1' }).click();
        await pageA.getByRole('dialog').getByRole('button', { name: 'Restore version' }).click();

        await expect(pageA.locator('.ProseMirror')).toContainText('Snapshot V1 Content');
        await expect(pageA.locator('.ProseMirror')).not.toContainText('EXTRA_UNWANTED');
        await expect(pageB.locator('.ProseMirror')).toContainText('Snapshot V1 Content');
        await expect(pageB.locator('.ProseMirror')).not.toContainText('EXTRA_UNWANTED');
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });
});
