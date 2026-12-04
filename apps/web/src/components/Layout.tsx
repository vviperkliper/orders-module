import { NavLink, Outlet } from 'react-router';
import { cartStore } from '../state/store';

export function Layout() {
  const lines = cartStore.use();
  const count = lines.reduce((n, l) => n + l.quantity, 0);

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <NavLink to="/" className="brand">
            Fena Shop
          </NavLink>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Shop
            </NavLink>
            <NavLink to="/cart">
              Cart
              {count > 0 && (
                <span className="pill" aria-label={`${count} items`}>
                  {count}
                </span>
              )}
            </NavLink>
            <NavLink to="/orders">My orders</NavLink>
            <NavLink to="/ops">Operations</NavLink>
          </nav>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
    </>
  );
}
