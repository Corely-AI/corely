import type { PrismaService } from "@corely/data";
import { DEMO_IDS, DEMO_USERS, APP_IDS, OPENING_FLOAT_CENTS } from "./fixtures";
import { getNow } from "./input";

export async function seedEntitlements(prisma: PrismaService, tenantId: string, userId: string) {
  for (const appId of APP_IDS) {
    await prisma.tenantAppInstall.upsert({
      where: {
        tenantId_appId: {
          tenantId,
          appId,
        },
      },
      update: {
        enabled: true,
        installedVersion: "1.0.0",
        enabledAt: getNow(),
        enabledByUserId: userId,
        disabledAt: null,
        disabledByUserId: null,
      },
      create: {
        id: `demo-app-install-${appId}`,
        tenantId,
        appId,
        enabled: true,
        installedVersion: "1.0.0",
        enabledAt: getNow(),
        enabledByUserId: userId,
      },
    });

    await prisma.tenantFeatureOverride.upsert({
      where: {
        tenantId_featureKey: {
          tenantId,
          featureKey: `app.${appId}.enabled`,
        },
      },
      update: {
        valueJson: JSON.stringify(true),
        updatedBy: userId,
      },
      create: {
        id: `demo-feature-${appId}`,
        tenantId,
        featureKey: `app.${appId}.enabled`,
        valueJson: JSON.stringify(true),
        updatedBy: userId,
      },
    });
  }
}

export async function seedStaff(prisma: PrismaService, tenantId: string) {
  for (const staff of DEMO_USERS) {
    await prisma.party.upsert({
      where: { id: staff.id },
      update: {
        tenantId,
        displayName: staff.displayName,
        kind: "INDIVIDUAL",
        lifecycleStatus: "ACTIVE",
        jobTitle: staff.roleLabel,
      },
      create: {
        id: staff.id,
        tenantId,
        displayName: staff.displayName,
        kind: "INDIVIDUAL",
        lifecycleStatus: "ACTIVE",
        jobTitle: staff.roleLabel,
      },
    });

    await prisma.partyRole.upsert({
      where: {
        tenantId_partyId_role: {
          tenantId,
          partyId: staff.id,
          role: "EMPLOYEE",
        },
      },
      update: {},
      create: {
        id: `demo-party-role-${staff.id}`,
        tenantId,
        partyId: staff.id,
        role: "EMPLOYEE",
      },
    });
  }
}

export async function seedCash(prisma: PrismaService, tenantId: string, userId: string) {
  const cashierPartyId = DEMO_USERS.find((entry) => entry.roleLabel === "Cashier")!.id;
  const openedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);

  await prisma.cashRegister.upsert({
    where: { id: DEMO_IDS.cashRegisterId },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Front Counter Register",
      location: "Dining Room",
      currency: "EUR",
      currentBalanceCents: OPENING_FLOAT_CENTS,
    },
    create: {
      id: DEMO_IDS.cashRegisterId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Front Counter Register",
      location: "Dining Room",
      currency: "EUR",
      currentBalanceCents: OPENING_FLOAT_CENTS,
    },
  });

  await prisma.cashEntryCounter.upsert({
    where: { registerId: DEMO_IDS.cashRegisterId },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      lastEntryNo: 1,
    },
    create: {
      id: DEMO_IDS.cashEntryCounterId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      registerId: DEMO_IDS.cashRegisterId,
      lastEntryNo: 1,
    },
  });

  await prisma.cashEntry.upsert({
    where: { id: DEMO_IDS.openingCashEntryId },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      registerId: DEMO_IDS.cashRegisterId,
      entryNo: 1,
      direction: "IN",
      entryType: "OPENING_FLOAT",
      source: "SHIFT_OPEN",
      paymentMethod: "CASH",
      amountCents: OPENING_FLOAT_CENTS,
      grossAmountCents: OPENING_FLOAT_CENTS,
      description: "Opening float for Friday evening shift",
      occurredAt: openedAt,
      dayKey: openedAt.toISOString().slice(0, 10),
      balanceAfterCents: OPENING_FLOAT_CENTS,
      type: "FLOAT",
      sourceType: "SHIFT",
      businessDate: openedAt.toISOString().slice(0, 10),
      createdByUserId: userId,
    },
    create: {
      id: DEMO_IDS.openingCashEntryId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      registerId: DEMO_IDS.cashRegisterId,
      entryNo: 1,
      direction: "IN",
      entryType: "OPENING_FLOAT",
      source: "SHIFT_OPEN",
      paymentMethod: "CASH",
      amountCents: OPENING_FLOAT_CENTS,
      grossAmountCents: OPENING_FLOAT_CENTS,
      description: "Opening float for Friday evening shift",
      occurredAt: openedAt,
      dayKey: openedAt.toISOString().slice(0, 10),
      balanceAfterCents: OPENING_FLOAT_CENTS,
      type: "FLOAT",
      sourceType: "SHIFT",
      businessDate: openedAt.toISOString().slice(0, 10),
      createdByUserId: userId,
    },
  });

  await prisma.register.upsert({
    where: { id: DEMO_IDS.registerId },
    update: {
      workspaceId: DEMO_IDS.workspaceId,
      cashDrawerId: DEMO_IDS.cashRegisterId,
      name: "POS Front Counter",
      status: "ACTIVE",
    },
    create: {
      id: DEMO_IDS.registerId,
      workspaceId: DEMO_IDS.workspaceId,
      cashDrawerId: DEMO_IDS.cashRegisterId,
      name: "POS Front Counter",
      status: "ACTIVE",
    },
  });

  await prisma.shiftSession.upsert({
    where: { id: DEMO_IDS.shiftSessionId },
    update: {
      workspaceId: DEMO_IDS.workspaceId,
      registerId: DEMO_IDS.registerId,
      openedByEmployeePartyId: cashierPartyId,
      openedAt,
      startingCashCents: OPENING_FLOAT_CENTS,
      status: "OPEN",
      closedAt: null,
      closedByEmployeePartyId: null,
      closingCashCents: null,
      totalSalesCents: 0,
      totalCashReceivedCents: 0,
      varianceCents: null,
      notes: "Restaurant demo shift",
    },
    create: {
      id: DEMO_IDS.shiftSessionId,
      workspaceId: DEMO_IDS.workspaceId,
      registerId: DEMO_IDS.registerId,
      openedByEmployeePartyId: cashierPartyId,
      openedAt,
      startingCashCents: OPENING_FLOAT_CENTS,
      status: "OPEN",
      notes: "Restaurant demo shift",
    },
  });
}
