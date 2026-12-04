import type { PrismaService } from "@corely/data";
import {
  DEMO_IDS,
  TABLE_IDS,
  MODIFIER_GROUP_IDS,
  KITCHEN_STATION_IDS,
  ORDER_ITEM_IDS,
  ORDER_ITEM_MODIFIER_IDS,
  KITCHEN_TICKET_IDS,
  KITCHEN_TICKET_ITEM_IDS,
} from "./fixtures";
import { seedRestaurantLayout } from "./restaurant-layout";

export async function seedRestaurant(prisma: PrismaService, tenantId: string, userId: string) {
  const table2OpenedAt = new Date(Date.now() - 50 * 60 * 1000);
  const table7OpenedAt = new Date(Date.now() - 25 * 60 * 1000);
  const table2SentAt = new Date(Date.now() - 32 * 60 * 1000);
  const table2DrinksSentAt = new Date(Date.now() - 30 * 60 * 1000);
  const table7SentAt = new Date(Date.now() - 18 * 60 * 1000);
  await seedRestaurantLayout(prisma, tenantId);

  await prisma.restaurantApprovalRequest.deleteMany({
    where: { id: DEMO_IDS.approvalDiscountId },
  });
  await prisma.kitchenTicketItem.deleteMany({
    where: {
      id: {
        in: Object.values(KITCHEN_TICKET_ITEM_IDS),
      },
    },
  });
  await prisma.kitchenTicket.deleteMany({
    where: {
      id: {
        in: Object.values(KITCHEN_TICKET_IDS),
      },
    },
  });
  await prisma.restaurantOrderItemModifier.deleteMany({
    where: {
      id: {
        in: Object.values(ORDER_ITEM_MODIFIER_IDS),
      },
    },
  });
  await prisma.restaurantOrderItem.deleteMany({
    where: {
      id: {
        in: Object.values(ORDER_ITEM_IDS),
      },
    },
  });
  await prisma.restaurantOrder.deleteMany({
    where: {
      id: {
        in: [DEMO_IDS.table2OrderId, DEMO_IDS.table7OrderId],
      },
    },
  });
  await prisma.restaurantTableSession.deleteMany({
    where: {
      id: {
        in: [DEMO_IDS.table2SessionId, DEMO_IDS.table7SessionId],
      },
    },
  });

  await prisma.restaurantTableSession.createMany({
    data: [
      {
        id: DEMO_IDS.table2SessionId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        tableId: TABLE_IDS.table2,
        registerId: DEMO_IDS.registerId,
        shiftSessionId: DEMO_IDS.shiftSessionId,
        openedByUserId: userId,
        openedAt: table2OpenedAt,
        status: "OPEN",
        transferCount: 0,
      },
      {
        id: DEMO_IDS.table7SessionId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        tableId: TABLE_IDS.table7,
        registerId: DEMO_IDS.registerId,
        shiftSessionId: DEMO_IDS.shiftSessionId,
        openedByUserId: userId,
        openedAt: table7OpenedAt,
        status: "OPEN",
        transferCount: 0,
        notes: "Takeaway pickup in progress",
      },
    ],
  });

  await prisma.restaurantOrder.createMany({
    data: [
      {
        id: DEMO_IDS.table2OrderId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        tableSessionId: DEMO_IDS.table2SessionId,
        tableId: TABLE_IDS.table2,
        status: "SENT",
        subtotalCents: 2_650,
        discountCents: 0,
        taxCents: 185,
        totalCents: 2_835,
        sentAt: table2SentAt,
      },
      {
        id: DEMO_IDS.table7OrderId,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        tableSessionId: DEMO_IDS.table7SessionId,
        tableId: TABLE_IDS.table7,
        status: "SENT",
        subtotalCents: 3_550,
        discountCents: 0,
        taxCents: 249,
        totalCents: 3_799,
        sentAt: table7SentAt,
      },
    ],
  });

  await prisma.restaurantOrderItem.createMany({
    data: [
      {
        id: ORDER_ITEM_IDS.table2PhoGa,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table2OrderId,
        catalogItemId: "demo-catalog-pho-ga",
        itemName: "Pho Ga",
        sku: "PHO-GA",
        quantity: 1,
        sentQuantity: 1,
        unitPriceCents: 1_400,
        taxRateBps: 700,
        taxCents: 98,
        lineSubtotalCents: 1_400,
        lineTotalCents: 1_498,
      },
      {
        id: ORDER_ITEM_IDS.table2SpringRolls,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table2OrderId,
        catalogItemId: "demo-catalog-fresh-spring-rolls",
        itemName: "Fresh Spring Rolls",
        sku: "FRESH-SPRING-ROLLS",
        quantity: 1,
        sentQuantity: 1,
        unitPriceCents: 750,
        taxRateBps: 700,
        taxCents: 53,
        lineSubtotalCents: 750,
        lineTotalCents: 803,
      },
      {
        id: ORDER_ITEM_IDS.table2Coffee,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table2OrderId,
        catalogItemId: "demo-catalog-vietnamese-iced-coffee",
        itemName: "Vietnamese Iced Coffee",
        sku: "VIETNAMESE-ICED-COFFEE",
        quantity: 1,
        sentQuantity: 1,
        unitPriceCents: 500,
        taxRateBps: 700,
        taxCents: 34,
        lineSubtotalCents: 500,
        lineTotalCents: 534,
      },
      {
        id: ORDER_ITEM_IDS.table7BunCha,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table7OrderId,
        catalogItemId: "demo-catalog-bun-cha",
        itemName: "Bun Cha",
        sku: "BUN-CHA",
        quantity: 2,
        sentQuantity: 2,
        unitPriceCents: 1_450,
        taxRateBps: 700,
        taxCents: 203,
        lineSubtotalCents: 2_900,
        lineTotalCents: 3_103,
      },
      {
        id: ORDER_ITEM_IDS.table7LemonSoda,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table7OrderId,
        catalogItemId: "demo-catalog-homemade-lemon-soda",
        itemName: "Homemade Lemon Soda",
        sku: "HOMEMADE-LEMON-SODA",
        quantity: 1,
        sentQuantity: 1,
        unitPriceCents: 650,
        taxRateBps: 700,
        taxCents: 46,
        lineSubtotalCents: 650,
        lineTotalCents: 696,
      },
    ],
  });

  await prisma.restaurantOrderItemModifier.createMany({
    data: [
      {
        id: ORDER_ITEM_MODIFIER_IDS.table2PhoGaNoCoriander,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderItemId: ORDER_ITEM_IDS.table2PhoGa,
        modifierGroupId: MODIFIER_GROUP_IDS.prepNotes,
        optionName: "no coriander",
        quantity: 1,
        priceDeltaCents: 0,
      },
      {
        id: ORDER_ITEM_MODIFIER_IDS.table2PhoGaExtraChili,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderItemId: ORDER_ITEM_IDS.table2PhoGa,
        modifierGroupId: MODIFIER_GROUP_IDS.prepNotes,
        optionName: "extra chili",
        quantity: 1,
        priceDeltaCents: 0,
      },
      {
        id: ORDER_ITEM_MODIFIER_IDS.table7BunChaExtraBeef,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderItemId: ORDER_ITEM_IDS.table7BunCha,
        modifierGroupId: MODIFIER_GROUP_IDS.prepNotes,
        optionName: "extra beef",
        quantity: 1,
        priceDeltaCents: 250,
      },
    ],
  });

  await prisma.kitchenTicket.createMany({
    data: [
      {
        id: KITCHEN_TICKET_IDS.table2Hot,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table2OrderId,
        tableSessionId: DEMO_IDS.table2SessionId,
        tableId: TABLE_IDS.table2,
        stationId: KITCHEN_STATION_IDS.hot,
        sendKey: "demo-send-table-2-hot",
        status: "NEW",
        sentAt: table2SentAt,
      },
      {
        id: KITCHEN_TICKET_IDS.table2Drinks,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table2OrderId,
        tableSessionId: DEMO_IDS.table2SessionId,
        tableId: TABLE_IDS.table2,
        stationId: KITCHEN_STATION_IDS.drinks,
        sendKey: "demo-send-table-2-drinks",
        status: "IN_PROGRESS",
        sentAt: table2DrinksSentAt,
      },
      {
        id: KITCHEN_TICKET_IDS.table7Hot,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        orderId: DEMO_IDS.table7OrderId,
        tableSessionId: DEMO_IDS.table7SessionId,
        tableId: TABLE_IDS.table7,
        stationId: KITCHEN_STATION_IDS.hot,
        sendKey: "demo-send-table-7-hot",
        status: "DONE",
        sentAt: table7SentAt,
      },
    ],
  });

  await prisma.kitchenTicketItem.createMany({
    data: [
      {
        id: KITCHEN_TICKET_ITEM_IDS.table2HotPhoGa,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        ticketId: KITCHEN_TICKET_IDS.table2Hot,
        orderItemId: ORDER_ITEM_IDS.table2PhoGa,
        quantity: 1,
      },
      {
        id: KITCHEN_TICKET_ITEM_IDS.table2HotSpringRolls,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        ticketId: KITCHEN_TICKET_IDS.table2Hot,
        orderItemId: ORDER_ITEM_IDS.table2SpringRolls,
        quantity: 1,
      },
      {
        id: KITCHEN_TICKET_ITEM_IDS.table2DrinksCoffee,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        ticketId: KITCHEN_TICKET_IDS.table2Drinks,
        orderItemId: ORDER_ITEM_IDS.table2Coffee,
        quantity: 1,
      },
      {
        id: KITCHEN_TICKET_ITEM_IDS.table7HotBunCha,
        tenantId,
        workspaceId: DEMO_IDS.workspaceId,
        ticketId: KITCHEN_TICKET_IDS.table7Hot,
        orderItemId: ORDER_ITEM_IDS.table7BunCha,
        quantity: 2,
      },
    ],
  });

  await prisma.restaurantApprovalRequest.create({
    data: {
      id: DEMO_IDS.approvalDiscountId,
      tenantId,
      workspaceId: DEMO_IDS.workspaceId,
      orderId: DEMO_IDS.table7OrderId,
      orderItemId: ORDER_ITEM_IDS.table7BunCha,
      type: "DISCOUNT",
      status: "PENDING",
      reason: "Manager approval required for pickup goodwill discount",
      amountCents: 300,
      requestedByUserId: userId,
      decidedByUserId: null,
      decidedAt: null,
    },
  });
}
