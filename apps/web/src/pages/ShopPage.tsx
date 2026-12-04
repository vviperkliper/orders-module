import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { CURRENCIES, type Currency, type ProductDto } from '@fena/shared';
import { api, errorMessage } from '../api/client';
import { Alert, Empty, Loading, Money } from '../components/ui';
import { cart, cartStore, emailStore } from '../state/store';
import { useCustomer } from './useCustomer';

const AVAILABILITY_LABEL: Record<ProductDto['availability'], string> = {
  in_stock: 'In stock',
  low_stock: 'Low stock',
  backorder: 'Made to order',
  out_of_stock: 'Out of stock',
};

export function ShopPage() {
  const email = emailStore.use();
  const customer = useCustomer(email);
  const [chosen, setChosen] = useState<Currency>('GBP');
  // A known customer always sees their own order currency
  const currency = customer.data?.orderCurrency ?? chosen;

  const products = useQuery({ queryKey: ['products'], queryFn: () => api.products() });
  const lines = cartStore.use();

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Shop</h1>
          <p className="muted">Prices exclude VAT, which is added at checkout for your country.</p>
        </div>
        {customer.data ? (
          <p className="muted">
            Prices for <strong>{customer.data.name}</strong> in {currency}
          </p>
        ) : (
          <label className="inline-field">
            Currency
            <select value={chosen} onChange={(e) => setChosen(e.target.value as Currency)}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {products.isPending && <Loading label="Loading products…" />}
      {products.isError && <Alert>{errorMessage(products.error)}</Alert>}
      {products.data?.length === 0 && <Empty>No products yet.</Empty>}

      <ul className="product-grid">
        {products.data?.map((p) => {
          const price = p.prices[currency];
          const inCart = lines.find((l) => l.productId === p.id)?.quantity ?? 0;
          const limitReached = p.availableQuantity !== null && inCart >= p.availableQuantity;
          const disabledReason =
            price === null
              ? `Not sold in ${currency}`
              : p.availability === 'out_of_stock'
                ? 'Out of stock'
                : limitReached
                  ? 'All available units are in your cart'
                  : null;

          return (
            <li key={p.id} className="card product">
              <div className="product-meta">
                {p.category && <span className="tag">{p.category}</span>}
                <span className={`availability availability-${p.availability}`}>
                  {AVAILABILITY_LABEL[p.availability]}
                  {p.availability === 'low_stock' && ` · ${p.availableQuantity} left`}
                </span>
              </div>
              <h2>{p.name}</h2>
              <p className="muted">{p.shortDescription}</p>
              <div className="product-foot">
                {price === null ? (
                  <span className="muted">—</span>
                ) : (
                  <strong>
                    <Money minor={price} currency={currency} />
                  </strong>
                )}
                <button
                  type="button"
                  disabled={disabledReason !== null}
                  title={disabledReason ?? undefined}
                  onClick={() => cart.add(p.id)}
                >
                  {inCart > 0 ? `Add another (${inCart})` : 'Add to cart'}
                </button>
              </div>
              {disabledReason && price === null && <p className="hint">{disabledReason}</p>}
            </li>
          );
        })}
      </ul>

      {lines.length > 0 && (
        <div className="sticky-cta">
          <Link to="/cart" className="button">
            Go to checkout ({lines.reduce((n, l) => n + l.quantity, 0)})
          </Link>
        </div>
      )}
    </section>
  );
}
