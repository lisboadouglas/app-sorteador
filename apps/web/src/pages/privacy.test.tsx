import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Privacy } from './Privacy';

describe('Privacy', () => {
  it('explains retention and cookies', () => {
    render(
      <MemoryRouter>
        <Privacy />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: /política de privacidade/i })).toBeTruthy();
    expect(screen.getByText(/30 dias após a data/i)).toBeTruthy();
    expect(screen.getByText(/cookies essenciais/i)).toBeTruthy();
  });
});
