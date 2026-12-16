export function CartBadge({ count }: { count: number }) {
  return <span data-testid="cart-count">Cart: {count}</span>;
}
