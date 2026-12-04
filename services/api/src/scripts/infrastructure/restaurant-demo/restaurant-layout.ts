import type { PrismaService } from "@corely/data";
import {
  DEMO_IDS,
  TABLE_IDS,
  MODIFIER_GROUP_IDS,
  MODIFIER_OPTION_IDS,
  CATALOG_IDS,
  KITCHEN_STATION_IDS,
} from "./fixtures";

export async function seedRestaurantLayout(prisma: PrismaService, tenantId: string) {
  await prisma.diningRoom.upsert({
    where: { id: DEMO_IDS.roomMainHallId },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Main Hall",
      sortOrder: 0,
    },
    create: {
      id: DEMO_IDS.roomMainHallId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Main Hall",
      sortOrder: 0,
    },
  });

  await prisma.diningRoom.upsert({
    where: { id: DEMO_IDS.roomPickupId },
    update: {
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Pickup Counter",
      sortOrder: 1,
    },
    create: {
      id: DEMO_IDS.roomPickupId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      name: "Pickup Counter",
      sortOrder: 1,
    },
  });

  const tables = [
    {
      id: TABLE_IDS.table1,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 1",
      capacity: 2,
      posX: 1,
      posY: 1,
      shape: "ROUND" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
    {
      id: TABLE_IDS.table2,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 2",
      capacity: 2,
      posX: 2,
      posY: 1,
      shape: "ROUND" as const,
      availabilityStatus: "OCCUPIED" as const,
    },
    {
      id: TABLE_IDS.table3,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 3",
      capacity: 4,
      posX: 3,
      posY: 1,
      shape: "RECTANGLE" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
    {
      id: TABLE_IDS.table4,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 4",
      capacity: 4,
      posX: 4,
      posY: 1,
      shape: "RECTANGLE" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
    {
      id: TABLE_IDS.table5,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 5",
      capacity: 4,
      posX: 2,
      posY: 2,
      shape: "RECTANGLE" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
    {
      id: TABLE_IDS.table6,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 6",
      capacity: 4,
      posX: 3,
      posY: 2,
      shape: "RECTANGLE" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
    {
      id: TABLE_IDS.table7,
      diningRoomId: DEMO_IDS.roomPickupId,
      name: "Table 7",
      capacity: 6,
      posX: 1,
      posY: 1,
      shape: "SQUARE" as const,
      availabilityStatus: "OCCUPIED" as const,
    },
    {
      id: TABLE_IDS.table8,
      diningRoomId: DEMO_IDS.roomMainHallId,
      name: "Table 8",
      capacity: 6,
      posX: 4,
      posY: 2,
      shape: "RECTANGLE" as const,
      availabilityStatus: "AVAILABLE" as const,
    },
  ];

  for (const table of tables) {
    await prisma.restaurantTable.upsert({
      where: { id: table.id },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        diningRoomId: table.diningRoomId,
        name: table.name,
        capacity: table.capacity,
        posX: table.posX,
        posY: table.posY,
        shape: table.shape,
        availabilityStatus: table.availabilityStatus,
      },
      create: {
        id: table.id,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        diningRoomId: table.diningRoomId,
        name: table.name,
        capacity: table.capacity,
        posX: table.posX,
        posY: table.posY,
        shape: table.shape,
        availabilityStatus: table.availabilityStatus,
      },
    });
  }

  const modifierGroups = [
    {
      id: MODIFIER_GROUP_IDS.prepNotes,
      name: "Prep Notes",
      selectionMode: "MULTI" as const,
      isRequired: false,
      sortOrder: 0,
      linkedCatalogItemIds: [
        CATALOG_IDS.freshSpringRollsItem,
        CATALOG_IDS.crispyNemRollsItem,
        CATALOG_IDS.phoBoItem,
        CATALOG_IDS.phoGaItem,
        CATALOG_IDS.bunChaItem,
        CATALOG_IDS.bunBoNamBoItem,
        CATALOG_IDS.comRangGaItem,
      ],
      options: [
        {
          id: MODIFIER_OPTION_IDS.noCoriander,
          name: "no coriander",
          priceDeltaCents: 0,
          sortOrder: 0,
        },
        {
          id: MODIFIER_OPTION_IDS.extraChili,
          name: "extra chili",
          priceDeltaCents: 0,
          sortOrder: 1,
        },
        {
          id: MODIFIER_OPTION_IDS.extraBeef,
          name: "extra beef",
          priceDeltaCents: 250,
          sortOrder: 2,
        },
        { id: MODIFIER_OPTION_IDS.noOnion, name: "no onion", priceDeltaCents: 0, sortOrder: 3 },
        {
          id: MODIFIER_OPTION_IDS.glutenFree,
          name: "gluten-free note",
          priceDeltaCents: 0,
          sortOrder: 4,
        },
      ],
    },
    {
      id: MODIFIER_GROUP_IDS.portionSize,
      name: "Portion Size",
      selectionMode: "SINGLE" as const,
      isRequired: false,
      sortOrder: 1,
      linkedCatalogItemIds: [
        CATALOG_IDS.phoBoItem,
        CATALOG_IDS.phoGaItem,
        CATALOG_IDS.bunBoNamBoItem,
      ],
      options: [
        {
          id: MODIFIER_OPTION_IDS.largePortion,
          name: "large portion",
          priceDeltaCents: 300,
          sortOrder: 0,
        },
      ],
    },
  ];

  for (const group of modifierGroups) {
    await prisma.restaurantModifierGroup.upsert({
      where: { id: group.id },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: group.name,
        selectionMode: group.selectionMode,
        isRequired: group.isRequired,
        sortOrder: group.sortOrder,
      },
      create: {
        id: group.id,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: group.name,
        selectionMode: group.selectionMode,
        isRequired: group.isRequired,
        sortOrder: group.sortOrder,
      },
    });

    await prisma.restaurantMenuItemModifierGroup.deleteMany({
      where: { tenantId, workspaceId: DEMO_IDS.workspaceId, modifierGroupId: group.id },
    });

    if (group.linkedCatalogItemIds.length > 0) {
      await prisma.restaurantMenuItemModifierGroup.createMany({
        data: group.linkedCatalogItemIds.map((catalogItemId, index) => ({
          tenantId,
          workspaceId: DEMO_IDS.workspaceId,
          catalogItemId,
          modifierGroupId: group.id,
          sortOrder: index,
        })),
      });
    }

    for (const option of group.options) {
      await prisma.restaurantModifierOption.upsert({
        where: { id: option.id },
        update: {
          tenantId,
          workspaceId: DEMO_IDS.workspaceId,
          modifierGroupId: group.id,
          name: option.name,
          priceDeltaCents: option.priceDeltaCents,
          sortOrder: option.sortOrder,
        },
        create: {
          id: option.id,
          tenantId,
          workspaceId: DEMO_IDS.workspaceId,
          modifierGroupId: group.id,
          name: option.name,
          priceDeltaCents: option.priceDeltaCents,
          sortOrder: option.sortOrder,
        },
      });
    }
  }

  const kitchenStations = [
    { id: KITCHEN_STATION_IDS.hot, name: "Hot Line", code: "HOT" },
    { id: KITCHEN_STATION_IDS.drinks, name: "Drinks", code: "DRINKS" },
    { id: KITCHEN_STATION_IDS.pass, name: "Pass", code: "PASS" },
  ];

  for (const station of kitchenStations) {
    await prisma.kitchenStation.upsert({
      where: { id: station.id },
      update: {
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: station.name,
        code: station.code,
      },
      create: {
        id: station.id,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        name: station.name,
        code: station.code,
      },
    });
  }
}
