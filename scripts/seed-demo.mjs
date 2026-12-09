import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const requireFromBackend = createRequire(path.join(backendDir, 'package.json'));

const argon2 = requireFromBackend('argon2');
const Y = requireFromBackend('yjs');
const { PrismaPg } = requireFromBackend('@prisma/adapter-pg');

const generatedClientPath = path.join(backendDir, 'dist/generated/prisma/client.js');
if (!fs.existsSync(generatedClientPath)) {
  throw new Error(
    'Compiled Prisma client not found at backend/dist/generated/prisma/client.js. Run `cd backend && npm run build` first.',
  );
}
const { PrismaClient } = requireFromBackend(generatedClientPath);

const DEMO_WORKSPACE_SLUG = 'product-engineering-demo';
const DEMO_PASSWORD = 'SyncSpaceDemo1!'; // Local-only fictional demonstration credential.

function resolveConnectionString() {
  const useTestDb = process.argv.includes('--test');
  if (useTestDb && process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL;
  }
  if (!useTestDb && (process.env.DEMO_DATABASE_URL || process.env.DATABASE_URL)) {
    return process.env.DEMO_DATABASE_URL || process.env.DATABASE_URL;
  }

  const dotenvPath = path.join(backendDir, '.env');
  let url = '';
  if (fs.existsSync(dotenvPath)) {
    for (const line of fs.readFileSync(dotenvPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('DATABASE_URL=')) {
        url = trimmed.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
        break;
      }
    }
  }
  if (!url) {
    url = 'postgresql://syncspace:syncspace_local_dev@localhost:5432/syncspace_dev?schema=public';
  }
  return useTestDb ? url.replace(/syncspace_dev\b/, 'syncspace_test') : url;
}

function buildYjsDocBuffer(sections) {
  const yDoc = new Y.Doc();
  const fragment = yDoc.getXmlFragment('default');
  const plainChunks = [];

  for (const section of sections) {
    if (section.heading) {
      const h = new Y.XmlElement('heading');
      h.setAttribute('level', String(section.level ?? 2));
      h.insert(0, [new Y.XmlText(section.heading)]);
      fragment.insert(fragment.length, [h]);
      plainChunks.push(section.heading);
    }
    for (const para of section.paragraphs ?? []) {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(para)]);
      fragment.insert(fragment.length, [p]);
      plainChunks.push(para);
    }
  }

  return {
    yjsState: Buffer.from(Y.encodeStateAsUpdate(yDoc)),
    plainText: plainChunks.join('\n'),
  };
}

function assertSafeDemoTarget(connectionString) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run demo seed when NODE_ENV=production.');
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('Refusing to run demo seed: invalid DATABASE_URL / DEMO_DATABASE_URL.');
  }

  const host = (parsed.hostname || '').toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  const isLoopbackHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  const isStandardLocalDb = dbName === 'syncspace_dev' || dbName === 'syncspace_test';

  if (dbName.includes('prod')) {
    throw new Error(
      `Refusing to seed demonstration accounts into production-named database "${dbName}".`,
    );
  }

  if (!isLoopbackHost || !isStandardLocalDb) {
    const allowFlag = process.argv.includes('--allow-nonlocal-demo');
    const confirmEnv = process.env.CONFIRM_DEMO_SEED === 'yes';
    if (!allowFlag || !confirmEnv) {
      throw new Error(
        `Refusing unsafe demo seed target (${host}/${dbName}). Only localhost syncspace_dev/syncspace_test are permitted by default; pass both --allow-nonlocal-demo and CONFIRM_DEMO_SEED=yes to override intentionally.`,
      );
    }
  }
}

async function main() {
  const resetDemo = process.argv.includes('--reset');
  const connectionString = resolveConnectionString();
  assertSafeDemoTarget(connectionString);
  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });

  try {
    await prisma.$connect();

    const demoUsersSpec = [
      {
        email: 'owner@syncspace.demo',
        name: 'Alex Rivera',
        avatarColor: '#2563eb',
        role: 'OWNER',
      },
      {
        email: 'admin@syncspace.demo',
        name: 'Maya Patel',
        avatarColor: '#7c3aed',
        role: 'ADMIN',
      },
      {
        email: 'editor@syncspace.demo',
        name: 'Jordan Kim',
        avatarColor: '#059669',
        role: 'EDITOR',
      },
      {
        email: 'viewer@syncspace.demo',
        name: 'Sam Brooks',
        avatarColor: '#d97706',
        role: 'VIEWER',
      },
    ];

    const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
    const users = {};
    for (const spec of demoUsersSpec) {
      const user = await prisma.user.upsert({
        where: { email: spec.email },
        update: { name: spec.name, avatarColor: spec.avatarColor },
        create: {
          email: spec.email,
          name: spec.name,
          passwordHash,
          avatarColor: spec.avatarColor,
        },
        select: { id: true, email: true, name: true, avatarColor: true },
      });
      users[spec.role] = user;
    }

    const existing = await prisma.workspace.findUnique({
      where: { slug: DEMO_WORKSPACE_SLUG },
      select: { id: true, name: true, slug: true },
    });

    if (existing && !resetDemo) {
      for (const spec of demoUsersSpec) {
        await prisma.workspaceMember.upsert({
          where: {
            workspaceId_userId: { workspaceId: existing.id, userId: users[spec.role].id },
          },
          update: { role: spec.role },
          create: {
            workspaceId: existing.id,
            userId: users[spec.role].id,
            role: spec.role,
          },
        });
      }
      console.log(
        JSON.stringify(
          {
            status: 'already-seeded',
            workspaceId: existing.id,
            workspaceName: existing.name,
            slug: existing.slug,
            demoAccounts: demoUsersSpec.map((u) => ({
              email: u.email,
              role: u.role,
              password: DEMO_PASSWORD,
            })),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (existing && resetDemo) {
      await prisma.workspace.delete({ where: { id: existing.id } });
    }

    const result = await prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: {
          name: 'Product Engineering Team',
          slug: DEMO_WORKSPACE_SLUG,
          description:
            'Demonstration multi-tenant workspace showcasing CRDT docs, Kanban task workflows, and live team activity.',
          ownerId: users.OWNER.id,
        },
      });

      for (const spec of demoUsersSpec) {
        await tx.workspaceMember.create({
          data: {
            workspaceId: workspace.id,
            userId: users[spec.role].id,
            role: spec.role,
          },
        });
      }

      const handbookState = buildYjsDocBuffer([
        {
          heading: 'Engineering Handbook (Demo)',
          level: 1,
          paragraphs: [
            'Welcome to the Product Engineering Team demonstration workspace in SyncSpace. Edits synchronize across browsers using Yjs CRDT deltas persisted to PostgreSQL prior to acknowledgment.',
          ],
        },
        {
          heading: 'Collaboration & Durability Contract',
          level: 2,
          paragraphs: [
            'Active document rooms validate workspace membership live on join and commit, group concurrent deltas inside bounded 2 ms / 64-update database transactions, and increment document generation epochs during version restoration.',
          ],
        },
      ]);

      const handbookV1 = buildYjsDocBuffer([
        {
          heading: 'Engineering Handbook (Demo)',
          level: 1,
          paragraphs: ['Initial engineering onboarding baseline prior to Q4 durability notes.'],
        },
      ]);

      const apiDocState = buildYjsDocBuffer([
        {
          heading: 'API Architecture Notes',
          level: 1,
          paragraphs: [
            'NestJS 11 REST endpoints live under /api/v1 with strict ValidationPipe DTO whitelisting, Argon2id credentials, and SHA-256 rotating refresh token families.',
          ],
        },
        {
          heading: 'Search & Indexing Pipeline',
          level: 2,
          paragraphs: [
            'Stored generated search_vector columns maintain weighted title and body lexemes with GIN indexes plus conditional pg_trgm fallback for typo tolerance.',
          ],
        },
      ]);

      const roadmapDocState = buildYjsDocBuffer([
        {
          heading: 'Product Roadmap',
          level: 1,
          paragraphs: [
            'Q4 priorities: CRDT group-commit batching, staged full-text search performance, route-based code splitting, and container hardening verification.',
          ],
        },
      ]);

      const sprintDocState = buildYjsDocBuffer([
        {
          heading: 'Sprint Planning Notes',
          level: 1,
          paragraphs: [
            'Focus areas for the current sprint include Kanban column locking verification, WCAG modal focus restoration, and fresh-clone reproducibility checks.',
          ],
        },
      ]);

      const checklistDocState = buildYjsDocBuffer([
        {
          heading: 'Release Checklist',
          level: 1,
          paragraphs: [
            'Verify 0 lint warnings, green unit and live PostgreSQL/Redis integration suites, twice-consecutive Playwright E2E runs, and clean git working tree before release tagging.',
          ],
        },
      ]);

      const handbook = await tx.document.create({
        data: {
          workspaceId: workspace.id,
          createdById: users.OWNER.id,
          updatedById: users.ADMIN.id,
          title: 'Engineering Handbook',
          yjsState: handbookState.yjsState,
          plainText: handbookState.plainText,
        },
      });

      const apiArchitecture = await tx.document.create({
        data: {
          workspaceId: workspace.id,
          parentId: handbook.id,
          createdById: users.ADMIN.id,
          updatedById: users.EDITOR.id,
          title: 'API Architecture',
          yjsState: apiDocState.yjsState,
          plainText: apiDocState.plainText,
        },
      });

      await tx.document.create({
        data: {
          workspaceId: workspace.id,
          parentId: handbook.id,
          createdById: users.OWNER.id,
          updatedById: users.OWNER.id,
          title: 'Release Checklist',
          yjsState: checklistDocState.yjsState,
          plainText: checklistDocState.plainText,
        },
      });

      await tx.document.create({
        data: {
          workspaceId: workspace.id,
          createdById: users.OWNER.id,
          updatedById: users.OWNER.id,
          title: 'Product Roadmap',
          yjsState: roadmapDocState.yjsState,
          plainText: roadmapDocState.plainText,
        },
      });

      await tx.document.create({
        data: {
          workspaceId: workspace.id,
          createdById: users.EDITOR.id,
          updatedById: users.EDITOR.id,
          title: 'Sprint Planning',
          yjsState: sprintDocState.yjsState,
          plainText: sprintDocState.plainText,
        },
      });

      await tx.documentVersion.createMany({
        data: [
          {
            documentId: handbook.id,
            createdById: users.OWNER.id,
            versionNumber: 1,
            label: 'Initial onboarding draft',
            yjsSnapshot: handbookV1.yjsState,
            plainText: handbookV1.plainText,
          },
          {
            documentId: handbook.id,
            createdById: users.ADMIN.id,
            versionNumber: 2,
            label: 'Added durability & batching notes',
            yjsSnapshot: handbookState.yjsState,
            plainText: handbookState.plainText,
          },
        ],
      });

      const board = await tx.board.create({
        data: {
          workspaceId: workspace.id,
          createdById: users.OWNER.id,
          name: 'Q4 Platform Delivery',
          description: 'Core real-time collaboration, performance, and release readiness tasks.',
        },
      });

      const columnNames = ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'];
      const columns = {};
      for (let i = 0; i < columnNames.length; i += 1) {
        const col = await tx.boardColumn.create({
          data: {
            boardId: board.id,
            name: columnNames[i],
            position: (i + 1) * 1024,
          },
        });
        columns[columnNames[i]] = col;
      }

      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const taskSpecs = [
        {
          col: 'Backlog',
          pos: 1024,
          title: 'Evaluate multi-region Redis Pub/Sub adapter',
          description: 'Benchmark sticky document affinity vs @socket.io/redis-adapter latency.',
          priority: 'LOW',
          labels: ['architecture', 'scaling'],
          assigneeId: users.ADMIN.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now + 14 * dayMs),
        },
        {
          col: 'Backlog',
          pos: 2048,
          title: 'Design inline selection-anchored comment model',
          description: 'Research Yjs RelativePosition anchors to prevent drift across concurrent edits.',
          priority: 'NONE',
          labels: ['editor'],
          assigneeId: null,
          createdById: users.EDITOR.id,
          dueDate: null,
        },
        {
          col: 'To Do',
          pos: 1024,
          title: 'Publish container verification runbook',
          description: 'Document proxy CA requirements and Linux CI runner docker-build checks.',
          priority: 'MEDIUM',
          labels: ['docker', 'docs'],
          assigneeId: users.EDITOR.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now + 4 * dayMs),
        },
        {
          col: 'To Do',
          pos: 2048,
          title: 'Verify responsive layout at 360px mobile viewport',
          description: 'Audit horizontal overflow on landing page, Kanban board, and workspace settings.',
          priority: 'HIGH',
          labels: ['a11y', 'frontend'],
          assigneeId: users.ADMIN.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now + 2 * dayMs),
        },
        {
          col: 'In Progress',
          pos: 1024,
          title: 'Tighten micro-batch persistence telemetry',
          description: 'Confirm batch window metrics (2 ms / 64 updates) keep 100% CRDT convergence under load.',
          priority: 'URGENT',
          labels: ['crdt', 'performance'],
          assigneeId: users.OWNER.id,
          createdById: users.ADMIN.id,
          dueDate: new Date(now + 1 * dayMs),
        },
        {
          col: 'In Progress',
          pos: 2048,
          title: 'Capture release screenshots and walkthrough',
          description: 'Generate clean 1440x900 assets from the seeded demonstration workspace.',
          priority: 'MEDIUM',
          labels: ['release'],
          assigneeId: users.EDITOR.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now + 3 * dayMs),
        },
        {
          col: 'In Review',
          pos: 1024,
          title: 'Review stored generated search_vector migration',
          description: 'Confirm GIN bitmap scans and immediate post-Yjs-edit search freshness.',
          priority: 'HIGH',
          labels: ['postgres', 'search'],
          assigneeId: users.ADMIN.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now + 1 * dayMs),
        },
        {
          col: 'Done',
          pos: 1024,
          title: 'Enforce sorted column FOR UPDATE task locks',
          description: 'Prevent AB/BA move deadlocks and detect stale expectedVersion edits via 409 Conflict.',
          priority: 'HIGH',
          labels: ['concurrency', 'kanban'],
          assigneeId: users.OWNER.id,
          createdById: users.OWNER.id,
          dueDate: new Date(now - 2 * dayMs),
          completedAt: new Date(now - 1 * dayMs),
        },
      ];

      const createdTasks = [];
      for (const t of taskSpecs) {
        const task = await tx.task.create({
          data: {
            workspaceId: workspace.id,
            boardId: board.id,
            columnId: columns[t.col].id,
            title: t.title,
            description: t.description,
            priority: t.priority,
            labels: t.labels,
            position: t.pos,
            dueDate: t.dueDate,
            completedAt: t.completedAt ?? null,
            assigneeId: t.assigneeId,
            createdById: t.createdById,
          },
        });
        createdTasks.push(task);
      }

      const activeTask = createdTasks[4]; // In Progress URGENT task
      const rootComment = await tx.comment.create({
        data: {
          workspaceId: workspace.id,
          taskId: activeTask.id,
          authorId: users.ADMIN.id,
          body: `Hey @[${users.OWNER.name}](${users.OWNER.id}), can you double-check the 50-editor p95 metrics before we freeze Phase 5?`,
          mentionedUserIds: [users.OWNER.id],
        },
      });

      await tx.comment.create({
        data: {
          workspaceId: workspace.id,
          taskId: activeTask.id,
          authorId: users.OWNER.id,
          parentId: rootComment.id,
          body: 'Confirmed: DB transactions dropped 90.4% and server p50 ack is 33.63 ms.',
        },
      });

      await tx.comment.create({
        data: {
          workspaceId: workspace.id,
          documentId: handbook.id,
          authorId: users.EDITOR.id,
          body: `Updated the architecture notes with @[${users.ADMIN.name}](${users.ADMIN.id}) and saved version 2.`,
          mentionedUserIds: [users.ADMIN.id],
        },
      });

      await tx.notification.createMany({
        data: [
          {
            userId: users.OWNER.id,
            workspaceId: workspace.id,
            actorId: users.ADMIN.id,
            type: 'MENTION',
            title: 'Maya Patel mentioned you',
            message: `Mentioned you on "${activeTask.title}"`,
            entityType: 'task',
            entityId: activeTask.id,
            dedupeKey: `demo-mention-${workspace.id}-${activeTask.id}`,
            metadata: { boardId: board.id, taskId: activeTask.id },
          },
          {
            userId: users.OWNER.id,
            workspaceId: workspace.id,
            actorId: users.ADMIN.id,
            type: 'TASK_ASSIGNED',
            title: 'Assigned demo task',
            message: `Assigned "${activeTask.title}" to you`,
            entityType: 'task',
            entityId: activeTask.id,
            dedupeKey: `demo-assign-${workspace.id}-${activeTask.id}`,
            metadata: { boardId: board.id, taskId: activeTask.id },
          },
        ],
        skipDuplicates: true,
      });

      await tx.activityLog.createMany({
        data: [
          {
            workspaceId: workspace.id,
            actorId: users.OWNER.id,
            action: 'workspace.created',
            entityType: 'workspace',
            entityId: workspace.id,
            metadata: { name: workspace.name },
          },
          {
            workspaceId: workspace.id,
            actorId: users.OWNER.id,
            action: 'document.created',
            entityType: 'document',
            entityId: handbook.id,
            metadata: { title: handbook.title },
          },
          {
            workspaceId: workspace.id,
            actorId: users.ADMIN.id,
            action: 'document.created',
            entityType: 'document',
            entityId: apiArchitecture.id,
            metadata: { title: apiArchitecture.title },
          },
          {
            workspaceId: workspace.id,
            actorId: users.OWNER.id,
            action: 'board.created',
            entityType: 'board',
            entityId: board.id,
            metadata: { name: board.name },
          },
          {
            workspaceId: workspace.id,
            actorId: users.OWNER.id,
            action: 'task.moved',
            entityType: 'task',
            entityId: createdTasks[7].id,
            metadata: { title: createdTasks[7].title, toColumn: 'Done' },
          },
        ],
      });

      return { workspace, handbook, board, taskCount: createdTasks.length };
    });

    console.log(
      JSON.stringify(
        {
          status: 'seeded',
          workspaceId: result.workspace.id,
          workspaceName: result.workspace.name,
          slug: result.workspace.slug,
          handbookId: result.handbook.id,
          boardId: result.board.id,
          taskCount: result.taskCount,
          demoAccounts: demoUsersSpec.map((u) => ({
            email: u.email,
            role: u.role,
            password: DEMO_PASSWORD,
          })),
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
