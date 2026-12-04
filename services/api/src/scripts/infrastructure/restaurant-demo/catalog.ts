import type { PrismaService } from "@corely/data";
import { DEMO_IDS, CATALOG_IDS, WORKSPACE_NAME, DEMO_CATALOG_ITEMS } from "./fixtures";

export async function seedCatalog(prisma: PrismaService, tenantId: string) {
  await prisma.catalogUom.upsert({
    where: { id: CATALOG_IDS.uomPieces },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      code: "PCS",
      name: "Pieces",
      baseCode: null,
      factor: null,
      rounding: null,
    },
    create: {
      id: CATALOG_IDS.uomPieces,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      code: "PCS",
      name: "Pieces",
    },
  });

  await prisma.catalogTaxProfile.upsert({
    where: { id: CATALOG_IDS.taxProfileFood },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Restaurant VAT 7%",
      vatRateBps: 700,
      isExciseApplicable: false,
      exciseType: null,
      exciseValue: null,
      effectiveFrom: null,
      effectiveTo: null,
      archivedAt: null,
    },
    create: {
      id: CATALOG_IDS.taxProfileFood,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Restaurant VAT 7%",
      vatRateBps: 700,
      isExciseApplicable: false,
    },
  });

  const categories = [
    { id: CATALOG_IDS.categoryStarters, name: "Starters" },
    { id: CATALOG_IDS.categoryMains, name: "Main Dishes" },
    { id: CATALOG_IDS.categoryDrinks, name: "Drinks" },
  ] as const;

  for (const category of categories) {
    await prisma.catalogCategory.upsert({
      where: { id: category.id },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: category.name,
        parentId: null,
        archivedAt: null,
      },
      create: {
        id: category.id,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: category.name,
      },
    });
  }

  await prisma.catalogPriceList.upsert({
    where: { id: CATALOG_IDS.priceListPos },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Restaurant POS",
      currency: "EUR",
      status: "ACTIVE",
      archivedAt: null,
    },
    create: {
      id: CATALOG_IDS.priceListPos,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Restaurant POS",
      currency: "EUR",
      status: "ACTIVE",
    },
  });

  for (const item of DEMO_CATALOG_ITEMS) {
    await prisma.catalogItem.upsert({
      where: { id: item.id },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        code: item.code,
        name: item.name,
        description: item.description,
        status: "ACTIVE",
        type: "PRODUCT",
        defaultUomId: CATALOG_IDS.uomPieces,
        taxProfileId: CATALOG_IDS.taxProfileFood,
        shelfLifeDays: null,
        requiresLotTracking: false,
        requiresExpiryDate: false,
        hsCode: null,
        metadata: {
          demoBusiness: WORKSPACE_NAME,
          verticalId: "restaurant",
          demoMenuCategory: item.code.split("-")[0],
        },
        archivedAt: null,
      },
      create: {
        id: item.id,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        code: item.code,
        name: item.name,
        description: item.description,
        status: "ACTIVE",
        type: "PRODUCT",
        defaultUomId: CATALOG_IDS.uomPieces,
        taxProfileId: CATALOG_IDS.taxProfileFood,
        requiresLotTracking: false,
        requiresExpiryDate: false,
        metadata: {
          demoBusiness: WORKSPACE_NAME,
          verticalId: "restaurant",
          demoMenuCategory: item.code.split("-")[0],
        },
      },
    });

    await prisma.catalogItemCategory.deleteMany({
      where: { itemId: item.id },
    });
    await prisma.catalogItemCategory.create({
      data: {
        itemId: item.id,
        categoryId: item.categoryId,
      },
    });

    await prisma.catalogVariant.upsert({
      where: { id: item.variantId },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        attributes: null,
        status: "ACTIVE",
        archivedAt: null,
      },
      create: {
        id: item.variantId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        status: "ACTIVE",
      },
    });

    await prisma.catalogVariantBarcode.deleteMany({
      where: { tenantId, workspaceId: DEMO_IDS.workspaceId, variantId: item.variantId },
    });
    await prisma.catalogVariantBarcode.create({
      data: {
        id: `${item.variantId}-barcode`,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        variantId: item.variantId,
        barcode: item.barcode,
      },
    });

    await prisma.catalogPrice.upsert({
      where: { id: item.priceId },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        priceListId: CATALOG_IDS.priceListPos,
        itemId: item.id,
        variantId: item.variantId,
        amount: item.amountCents / 100,
        taxIncluded: true,
        effectiveFrom: null,
        effectiveTo: null,
      },
      create: {
        id: item.priceId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        priceListId: CATALOG_IDS.priceListPos,
        itemId: item.id,
        variantId: item.variantId,
        amount: item.amountCents / 100,
        taxIncluded: true,
      },
    });
  }
}
