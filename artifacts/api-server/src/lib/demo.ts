// Deliberately public, fictional, read-only sample. Never used as an authenticated fallback.
export function demoHome() {
  const householdId = "00000000-0000-4000-8000-000000000001";
  const createdAt = "2026-11-13T09:00:00.000Z";
  const items = [
    ["Kitchen sponges", "Kitchen", 1, "sponges", 2],
    ["Toilet paper", "Bathroom", 3, "rolls", 4],
    ["Dish soap", "Kitchen", 2, "bottles", 1],
    ["Laundry detergent", "Laundry", 1, "bottles", 1],
    ["Trash bags", "Kitchen", 18, "bags", 5],
    ["All-purpose cleaner", "Cleaning", 2, "bottles", 1],
    ["Hand soap", "Bathroom", 3, "bottles", 1],
    ["Paper towels", "Kitchen", 4, "rolls", 2],
  ];
  const inventory = items.map((r, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 10).padStart(12, "0")}`,
    householdId, name: r[0], category: r[1], quantity: r[2], unit: r[3], lowThreshold: r[4],
    runningLow: false, updatedAt: createdAt, source: "fictional sample", version: 1,
  }));
  return {
    household: { id: householdId, name: "The Maple House", currency: "CAD", role: "admin", createdAt },
    members: ["Alex", "Jamie", "Sam", "Riley"].map((displayName, i) => ({
      userId: `00000000-0000-4000-8000-${String(i + 100).padStart(12, "0")}`,
      displayName, role: i === 0 ? "admin" : "member", joinedAt: createdAt,
    })),
    inventory,
    activity: [
      { id: "sample-1", itemName: "Kitchen sponges", actorName: "Jamie", eventType: "consumed", delta: -1, unit: "sponges", createdAt },
      { id: "sample-2", itemName: "Hand soap", actorName: "Alex", eventType: "updated", delta: 2, unit: "bottles", createdAt },
      { id: "sample-3", itemName: "Paper towels", actorName: "Sam", eventType: "created", delta: 4, unit: "rolls", createdAt },
    ],
    summary: { totalItems: 8, lowStock: 3, outOfStock: 0, healthyStock: 5, memberCount: 4 },
  };
}
