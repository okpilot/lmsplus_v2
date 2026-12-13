# Good and Bad Tests

Adapted from mattpocock/skills `skills/engineering/tdd` (MIT).

## Good

Test behaviour through the public interface.

```typescript
test("user can checkout with valid cart", async () => {
  const cart = createCart();
  cart.add(product);
  const result = await checkout(cart, paymentMethod);
  expect(result.status).toBe("confirmed");
});
```

- Public API only; survives refactors.
- Names WHAT, not HOW.
- One logical assertion per test.

## Bad

Implementation-detail tests:

```typescript
test("checkout calls paymentService.process", async () => {
  await checkout(cart, payment);
  expect(mockPayment.process).toHaveBeenCalledWith(cart.total);
});
```

- Mocks internal collaborators; tests private methods.
- Asserts call counts or order.
- Breaks on a refactor with no behaviour change.

Bypassing the interface:

```typescript
// BAD
await createUser({ name: "Alice" });
const row = await db.query("SELECT * FROM users WHERE name = ?", ["Alice"]);
expect(row).toBeDefined();

// GOOD
const user = await createUser({ name: "Alice" });
expect((await getUser(user.id)).name).toBe("Alice");
```

Tautological tests:

```typescript
// BAD
const expected = items.reduce((sum, i) => sum + i.price, 0);
expect(calculateTotal(items)).toBe(expected);

// GOOD
expect(calculateTotal([{ price: 10 }, { price: 5 }])).toBe(15);
```
