import type { ReactNode } from 'react';

interface ButtonProps {
  testid: string;
  onClick?: () => void;
  type?: 'button' | 'submit';
  children: ReactNode;
}

export function Button({ testid, onClick, type = 'button', children }: ButtonProps) {
  return (
    <button data-testid={testid} type={type} onClick={onClick}>
      {children}
    </button>
  );
}
