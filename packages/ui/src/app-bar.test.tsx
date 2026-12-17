import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppBar } from './app-bar';

describe('AppBar', () => {
  it('renders My Page avatar by default', () => {
    render(<AppBar myPageHref="/mypage" myPageInitial="A" />);

    expect(screen.getByRole('link', { name: 'マイページ' })).toHaveAttribute('href', '/mypage');
    expect(screen.getByText('A')).toBeInTheDocument();
  });

  it('hides the avatar when showActions=false (unauthenticated surface)', () => {
    render(<AppBar showActions={false} myPageHref="/mypage" myPageInitial="A" />);

    expect(screen.queryByRole('link', { name: 'マイページ' })).not.toBeInTheDocument();
  });

  it('uses the canvas background and 44px header controls', () => {
    render(<AppBar myPageHref="/mypage" myPageInitial="A" />);

    expect(screen.getByRole('banner')).toHaveClass('bg-background');
    expect(screen.getByRole('link', { name: 'マイページ' })).toHaveClass('size-11');
  });
});
