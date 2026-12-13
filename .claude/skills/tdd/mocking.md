# When to Mock

Adapted from mattpocock/skills `skills/engineering/tdd` (MIT, see [LICENSE](LICENSE)).

Mock at system boundaries only: external APIs, the Supabase client (unit tier; integration tier uses the local stack), time/randomness, file system.

Do not mock your own modules or internal collaborators.

## Design for mockability

Inject external dependencies:

```typescript
// Easy to mock
function processPayment(order: Order, paymentClient: PaymentClient) {
  return paymentClient.charge(order.total);
}
```

One function per external operation, not one generic fetcher:

```typescript
// GOOD: each mock returns one shape
const api = {
  getUser: (id: string) => fetch(`/users/${id}`),
  createOrder: (data: BodyInit) => fetch("/orders", { method: "POST", body: data }),
};
```
