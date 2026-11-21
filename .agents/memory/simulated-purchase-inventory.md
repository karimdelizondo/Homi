---
name: Simulated purchase inventory updates
description: Homi's rule for inventory changes tied to household purchase simulations.
---

Inventory quantity changes only when a household administrator records the simulated purchase. Stripe Test Mode contributions are demonstrations, not proof of a retailer purchase or delivery, and must never update stock by themselves.

**Why:** the user selected the simulated-purchase record as the trigger; Test Mode does not move money or result in an order or delivery.

**How to apply:** apply stock increments atomically with the simulated receipt, use explicit package count and units-per-package rather than inferring units from payment amount, and record one auditable inventory event. Keep historical simulations from being replayed into inventory.
