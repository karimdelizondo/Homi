import assert from "node:assert/strict";
import test from "node:test";
import {
  purchaseAgentSystemInstruction,
  purchasingAgentToolDeclarations,
  rankAgentProducts,
  packageUnitsPerInventoryUnit,
  AGENT_PER_ITEM_CAP_CENTS,
  isValidMonthlyLimitCents,
  activeRestockItemIds,
  buildLowStockSuggestions,
  estimatedPackageTotalCents,
  validateCreateProposalInput,
  validateSearchProductsInput,
  type AgentPreferences,
  type AgentSampleProduct,
} from "../src/lib/purchasing-agent.ts";

const baseProduct = (overrides: Partial<AgentSampleProduct> = {}): AgentSampleProduct => ({
  sku: "PAP-001",
  name: "Toilet tissue, 2-ply",
  brand: "Sample",
  category: "paper_goods",
  size: "12 rolls",
  product_type: "toilet-paper",
  unit_price_cents: 1299,
  units_per_package: 12,
  measure_amount: 12,
  measure_unit: "roll",
  stock_status: "in_stock",
  retailer: "Walmart Canada",
  product_url: "https://retailer.example/search?q=tissue",
  tags: ["paper", "2-ply"],
  ...overrides,
});

const preferences = (overrides: Partial<AgentPreferences> = {}): AgentPreferences => ({
  preferred_brands: [],
  avoided_brands: [],
  restrictions: [],
  eco_friendly: false,
  size_preference: "standard",
  substitution_policy: "ask",
  ...overrides,
});

test("search validation accepts bounded input and defaults urgency", () => {
  assert.deepEqual(
    validateSearchProductsInput({
      query: "toilet paper",
      inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
      quantity: 1,
    }),
    {
      query: "toilet paper",
      inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
      quantity: 1,
      urgency: "normal",
    },
  );
  assert.equal(validateSearchProductsInput({
    query: "toilet paper",
    inventory_item_id: "not-a-uuid",
    quantity: 1,
  }), null);
  assert.equal(validateSearchProductsInput({
    query: "toilet paper",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    max_price_cents: AGENT_PER_ITEM_CAP_CENTS + 1,
  }), null);
  assert.equal(validateSearchProductsInput({
    query: "toilet paper",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 101,
  }), null);
});

test("sample product ranking excludes stock, price, avoided brand, and allergy conflicts", () => {
  const products = [
    baseProduct({ sku: "PAP-001", brand: "Preferred" }),
    baseProduct({ sku: "PAP-002", brand: "Avoided", unit_price_cents: 100 }),
    baseProduct({ sku: "PAP-003", brand: "Out", stock_status: "out_of_stock" }),
    baseProduct({ sku: "PAP-004", name: "Paper towels", product_type: "paper-towel", tags: ["paper", "contains peanuts"] }),
    baseProduct({ sku: "PAP-005", name: "Toilet tissue, premium", unit_price_cents: 2500 }),
  ];
  const ranked = rankAgentProducts(
    products,
    {
      query: "toilet paper",
      inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
      quantity: 1,
      urgency: "normal",
      max_price_cents: 1500,
    },
    preferences({
      preferred_brands: ["Preferred"],
      avoided_brands: ["Avoided"],
      restrictions: ["peanut allergy"],
    }),
  );
  assert.deepEqual(ranked.map((product) => product.sku), ["PAP-001"]);
});

test("monthly limits are CAD50–CAD300 in CAD5 steps", () => {
  assert.equal(isValidMonthlyLimitCents(5000), true);
  assert.equal(isValidMonthlyLimitCents(30000), true);
  assert.equal(isValidMonthlyLimitCents(5250), false);
  assert.equal(isValidMonthlyLimitCents(4999), false);
  assert.equal(isValidMonthlyLimitCents(30500), false);
  assert.equal(isValidMonthlyLimitCents("5000"), false);
});

test("low-stock suggestions target par, include recent use, and skip active or non-actionable items", () => {
  const suggestions = buildLowStockSuggestions([
    { id: "item-a", name: "Dish soap", category: "Kitchen", quantity: 1, unit: "bottles", low_threshold: 2, par_level: 4, running_low: false },
    { id: "item-b", name: "Paper towels", category: "Kitchen", quantity: 2, unit: "rolls", low_threshold: 1, par_level: 4, running_low: true },
    { id: "item-c", name: "Hand soap", category: "Bath", quantity: 1, unit: "bottles", low_threshold: 1, par_level: 1, running_low: true },
    { id: "item-d", name: "Laundry detergent", category: "Laundry", quantity: 1, unit: "bottles", low_threshold: 2, par_level: 5, running_low: false },
  ], [
    { item_id: "item-a", delta: -1 },
    { item_id: "item-a", delta: -0.5 },
  ], new Set(["item-b"]));
  assert.deepEqual(suggestions.map((item) => [item.inventoryItemId, item.suggestedQuantity, item.usualMonthlyConsumption]), [
    ["item-a", 3, 1.5],
    ["item-d", 4, null],
  ]);
});

test("only pending or currently authorized proposals suppress a Shelf restock suggestion", () => {
  const suppressed = activeRestockItemIds([
    { status: "pending_admin_authorization", lines: [{ inventoryItemId: "pending-item" }] },
    { status: "authorized", lines: [{ inventoryItemId: "authorized-item" }] },
    { status: "expired", lines: [{ inventoryItemId: "expired-item" }] },
    { status: "submitted_simulated", lines: [{ inventoryItemId: "completed-item" }] },
    { status: "rejected", lines: [{ inventoryItemId: "rejected-item" }] },
  ]);
  assert.deepEqual([...suppressed].sort(), ["authorized-item", "pending-item"]);
});

test("search hard-caps package price, filters similar-but-wrong items, and ranks by unit cost before preferences", () => {
  const ranked = rankAgentProducts([
    baseProduct({ sku: "PREFERRED", brand: "Preferred" }),
    baseProduct({ sku: "BEST-UNIT", brand: "Other", size: "24 rolls", unit_price_cents: 2199, units_per_package: 24, measure_amount: 24 }),
    baseProduct({ sku: "OVER-CAP", unit_price_cents: 2501, measure_amount: 48 }),
    baseProduct({ sku: "PAPER-TOWELS", name: "Paper towels", product_type: "paper-towel", size: "6 rolls", measure_amount: 6 }),
    baseProduct({ sku: "EMPTY-ROLL", name: "Empty toilet paper rolls", product_type: "toilet-paper", size: "12 count", measure_amount: 12, measure_unit: "count" }),
    baseProduct({ sku: "HOLDER", name: "Toilet paper holder", product_type: "toilet-paper", unit_price_cents: 999 }),
  ], {
    query: "toilet tissue 12 pack",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    urgency: "normal",
    max_price_cents: 250000,
  }, preferences({ preferred_brands: ["Preferred"] }), 3);

  assert.deepEqual(ranked.map((product) => product.sku), ["BEST-UNIT", "PREFERRED"]);
  assert.ok(ranked.slice(1).every((product) =>
    estimatedPackageTotalCents(product) / Number(product.measure_amount)
      >= estimatedPackageTotalCents(ranked[0]) / Number(ranked[0].measure_amount),
  ));
});

test("dish soap cannot match hand soap; package units respect compatible inventory units", () => {
  const ranked = rankAgentProducts([
    baseProduct({ sku: "DISH-001", name: "Dish soap, lemon", product_type: "dish-soap", category: "cleaning", size: "650 mL", measure_amount: 650, measure_unit: "mL", units_per_package: 1 }),
    baseProduct({ sku: "HAND-001", name: "Hand soap, unscented", product_type: "hand-soap", category: "personal_care" }),
  ], {
    query: "dish soap",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    urgency: "normal",
  }, preferences());
  assert.deepEqual(ranked.map((product) => product.sku), ["DISH-001"]);
  assert.equal(packageUnitsPerInventoryUnit(ranked[0], "mL"), 650);
  assert.equal(packageUnitsPerInventoryUnit(ranked[0], "bottles"), 1);
});

test("kitchen sponge requests match sponge packs and exclude holders and brushes", () => {
  const ranked = rankAgentProducts([
    baseProduct({
      sku: "SPG-101",
      name: "Non-scratch kitchen sponges, 3 pack",
      brand: "Homi Sample",
      category: "cleaning",
      size: "3 sponges",
      product_type: "kitchen-sponge",
      unit_price_cents: 549,
      units_per_package: 3,
      measure_amount: 3,
      measure_unit: "sponge",
      retailer: "Walmart Canada",
      product_url: "https://www.walmart.ca/search?q=kitchen%20sponges",
      tags: ["kitchen", "non-scratch"],
    }),
    baseProduct({
      sku: "SPG-102",
      name: "Scrub sponges, 6 pack",
      brand: "Homi Sample",
      category: "cleaning",
      size: "6 sponges",
      product_type: "kitchen-sponge",
      unit_price_cents: 899,
      units_per_package: 6,
      measure_amount: 6,
      measure_unit: "sponge",
      retailer: "Costco Canada",
      product_url: "https://www.costco.ca/CatalogSearch?keyword=kitchen%20sponges",
      tags: ["kitchen", "scrub"],
    }),
    baseProduct({
      sku: "SPG-HOLDER",
      name: "Kitchen sponge holder",
      category: "cleaning",
      product_type: "kitchen-sponge",
      tags: ["kitchen", "holder"],
    }),
    baseProduct({
      sku: "SPG-BRUSH",
      name: "Sponge brush",
      category: "cleaning",
      product_type: "kitchen-sponge",
      tags: ["kitchen", "brush"],
    }),
  ], {
    query: "Kitchen sponges",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    urgency: "normal",
  }, preferences(), 3);

  assert.deepEqual(ranked.map((product) => product.sku), ["SPG-102", "SPG-101"]);
});

test("household essentials find trash bags and general cleaning supplies", () => {
  const products = [
    baseProduct({
      sku: "TRS-101",
      name: "Tall kitchen trash bags, 30 pack",
      brand: "Homi Sample",
      category: "cleaning",
      size: "30 bags",
      product_type: "garbage-bags",
      unit_price_cents: 699,
      units_per_package: 30,
      measure_amount: 30,
      measure_unit: "bag",
      retailer: "Walmart Canada",
      product_url: "https://www.walmart.ca/search?q=kitchen%20trash%20bags",
      tags: ["kitchen", "trash", "illustrative"],
    }),
    baseProduct({
      sku: "PET-004",
      name: "Dog waste bags",
      category: "pet",
      size: "120 bags",
      product_type: "dog-waste-bags",
      tags: ["pet", "dog"],
    }),
    baseProduct({
      sku: "CLN-005",
      name: "All-purpose cleaner",
      category: "cleaning",
      product_type: "all-purpose-cleaner",
      tags: ["cleaning"],
    }),
    baseProduct({
      sku: "CLN-006",
      name: "Bathroom cleaner, unscented",
      category: "cleaning",
      product_type: "bathroom-cleaner",
      tags: ["cleaning", "unscented"],
    }),
    baseProduct({
      sku: "CLN-001",
      name: "Dish soap, lemon",
      category: "cleaning",
      product_type: "dish-soap",
      tags: ["cleaning"],
    }),
    baseProduct({
      sku: "CLN-003",
      name: "Laundry detergent, sensitive",
      category: "cleaning",
      product_type: "laundry-detergent",
      tags: ["cleaning", "sensitive"],
    }),
  ];
  const search = (query: string) => rankAgentProducts(products, {
    query,
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    urgency: "normal",
  }, preferences(), 3);

  assert.deepEqual(search("trash bags").map((product) => product.sku), ["TRS-101"]);
  assert.deepEqual(search("cleaning supplies").map((product) => product.sku), ["CLN-005", "CLN-006"]);
  assert.deepEqual(search("detergent").map((product) => product.sku), ["CLN-003"]);
});

test("never-substitute preferences exclude other brands and toilet-paper accessories", () => {
  const ranked = rankAgentProducts([
    baseProduct({ sku: "PREF", brand: "Preferred" }),
    baseProduct({ sku: "OTHER", brand: "Other", unit_price_cents: 899 }),
    baseProduct({ sku: "HOLDER", name: "Toilet paper holder", product_type: "toilet-paper", brand: "Preferred" }),
  ], {
    query: "toilet paper",
    inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd",
    quantity: 1,
    urgency: "normal",
  }, preferences({ preferred_brands: ["Preferred"], substitution_policy: "never" }));
  assert.deepEqual(ranked.map((product) => product.sku), ["PREF"]);
});

test("proposal validation rejects duplicate inventory items and invented SKU formats", () => {
  assert.equal(validateCreateProposalInput({ line_items: [] }), null);
  assert.equal(validateCreateProposalInput({
    line_items: [
      { sku: "PAP-001", inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd", quantity: 1, rationale: "12 rolls" },
      { sku: "CLN-001", inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd", quantity: 1, rationale: "soap" },
    ],
  }), null);
  assert.equal(validateCreateProposalInput({
    line_items: [
      { sku: "INVENTED!", inventory_item_id: "02468ace-1357-4bdf-8024-68ace13579bd", quantity: 1, rationale: "not from catalog" },
    ],
  }), null);
});

test("agent tools contain no authorization, payment, or retailer-order capability", () => {
  assert.deepEqual(purchasingAgentToolDeclarations.map((tool) => tool.name), [
    "get_low_stock_items",
    "search_products",
    "create_order_proposal",
  ]);
  const instruction = purchaseAgentSystemInstruction().toLowerCase();
  assert.match(instruction, /cannot approve/);
  assert.match(instruction, /first product returned/);
  assert.match(instruction, /lowest estimated normalized cost/);
  assert.match(instruction, /sample data/);
  assert.match(instruction, /no real payment/);
});
