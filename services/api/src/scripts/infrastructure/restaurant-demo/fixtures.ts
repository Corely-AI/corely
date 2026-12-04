export type Args = {
  envFile?: string;
  email?: string;
  password?: string;
};

export type DemoUserSeed = {
  id: string;
  displayName: string;
  roleLabel: string;
};

export type DemoAuthUserSeed = {
  userId: string;
  email: string;
  displayName: string;
  partyId: string;
  tenantRoleSystemKey: "OWNER" | "ADMIN" | "MEMBER";
  workspaceRole: "OWNER" | "ADMIN" | "MEMBER";
  membershipId: string;
  workspaceMembershipId: string;
};

export const DEMO_IDS = {
  tenantId: "demo-tenant-pho-saigon-mitte",
  userId: "demo-user-pho-saigon-mitte-owner",
  legalEntityId: "demo-legal-entity-pho-saigon-mitte",
  workspaceId: "demo-workspace-pho-saigon-mitte",
  ownerRoleId: "demo-role-pho-saigon-mitte-owner",
  adminRoleId: "demo-role-pho-saigon-mitte-admin",
  memberRoleId: "demo-role-pho-saigon-mitte-member",
  tenantMembershipId: "demo-membership-pho-saigon-mitte-owner",
  workspaceMembershipId: "demo-workspace-membership-pho-saigon-mitte-owner",
  roomMainHallId: "demo-restaurant-room-main-hall",
  roomPickupId: "demo-restaurant-room-pickup",
  cashRegisterId: "demo-cash-register-pho-saigon-mitte",
  registerId: "91b5f1f6-88b3-4a97-8c39-55db6dbaf001",
  shiftSessionId: "91b5f1f6-88b3-4a97-8c39-55db6dbaf002",
  table2SessionId: "demo-restaurant-session-table-2",
  table7SessionId: "demo-restaurant-session-table-7",
  table2OrderId: "demo-restaurant-order-table-2",
  table7OrderId: "demo-restaurant-order-table-7",
  approvalDiscountId: "demo-restaurant-approval-discount",
  openingCashEntryId: "demo-cash-entry-opening-float",
  cashEntryCounterId: "demo-cash-entry-counter",
} as const;

export const DEMO_USERS: DemoUserSeed[] = [
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf101",
    displayName: "Linh Tran",
    roleLabel: "Cashier",
  },
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf102",
    displayName: "Minh Nguyen",
    roleLabel: "Server",
  },
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf103",
    displayName: "Lan Pham",
    roleLabel: "Server",
  },
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf104",
    displayName: "Tuan Le",
    roleLabel: "Kitchen",
  },
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf105",
    displayName: "Huong Do",
    roleLabel: "Kitchen",
  },
  {
    id: "91b5f1f6-88b3-4a97-8c39-55db6dbaf106",
    displayName: "Ha Doan",
    roleLabel: "Manager",
  },
];

export const TABLE_IDS = {
  table1: "demo-restaurant-table-1",
  table2: "demo-restaurant-table-2",
  table3: "demo-restaurant-table-3",
  table4: "demo-restaurant-table-4",
  table5: "demo-restaurant-table-5",
  table6: "demo-restaurant-table-6",
  table7: "demo-restaurant-table-7",
  table8: "demo-restaurant-table-8",
} as const;

export const MODIFIER_GROUP_IDS = {
  prepNotes: "demo-restaurant-modifier-group-prep-notes",
  portionSize: "demo-restaurant-modifier-group-portion-size",
} as const;

export const MODIFIER_OPTION_IDS = {
  noCoriander: "demo-restaurant-modifier-option-no-coriander",
  extraChili: "demo-restaurant-modifier-option-extra-chili",
  extraBeef: "demo-restaurant-modifier-option-extra-beef",
  noOnion: "demo-restaurant-modifier-option-no-onion",
  glutenFree: "demo-restaurant-modifier-option-gluten-free-note",
  largePortion: "demo-restaurant-modifier-option-large-portion",
} as const;

export const CATALOG_IDS = {
  uomPieces: "demo-catalog-uom-pieces",
  taxProfileFood: "demo-catalog-tax-profile-food",
  categoryStarters: "demo-catalog-category-starters",
  categoryMains: "demo-catalog-category-mains",
  categoryDrinks: "demo-catalog-category-drinks",
  priceListPos: "demo-catalog-price-list-pos",
  freshSpringRollsItem: "demo-catalog-fresh-spring-rolls",
  crispyNemRollsItem: "demo-catalog-crispy-nem-rolls",
  phoBoItem: "demo-catalog-pho-bo",
  phoGaItem: "demo-catalog-pho-ga",
  bunChaItem: "demo-catalog-bun-cha",
  bunBoNamBoItem: "demo-catalog-bun-bo-nam-bo",
  comRangGaItem: "demo-catalog-com-rang-ga",
  vietnameseIcedCoffeeItem: "demo-catalog-vietnamese-iced-coffee",
  jasmineTeaItem: "demo-catalog-jasmine-tea",
  homemadeLemonSodaItem: "demo-catalog-homemade-lemon-soda",
} as const;

export const KITCHEN_STATION_IDS = {
  hot: "demo-restaurant-kitchen-station-hot",
  drinks: "demo-restaurant-kitchen-station-drinks",
  pass: "demo-restaurant-kitchen-station-pass",
} as const;

export const ORDER_ITEM_IDS = {
  table2PhoGa: "demo-restaurant-order-item-table2-pho-ga",
  table2SpringRolls: "demo-restaurant-order-item-table2-spring-rolls",
  table2Coffee: "demo-restaurant-order-item-table2-coffee",
  table7BunCha: "demo-restaurant-order-item-table7-bun-cha",
  table7LemonSoda: "demo-restaurant-order-item-table7-lemon-soda",
} as const;

export const ORDER_ITEM_MODIFIER_IDS = {
  table2PhoGaNoCoriander: "demo-restaurant-order-item-modifier-table2-pho-ga-no-coriander",
  table2PhoGaExtraChili: "demo-restaurant-order-item-modifier-table2-pho-ga-extra-chili",
  table7BunChaExtraBeef: "demo-restaurant-order-item-modifier-table7-bun-cha-extra-beef",
} as const;

export const KITCHEN_TICKET_IDS = {
  table2Hot: "demo-restaurant-ticket-table2-hot",
  table2Drinks: "demo-restaurant-ticket-table2-drinks",
  table7Hot: "demo-restaurant-ticket-table7-hot",
} as const;

export const KITCHEN_TICKET_ITEM_IDS = {
  table2HotPhoGa: "demo-restaurant-ticket-item-table2-hot-pho-ga",
  table2HotSpringRolls: "demo-restaurant-ticket-item-table2-hot-spring-rolls",
  table2DrinksCoffee: "demo-restaurant-ticket-item-table2-drinks-coffee",
  table7HotBunCha: "demo-restaurant-ticket-item-table7-hot-bun-cha",
} as const;

export const TENANT_SLUG = "pho-saigon-mitte-demo";
export const WORKSPACE_SLUG = "pho-saigon-mitte";
export const WORKSPACE_NAME = "Pho Saigon Mitte";
export const TENANT_NAME = "Pho Saigon Mitte Demo";
export const DEFAULT_EMAIL = "demo.restaurant@corely.one";
export const DEFAULT_PASSWORD = "Password123!";
export const APP_IDS = [
  "core",
  "workspaces",
  "cash-management",
  "restaurant",
  "pos-admin",
  "catalog",
] as const;
export const DEMO_ROLE_PERMISSION_KEYS = [
  "cash.read",
  "cash.write",
  "cash.close",
  "cash.export",
  "pos.registers.read",
  "pos.registers.manage",
  "pos.transactions.read",
  "catalog.read",
  "catalog.quickwrite",
] as const;
export const OPENING_FLOAT_CENTS = 20_000;

export type DemoCatalogItemSeed = {
  id: string;
  variantId: string;
  priceId: string;
  code: string;
  name: string;
  description: string;
  sku: string;
  categoryId: string;
  amountCents: number;
  barcode: string;
};

export const DEMO_CATALOG_ITEMS: DemoCatalogItemSeed[] = [
  {
    id: CATALOG_IDS.freshSpringRollsItem,
    variantId: "demo-catalog-variant-fresh-spring-rolls",
    priceId: "demo-catalog-price-fresh-spring-rolls",
    code: "FRESH-SPRING-ROLLS",
    name: "Fresh Spring Rolls",
    description: "Rice paper rolls with herbs, vermicelli, and nuoc cham.",
    sku: "FRESH-SPRING-ROLLS",
    categoryId: CATALOG_IDS.categoryStarters,
    amountCents: 750,
    barcode: "2000000000011",
  },
  {
    id: CATALOG_IDS.crispyNemRollsItem,
    variantId: "demo-catalog-variant-crispy-nem-rolls",
    priceId: "demo-catalog-price-crispy-nem-rolls",
    code: "CRISPY-NEM-ROLLS",
    name: "Crispy Nem Rolls",
    description: "Golden fried Vietnamese spring rolls with dipping sauce.",
    sku: "CRISPY-NEM-ROLLS",
    categoryId: CATALOG_IDS.categoryStarters,
    amountCents: 790,
    barcode: "2000000000028",
  },
  {
    id: CATALOG_IDS.phoBoItem,
    variantId: "demo-catalog-variant-pho-bo",
    priceId: "demo-catalog-price-pho-bo",
    code: "PHO-BO",
    name: "Pho Bo",
    description: "Beef pho with rice noodles, broth, and fresh herbs.",
    sku: "PHO-BO",
    categoryId: CATALOG_IDS.categoryMains,
    amountCents: 1490,
    barcode: "2000000000035",
  },
  {
    id: CATALOG_IDS.phoGaItem,
    variantId: "demo-catalog-variant-pho-ga",
    priceId: "demo-catalog-price-pho-ga",
    code: "PHO-GA",
    name: "Pho Ga",
    description: "Chicken pho with aromatic broth and rice noodles.",
    sku: "PHO-GA",
    categoryId: CATALOG_IDS.categoryMains,
    amountCents: 1400,
    barcode: "2000000000042",
  },
  {
    id: CATALOG_IDS.bunChaItem,
    variantId: "demo-catalog-variant-bun-cha",
    priceId: "demo-catalog-price-bun-cha",
    code: "BUN-CHA",
    name: "Bun Cha",
    description: "Grilled pork patties with noodles, herbs, and dipping broth.",
    sku: "BUN-CHA",
    categoryId: CATALOG_IDS.categoryMains,
    amountCents: 1450,
    barcode: "2000000000059",
  },
  {
    id: CATALOG_IDS.bunBoNamBoItem,
    variantId: "demo-catalog-variant-bun-bo-nam-bo",
    priceId: "demo-catalog-price-bun-bo-nam-bo",
    code: "BUN-BO-NAM-BO",
    name: "Bun Bo Nam Bo",
    description: "Warm vermicelli bowl with beef, herbs, and roasted peanuts.",
    sku: "BUN-BO-NAM-BO",
    categoryId: CATALOG_IDS.categoryMains,
    amountCents: 1520,
    barcode: "2000000000066",
  },
  {
    id: CATALOG_IDS.comRangGaItem,
    variantId: "demo-catalog-variant-com-rang-ga",
    priceId: "demo-catalog-price-com-rang-ga",
    code: "COM-RANG-GA",
    name: "Com Rang Ga",
    description: "Vietnamese chicken fried rice with scallion and pickles.",
    sku: "COM-RANG-GA",
    categoryId: CATALOG_IDS.categoryMains,
    amountCents: 1350,
    barcode: "2000000000073",
  },
  {
    id: CATALOG_IDS.vietnameseIcedCoffeeItem,
    variantId: "demo-catalog-variant-vietnamese-iced-coffee",
    priceId: "demo-catalog-price-vietnamese-iced-coffee",
    code: "VIETNAMESE-ICED-COFFEE",
    name: "Vietnamese Iced Coffee",
    description: "Dark roast coffee with condensed milk over ice.",
    sku: "VIETNAMESE-ICED-COFFEE",
    categoryId: CATALOG_IDS.categoryDrinks,
    amountCents: 500,
    barcode: "2000000000080",
  },
  {
    id: CATALOG_IDS.jasmineTeaItem,
    variantId: "demo-catalog-variant-jasmine-tea",
    priceId: "demo-catalog-price-jasmine-tea",
    code: "JASMINE-TEA",
    name: "Jasmine Tea",
    description: "Hot jasmine tea served in a small pot.",
    sku: "JASMINE-TEA",
    categoryId: CATALOG_IDS.categoryDrinks,
    amountCents: 350,
    barcode: "2000000000097",
  },
  {
    id: CATALOG_IDS.homemadeLemonSodaItem,
    variantId: "demo-catalog-variant-homemade-lemon-soda",
    priceId: "demo-catalog-price-homemade-lemon-soda",
    code: "HOMEMADE-LEMON-SODA",
    name: "Homemade Lemon Soda",
    description: "Fresh lemon soda with mint and crushed ice.",
    sku: "HOMEMADE-LEMON-SODA",
    categoryId: CATALOG_IDS.categoryDrinks,
    amountCents: 650,
    barcode: "2000000000103",
  },
];
