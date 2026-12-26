import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useTranslations } from 'next-intl';
import SupportedFormatsSection from './SupportedFormatsSection';

jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: jest.fn(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('SupportedFormatsSection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (useTranslations as jest.Mock).mockReturnValue((key: string) => key);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('copies the value, shows copied badge, and clears timeout on unmount', async () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const { unmount } = render(<SupportedFormatsSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /steamID64Desc/i }));
    });

    expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(
      '76561198146333375',
    );
    expect(screen.getByText('copied')).toBeInTheDocument();

    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });

  it('handles clipboard rejection gracefully without crashing or showing copied', async () => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: {
        writeText: jest.fn().mockRejectedValue(new Error('Permission denied')),
      },
      configurable: true,
    });

    render(<SupportedFormatsSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /steamID64Desc/i }));
    });

    expect(screen.queryByText('copied')).not.toBeInTheDocument();
  });

  it('handles missing navigator.clipboard gracefully', async () => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    render(<SupportedFormatsSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /steamID64Desc/i }));
    });

    expect(screen.queryByText('copied')).not.toBeInTheDocument();
  });
});
