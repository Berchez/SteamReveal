import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useTranslations } from 'next-intl';
import SearchInput from './SearchInput';

jest.mock('next-intl', () => ({
  useTranslations: jest.fn(),
}));

describe('SearchInput', () => {
  beforeEach(() => {
    (useTranslations as jest.Mock).mockReturnValue((key: string) =>
      key === 'search' ? 'Search' : key,
    );
  });

  it('sets aria-label from placeholder on the input and hides the decorative icon from AT', () => {
    const placeholder = 'Search for a player';
    const { container } = render(<SearchInput placeholder={placeholder} />);

    const input = screen.getByRole('textbox', { name: placeholder });
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-label', placeholder);

    const icon = container.querySelector('svg');
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });
});
