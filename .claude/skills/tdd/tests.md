# Good and Bad Tests

Adapted from mattpocock/skills `skills/engineering/tdd` (MIT, see [LICENSE](LICENSE)).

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

Implementation-detail tests: mock internal collaborators or test private methods; they break on a refactor with no behaviour change.

Tautological tests:

```typescript
// BAD
const expected = items.reduce((sum, i) => sum + i.price, 0);
expect(calculateTotal(items)).toBe(expected);

// GOOD
expect(calculateTotal([{ price: 10 }, { price: 5 }])).toBe(15);
```
