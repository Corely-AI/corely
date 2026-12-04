import { randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import type { PrismaService } from "@corely/data";
import {
  type DemoAuthUserSeed,
  DEMO_IDS,
  DEMO_USERS,
  TENANT_SLUG,
  WORKSPACE_SLUG,
  WORKSPACE_NAME,
  TENANT_NAME,
  DEMO_ROLE_PERMISSION_KEYS,
} from "./fixtures";
import { getNow } from "./input";

function buildDemoAuthUsers(ownerEmail: string): DemoAuthUserSeed[] {
  const cashierPartyId = DEMO_USERS.find((entry) => entry.roleLabel === "Cashier")!.id;
  const firstServerPartyId = DEMO_USERS.find((entry) => entry.displayName === "Minh Nguyen")!.id;
  const secondServerPartyId = DEMO_USERS.find((entry) => entry.displayName === "Lan Pham")!.id;
  const firstKitchenPartyId = DEMO_USERS.find((entry) => entry.displayName === "Tuan Le")!.id;
  const secondKitchenPartyId = DEMO_USERS.find((entry) => entry.displayName === "Huong Do")!.id;
  const managerPartyId = DEMO_USERS.find((entry) => entry.roleLabel === "Manager")!.id;

  return [
    {
      userId: DEMO_IDS.userId,
      email: ownerEmail,
      displayName: "Pho Saigon Mitte Demo",
      partyId: managerPartyId,
      tenantRoleSystemKey: "OWNER",
      workspaceRole: "OWNER",
      membershipId: DEMO_IDS.tenantMembershipId,
      workspaceMembershipId: DEMO_IDS.workspaceMembershipId,
    },
    {
      userId: "demo-user-pho-saigon-mitte-cashier-linh",
      email: "cashier.linh@corely.one",
      displayName: "Linh Tran",
      partyId: cashierPartyId,
      tenantRoleSystemKey: "ADMIN",
      workspaceRole: "ADMIN",
      membershipId: "demo-membership-pho-saigon-mitte-cashier-linh",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-cashier-linh",
    },
    {
      userId: "demo-user-pho-saigon-mitte-server-minh",
      email: "server.minh@corely.one",
      displayName: "Minh Nguyen",
      partyId: firstServerPartyId,
      tenantRoleSystemKey: "MEMBER",
      workspaceRole: "MEMBER",
      membershipId: "demo-membership-pho-saigon-mitte-server-minh",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-server-minh",
    },
    {
      userId: "demo-user-pho-saigon-mitte-server-lan",
      email: "server.lan@corely.one",
      displayName: "Lan Pham",
      partyId: secondServerPartyId,
      tenantRoleSystemKey: "MEMBER",
      workspaceRole: "MEMBER",
      membershipId: "demo-membership-pho-saigon-mitte-server-lan",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-server-lan",
    },
    {
      userId: "demo-user-pho-saigon-mitte-kitchen-tuan",
      email: "kitchen.tuan@corely.one",
      displayName: "Tuan Le",
      partyId: firstKitchenPartyId,
      tenantRoleSystemKey: "MEMBER",
      workspaceRole: "MEMBER",
      membershipId: "demo-membership-pho-saigon-mitte-kitchen-tuan",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-kitchen-tuan",
    },
    {
      userId: "demo-user-pho-saigon-mitte-kitchen-huong",
      email: "kitchen.huong@corely.one",
      displayName: "Huong Do",
      partyId: secondKitchenPartyId,
      tenantRoleSystemKey: "MEMBER",
      workspaceRole: "MEMBER",
      membershipId: "demo-membership-pho-saigon-mitte-kitchen-huong",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-kitchen-huong",
    },
    {
      userId: "demo-user-pho-saigon-mitte-manager-ha",
      email: "manager.ha@corely.one",
      displayName: "Ha Doan",
      partyId: managerPartyId,
      tenantRoleSystemKey: "ADMIN",
      workspaceRole: "ADMIN",
      membershipId: "demo-membership-pho-saigon-mitte-manager-ha",
      workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-manager-ha",
    },
  ];
}

export async function ensureTenantUserWorkspace(
  prisma: PrismaService,
  ownerEmail: string,
  sharedPassword: string
) {
  const passwordHash = await bcrypt.hash(sharedPassword, 10);
  const demoAuthUsers = buildDemoAuthUsers(ownerEmail);
  const existingTenant = await prisma.tenant.findFirst({
    where: {
      OR: [{ id: DEMO_IDS.tenantId }, { slug: TENANT_SLUG }],
    },
    select: { id: true },
  });
  const tenantId = existingTenant?.id ?? DEMO_IDS.tenantId;

  await prisma.tenant.upsert({
    where: { id: tenantId },
    update: {
      name: TENANT_NAME,
      slug: TENANT_SLUG,
      status: "ACTIVE",
      timeZone: "Europe/Berlin",
    },
    create: {
      id: tenantId,
      name: TENANT_NAME,
      slug: TENANT_SLUG,
      status: "ACTIVE",
      timeZone: "Europe/Berlin",
    },
  });

  const ownerRole = await prisma.role.upsert({
    where: {
      tenantId_systemKey: {
        tenantId,
        systemKey: "OWNER",
      },
    },
    update: {
      name: "Owner",
      scope: "TENANT",
      isSystem: true,
    },
    create: {
      id: DEMO_IDS.ownerRoleId,
      tenantId,
      name: "Owner",
      scope: "TENANT",
      systemKey: "OWNER",
      isSystem: true,
    },
  });

  const adminRole = await prisma.role.upsert({
    where: {
      tenantId_systemKey: {
        tenantId,
        systemKey: "ADMIN",
      },
    },
    update: {
      name: "Admin",
      scope: "TENANT",
      isSystem: true,
    },
    create: {
      id: DEMO_IDS.adminRoleId,
      tenantId,
      name: "Admin",
      scope: "TENANT",
      systemKey: "ADMIN",
      isSystem: true,
    },
  });

  const memberRole = await prisma.role.upsert({
    where: {
      tenantId_systemKey: {
        tenantId,
        systemKey: "MEMBER",
      },
    },
    update: {
      name: "Member",
      scope: "TENANT",
      isSystem: true,
    },
    create: {
      id: DEMO_IDS.memberRoleId,
      tenantId,
      name: "Member",
      scope: "TENANT",
      systemKey: "MEMBER",
      isSystem: true,
    },
  });

  const roleBySystemKey = {
    OWNER: ownerRole.id,
    ADMIN: adminRole.id,
    MEMBER: memberRole.id,
  } as const;

  for (const demoUser of demoAuthUsers) {
    await prisma.user.upsert({
      where: { id: demoUser.userId },
      update: {
        email: demoUser.email,
        name: demoUser.displayName,
        passwordHash,
        status: "ACTIVE",
        partyId: demoUser.partyId,
      },
      create: {
        id: demoUser.userId,
        email: demoUser.email,
        name: demoUser.displayName,
        passwordHash,
        status: "ACTIVE",
        partyId: demoUser.partyId,
      },
    });

    await prisma.membership.upsert({
      where: {
        tenantId_userId: {
          tenantId,
          userId: demoUser.userId,
        },
      },
      update: {
        roleId: roleBySystemKey[demoUser.tenantRoleSystemKey],
      },
      create: {
        id: demoUser.membershipId,
        tenantId,
        userId: demoUser.userId,
        roleId: roleBySystemKey[demoUser.tenantRoleSystemKey],
      },
    });
  }

  if (DEMO_ROLE_PERMISSION_KEYS.length > 0) {
    await prisma.rolePermissionGrant.createMany({
      data: Object.values(roleBySystemKey).flatMap((roleId) =>
        DEMO_ROLE_PERMISSION_KEYS.map((permissionKey) => ({
          id: randomUUID(),
          tenantId,
          roleId,
          permissionKey,
          effect: "ALLOW" as const,
          createdBy: DEMO_IDS.userId,
        }))
      ),
      skipDuplicates: true,
    });
  }

  await prisma.legalEntity.upsert({
    where: { id: DEMO_IDS.legalEntityId },
    update: {
      tenantId,
      kind: "COMPANY",
      legalName: WORKSPACE_NAME,
      countryCode: "DE",
      currency: "EUR",
      taxId: "DEMO-PHO-SAIGON-MITTE",
      phone: "+49 30 12345678",
      website: "https://pos.corely.one",
      address: {
        line1: "Rosenthaler Str. 12",
        city: "Berlin",
        postalCode: "10119",
        countryCode: "DE",
      },
    },
    create: {
      id: DEMO_IDS.legalEntityId,
      tenantId,
      kind: "COMPANY",
      legalName: WORKSPACE_NAME,
      countryCode: "DE",
      currency: "EUR",
      taxId: "DEMO-PHO-SAIGON-MITTE",
      phone: "+49 30 12345678",
      website: "https://pos.corely.one",
      address: {
        line1: "Rosenthaler Str. 12",
        city: "Berlin",
        postalCode: "10119",
        countryCode: "DE",
      },
    },
  });

  await (prisma.workspace as any).upsert({
    where: { id: DEMO_IDS.workspaceId },
    update: {
      tenantId,
      legalEntityId: DEMO_IDS.legalEntityId,
      name: WORKSPACE_NAME,
      slug: WORKSPACE_SLUG,
      verticalId: "restaurant",
      onboardingStatus: "DONE",
      onboardingCompletedAt: getNow(),
      deletedAt: null,
    },
    create: {
      id: DEMO_IDS.workspaceId,
      tenantId,
      legalEntityId: DEMO_IDS.legalEntityId,
      name: WORKSPACE_NAME,
      slug: WORKSPACE_SLUG,
      verticalId: "restaurant",
      onboardingStatus: "DONE",
      onboardingCompletedAt: getNow(),
      publicEnabled: false,
    },
  });

  for (const demoUser of demoAuthUsers) {
    await prisma.workspaceMembership.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: DEMO_IDS.workspaceId,
          userId: demoUser.userId,
        },
      },
      update: {
        role: demoUser.workspaceRole,
        status: "ACTIVE",
      },
      create: {
        id: demoUser.workspaceMembershipId,
        workspaceId: DEMO_IDS.workspaceId,
        userId: demoUser.userId,
        role: demoUser.workspaceRole,
        status: "ACTIVE",
      },
    });
  }

  return { tenantId, userId: DEMO_IDS.userId, demoAuthUsers };
}
