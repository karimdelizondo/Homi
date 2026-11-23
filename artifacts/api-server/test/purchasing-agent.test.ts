import assert from "node:assert/strict";
import test from "node:test";
import {
  purchaseAgentSystemInstruction,
  purchasingAgentToolDeclarations,
  rankAgentProducts,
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
  unit_price_cents: 1299,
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
    quantity: 101,
  }), null);
});

test("sample product ranking excludes stock, price, avoided brand, and allergy conflicts", () => {
  const products = [
    baseProduct({ sku: "PAP-001", brand: "Preferred" }),
    baseProduct({ sku: "PAP-002", brand: "Avoided", unit_price_cents: 100 }),
    baseProduct({ sku: "PAP-003", brand: "Out", stock_status: "out_of_stock" }),
    baseProduct({ sku: "PAP-004", name: "Paper towels", tags: ["paper", "contains peanuts"] }),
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
    "search_products",
    "create_order_proposal",
  ]);
  const instruction = purchaseAgentSystemInstruction().toLowerCase();
  assert.match(instruction, /cannot approve/);
  assert.match(instruction, /sample data/);
  assert.match(instruction, /no real payment/);
});
