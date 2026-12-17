import { useState, type FormEvent } from 'react';
import { Button } from './Button';
import { CartBadge } from './CartBadge';

export function ProductCard() {
  const [cartItems, setCartItems] = useState([{ id: 1 }, { id: 2 }]);
  const [message, setMessage] = useState('');

  async function handleAddToCart() {
    setCartItems([...cartItems, { id: 81 }]);
    const res = await fetch('/api/cart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 81, qty: 1 }) });
    await res.json();
    setMessage('Added');
  }

  async function addFailing(productId: number) {
    const res = await fetch('/api/cart-fail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId, qty: 1 }) });
    const data = await res.json();
    setMessage(`Added ${data.item.id}`); // data.item is undefined: unhandled rejection
  }

  function handleCrash() {
    throw new Error('Boom');
  }

  function handleLog() {
    console.error('Something odd', { code: 7 });
  }

  function handleXhr() {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/items');
    xhr.onload = () => {
      JSON.parse(xhr.responseText);
      setMessage('Loaded');
    };
    xhr.send();
  }

  function handleNav() {
    history.pushState({}, '', '/products/82');
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer abc123' },
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
    });
    const data = await res.json();
    setMessage(`Hello ${data.user.name}`);
  }

  async function handleBig() {
    const res = await fetch('/api/big');
    const items = await res.json();
    setMessage(`Items: ${items.length}`);
  }

  async function handleStream() {
    const res = await fetch('/api/stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    setMessage(`Chunks: ${text.split('data:').length - 1}`);
  }

  async function handleImage() {
    const res = await fetch('/api/image');
    const buffer = await res.arrayBuffer();
    setMessage(`Bytes: ${buffer.byteLength}`);
  }

  async function handleChain() {
    const res = await fetch('/api/items');
    await res.json();
    await fetch('/api/cart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 1, qty: 1 }) });
  }

  function handleLater() {
    setTimeout(() => {
      void fetch('/api/items');
    }, 3000);
  }

  return (
    <article>
      <CartBadge count={cartItems.length} />
      <p data-testid="message">{message}</p>
      <div>
        <Button testid="add-ok" onClick={handleAddToCart}>Add to cart</Button>
        <Button testid="add-fail" onClick={() => addFailing(81)}>Add (fails)</Button>
        <Button testid="crash" onClick={handleCrash}>Crash</Button>
        <Button testid="log" onClick={handleLog}>Log an error</Button>
        <Button testid="xhr" onClick={handleXhr}>Load with XHR</Button>
        <Button testid="nav" onClick={handleNav}>Go to product 82</Button>
        <Button testid="big" onClick={handleBig}>Load big list</Button>
        <Button testid="stream" onClick={handleStream}>Read stream</Button>
        <Button testid="image" onClick={handleImage}>Load image</Button>
        <Button testid="chain" onClick={handleChain}>Chain requests</Button>
        <Button testid="later" onClick={handleLater}>Load later</Button>
      </div>
      <form data-testid="login" aria-label="Log in" onSubmit={handleLogin}>
        <input name="email" type="email" autoComplete="email" defaultValue="a@b.co" aria-label="Email" />
        <input name="password" type="password" autoComplete="current-password" defaultValue="hunter2" aria-label="Password" />
        <Button testid="login-submit" type="submit">Log in</Button>
      </form>
    </article>
  );
}
