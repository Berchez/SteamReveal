import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import axios from 'axios';
import { useTranslations } from 'next-intl';
import FeedbackButton from './FeedbackButton';

jest.mock('axios');
jest.mock('next-intl', () => ({
  useTranslations: jest.fn(),
}));
jest.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  motion: {
    div: ({
      children,
      initial: _initial,
      animate: _animate,
      exit: _exit,
      ...rest
    }: React.HTMLAttributes<HTMLDivElement> & {
      initial?: unknown;
      animate?: unknown;
      exit?: unknown;
    }) => <div {...rest}>{children}</div>,
  },
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('FeedbackButton', () => {
  const translations: Record<string, string> = {
    openButton: 'Send feedback',
    close: 'Close',
    title: 'Share your feedback',
    description: 'Found a bug or have an idea?',
    placeholder: 'Write your feedback here...',
    cancel: 'Cancel',
    send: 'Send',
    sending: 'Sending…',
    success: 'Feedback sent. Thanks!',
    'types.suggestion': 'Suggestion',
    'types.bug': 'Bug',
    'types.other': 'Other',
    'errors.generic': 'Something went wrong.',
    'errors.rateLimit': 'Too many requests.',
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (useTranslations as jest.Mock).mockReturnValue(
      (key: string) => translations[key] ?? key,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('exposes accessible dialog, textarea label, pressed type state, and closes on Escape', () => {
    render(<FeedbackButton />);

    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent(
      'Share your feedback',
    );

    const textarea = screen.getByLabelText('Write your feedback here...');
    expect(textarea.tagName).toBe('TEXTAREA');

    const suggestionBtn = screen.getByRole('button', { name: 'Suggestion' });
    const bugBtn = screen.getByRole('button', { name: 'Bug' });
    expect(suggestionBtn).toHaveAttribute('aria-pressed', 'true');
    expect(bugBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(bugBtn);
    expect(suggestionBtn).toHaveAttribute('aria-pressed', 'false');
    expect(bugBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks error messages with role="alert"', async () => {
    mockedAxios.post.mockRejectedValueOnce(new Error('fail'));

    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    fireEvent.change(screen.getByLabelText('Write your feedback here...'), {
      target: { value: 'Bug report' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong.');
  });

  it('marks success message with role="status" and clears auto-close timer on manual close', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { ok: true } });

    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    fireEvent.change(screen.getByLabelText('Write your feedback here...'), {
      target: { value: 'Great tool' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      'Feedback sent. Thanks!',
    );

    // Manually close and immediately reopen before the 1600ms timer fires.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Advance past 1600ms: the old timer must have been cleared so the reopened dialog stays open.
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('clears the auto-close timer on unmount', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { ok: true } });
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

    const { unmount } = render(<FeedbackButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    fireEvent.change(screen.getByLabelText('Write your feedback here...'), {
      target: { value: 'Unmount test' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    });

    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});
