import { useEffect } from 'react';
import { ProductPage } from './ProductPage';

export function App() {
  // /?poll=1: a GET /api/ping right away and then every 1000 ms (background activity).
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('poll')) return;
    const ping = () => { void fetch('/api/ping'); };
    ping();
    const id = setInterval(ping, 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <main>
      <ProductPage />
    </main>
  );
}
