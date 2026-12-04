import process from "node:process";
import { PrismaService } from "@corely/data";
import { DEMO_IDS, WORKSPACE_NAME, OPENING_FLOAT_CENTS, DEMO_CATALOG_ITEMS } from "./fixtures";
import { parseArgs, loadEnvFile, getDemoCredentials } from "./input";
import { ensureTenantUserWorkspace } from "./identity";
import { seedEntitlements, seedStaff, seedCash } from "./operations";
import { seedCatalog } from "./catalog";
import { seedRestaurant } from "./restaurant-orders";

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  loadEnvFile(args);

  const { ownerEmail, sharedPassword } = getDemoCredentials(args);
  const prisma = new PrismaService();

  try {
    const { tenantId, userId, demoAuthUsers } = await ensureTenantUserWorkspace(
      prisma,
      ownerEmail,
      sharedPassword
    );

    await seedEntitlements(prisma, tenantId, userId);
    await seedStaff(prisma, tenantId);
    await seedCash(prisma, tenantId, userId);
    await seedCatalog(prisma, tenantId);
    await seedRestaurant(prisma, tenantId, userId);

    process.stdout.write(
      `${JSON.stringify(
        {
          tenantId,
          workspaceId: DEMO_IDS.workspaceId,
          workspaceName: WORKSPACE_NAME,
          surfaceId: "pos",
          verticalId: "restaurant",
          email: ownerEmail,
          password: sharedPassword,
          users: demoAuthUsers.map((demoUser) => ({
            name: demoUser.displayName,
            email: demoUser.email,
            tenantRole: demoUser.tenantRoleSystemKey,
            workspaceRole: demoUser.workspaceRole,
            password: sharedPassword,
          })),
          loginUrl: process.env.CORELY_LOCAL_POS_URL
            ? `${process.env.CORELY_LOCAL_POS_URL.replace(/\/$/, "")}/auth/login`
            : "http://pos.localhost:8080/auth/login",
          floorPlanUrl: process.env.CORELY_LOCAL_POS_URL
            ? `${process.env.CORELY_LOCAL_POS_URL.replace(/\/$/, "")}/restaurant/floor-plan`
            : "http://pos.localhost:8080/restaurant/floor-plan",
          kitchenQueueUrl: process.env.CORELY_LOCAL_POS_URL
            ? `${process.env.CORELY_LOCAL_POS_URL.replace(/\/$/, "")}/restaurant/kitchen-queue`
            : "http://pos.localhost:8080/restaurant/kitchen-queue",
          openingFloatCents: OPENING_FLOAT_CENTS,
          catalogItemsSeeded: DEMO_CATALOG_ITEMS.map((item) => ({
            code: item.code,
            name: item.name,
            priceCents: item.amountCents,
          })),
          demoStory: {
            table2: "occupied",
            table5: "available for 4 guests",
            table7: "takeaway pickup in progress",
            activeKitchenTickets: 3,
            pendingApprovals: 1,
          },
        },
        null,
        2
      )}\n`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
