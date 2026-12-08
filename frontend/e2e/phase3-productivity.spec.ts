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

test.describe('SyncSpace Phase 3 Productivity E2E', () => {
  test('creates board, adds columns/tasks, moves task live across browsers, and persists across reload', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-kb`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Alice Kanban',
        `alice-${suffix}@example.com`,
        'Kanban WS',
      );
      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Bob Kanban',
        `bob-${suffix}@example.com`,
        'EDITOR',
      );

      try {
        await pageA.getByRole('link', { name: 'Boards', exact: true }).click();
        await pageA.getByRole('button', { name: 'New board' }).click();
        await pageA.getByLabel('Board name').fill('Launch Sprint');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create board' }).click();
        await pageA.getByRole('link', { name: 'Launch Sprint' }).click();
        await expect(pageA).toHaveURL(/\/boards\/[0-9a-f-]+$/);

        const boardPath = new URL(pageA.url()).pathname;
        await pageB.goto(boardPath);
        await expect(pageB.getByRole('heading', { name: 'Launch Sprint' })).toBeVisible();

        // Add custom column QA
        await pageA.getByRole('button', { name: 'Add column' }).click();
        await pageA.getByLabel('Column name').fill('QA Ready');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create column' }).click();
        await expect(pageB.getByTestId('kanban-column-QA Ready')).toBeVisible();

        // Create task in Backlog and verify live appearance in pageB
        await pageA.getByLabel('Add task to Backlog').click();
        await pageA.getByLabel('New task title in Backlog').fill('Ship OAuth Fix');
        await pageA.getByRole('button', { name: 'Add task', exact: true }).click();
        await expect(
          pageB.getByTestId('kanban-column-Backlog').getByText('Ship OAuth Fix'),
        ).toBeVisible();

        // Move task to In Progress via accessible move selector -> appears live in pageB
        await pageA.getByLabel('Move task Ship OAuth Fix').selectOption({ label: 'In Progress' });
        await expect(
          pageB.getByTestId('kanban-column-In Progress').getByText('Ship OAuth Fix'),
        ).toBeVisible();

        // Reload pageB and verify persistence
        await pageB.reload();
        await expect(
          pageB.getByTestId('kanban-column-In Progress').getByText('Ship OAuth Fix'),
        ).toBeVisible();
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });

  test('delivers live task assignment & mention notifications, threaded replies, and read-state persistence', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-notif`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Alice Notif',
        `alice-${suffix}@example.com`,
        'Notif WS',
      );
      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Bob Mention',
        `bob-${suffix}@example.com`,
        'EDITOR',
      );

      try {
        await pageA.getByRole('link', { name: 'Boards', exact: true }).click();
        await pageA.getByRole('button', { name: 'New board' }).click();
        await pageA.getByLabel('Board name').fill('Notify Board');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create board' }).click();
        await pageA.getByRole('link', { name: 'Notify Board' }).click();

        await pageA.getByLabel('Add task to To Do').click();
        await pageA.getByLabel('New task title in To Do').fill('Review Migration');
        await pageA.getByRole('button', { name: 'Add task', exact: true }).click();

        // Open task drawer, assign to Bob Mention -> live badge appears on pageB
        await pageA.getByRole('button', { name: 'Review Migration', exact: true }).click();
        await pageA.getByLabel('Task assignee').selectOption({ label: 'Bob Mention (EDITOR)' });
        await pageA.getByRole('button', { name: 'Save task details' }).click();

        await expect(pageB.getByTestId('notification-unread-badge')).toBeVisible();

        // Mention Bob in task comments via @ autocomplete
        const commentBox = pageA.getByLabel('Add comment');
        await commentBox.fill('Please verify @Bob');
        await pageA.getByRole('listbox', { name: 'Mention workspace member' }).getByRole('button').first().click();
        await pageA.getByRole('button', { name: 'Post comment' }).click();
        await expect(pageA.getByText('@Bob Mention')).toBeVisible();

        // Bob opens notification bell -> navigates directly to task -> replies -> marks notifications read & reloads
        await pageB.getByTestId('notification-bell-button').click();
        await expect(pageB.getByText('Alice Notif mentioned you')).toBeVisible();
        await pageB.getByRole('button', { name: /^Alice Notif mentioned you/ }).click();

        await expect(pageB.getByRole('dialog', { name: 'Task details' })).toBeVisible();
        await pageB.getByRole('button', { name: 'Reply' }).first().click();
        await pageB.getByLabel('Reply to comment').fill('Verified cleanly!');
        await pageB.getByRole('dialog', { name: 'Task details' }).getByRole('button', { name: 'Reply', exact: true }).click();
        await expect(pageB.getByText('Verified cleanly!')).toBeVisible();
        await pageB.getByLabel('Close task details').click();

        await pageB.getByTestId('notification-bell-button').click();
        await pageB.getByRole('button', { name: 'Mark all read' }).click();
        await expect(pageB.getByTestId('notification-unread-badge')).toHaveCount(0);

        await pageB.reload();
        await expect(pageB.getByTestId('notification-unread-badge')).toHaveCount(0);
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });

  test('finds recently edited collaborative documents and tasks via Ctrl+K search and records activity history', async ({
    page,
  }) => {
    const suffix = `${Date.now().toString(36)}-srch`;
    await registerAndCreateWorkspace(
      page,
      'Alice Search',
      `alice-${suffix}@example.com`,
      'Search WS',
    );

    // Create and collaboratively edit a document
    await page.getByRole('button', { name: 'New document', exact: true }).click();
    await page.getByLabel('Document title').fill('Searchable Runbook');
    await page.getByRole('dialog').getByRole('button', { name: 'Create document' }).click();
    await expect(page.getByText('Connected')).toBeVisible();

    const searchToken = `QuasarPhrase${suffix}`;
    await page.locator('.ProseMirror').click();
    await page.locator('.ProseMirror').pressSequentially(`Runbook contains ${searchToken}`);
    await expect(page.getByText('Saved')).toBeVisible();

    // Create a board & task
    await page.getByRole('link', { name: 'Boards', exact: true }).click();
    await page.getByRole('button', { name: 'New board' }).click();
    await page.getByLabel('Board name').fill('Ops Board');
    await page.getByRole('dialog').getByRole('button', { name: 'Create board' }).click();
    await page.getByRole('link', { name: 'Ops Board' }).click();
    await page.getByLabel('Add task to Backlog').click();
    await page.getByLabel('New task title in Backlog').fill(`Fix ${searchToken} Alert`);
    await page.getByRole('button', { name: 'Add task', exact: true }).click();

    // Global Ctrl+K search finds BOTH the freshly edited document and the task
    await page.keyboard.press('Control+k');
    const searchDialog = page.getByRole('dialog', { name: 'Global workspace search' });
    await expect(searchDialog).toBeVisible();
    await searchDialog.getByPlaceholder('Search documents, boards, tasks...').fill(searchToken);

    await expect(searchDialog.getByRole('button', { name: /Searchable Runbook/ })).toBeVisible();
    await expect(searchDialog.getByRole('button', { name: new RegExp(`Fix ${searchToken} Alert`) })).toBeVisible();

    // Navigate directly from search result into document
    await searchDialog.getByRole('button', { name: /Searchable Runbook/ }).click();
    await expect(page).toHaveURL(/\/documents\/[0-9a-f-]+$/);
    await expect(page.locator('.ProseMirror')).toContainText(searchToken);

    // Verify genuine dashboard and activity feed
    await page.getByRole('link', { name: 'Activity', exact: true }).click();
    await expect(page.getByText('task.created', { exact: true })).toBeVisible();
    await expect(page.getByText('document.created', { exact: true })).toBeVisible();
  });

  test('enforces VIEWER read-only Kanban controls and revokes board access when removed', async ({
    browser,
  }) => {
    const suffix = `${Date.now().toString(36)}-vwr`;
    const contextA = await browser.newContext();
    const pageA = await contextA.newPage();

    try {
      await registerAndCreateWorkspace(
        pageA,
        'Owner Rbac',
        `owner-${suffix}@example.com`,
        'RBAC Board WS',
      );
      const { contextB, pageB } = await inviteAndAcceptInSecondContext(
        browser,
        pageA,
        'Viewer Rbac',
        `viewer-${suffix}@example.com`,
        'VIEWER',
      );

      try {
        await pageA.getByRole('link', { name: 'Boards', exact: true }).click();
        await pageA.getByRole('button', { name: 'New board' }).click();
        await pageA.getByLabel('Board name').fill('Locked Board');
        await pageA.getByRole('dialog').getByRole('button', { name: 'Create board' }).click();
        await pageA.getByRole('link', { name: 'Locked Board' }).click();
        const boardPath = new URL(pageA.url()).pathname;

        await pageB.goto(boardPath);
        await expect(pageB.getByText(/Read-only mode \(VIEWER\)/)).toBeVisible();
        await expect(pageB.getByRole('button', { name: 'Add column' })).toHaveCount(0);

        // Remove viewer from workspace while viewer has board open -> redirected immediately
        await pageA.getByRole('link', { name: 'Members & Invites', exact: true }).click();
        await pageA.getByRole('button', { name: `Remove viewer-${suffix}@example.com` }).click();
        await pageA.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();

        await expect(pageB).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
      } finally {
        await contextB.close();
      }
    } finally {
      await contextA.close();
    }
  });
});
