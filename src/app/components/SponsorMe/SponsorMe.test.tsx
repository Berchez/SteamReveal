import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom'; // for the custom matchers like `toBeInTheDocument`
import SponsorMe from './SponsorMe';
import { useTranslations } from 'next-intl';
import { trackModalEvent } from '@/app/templates/Home/shared/analytics/modalAnalytics';

// Mock the `useTranslations` hook from `next-intl`
jest.mock('next-intl', () => ({
  useTranslations: jest.fn(),
}));

// Modal engagement beacons: assert the (modal, event) contract, never the
// network (the helper itself owns fetch/keepalive, pinned in its own test).
jest.mock('@/app/templates/Home/shared/analytics/modalAnalytics', () => ({
  trackModalEvent: jest.fn(),
}));

describe('SponsorMe component', () => {
  const mockOnClose = jest.fn();
  const mockDontAskAgain = jest.fn();

  type TranslationKeys =
    | 'enjoying'
    | 'ifYouLikeIt'
    | 'giveStar'
    | 'dontAskAgain'
    | 'close';

  beforeEach(() => {
    (useTranslations as jest.Mock).mockReturnValue((key: TranslationKeys) => {
      const translations: Record<TranslationKeys, string> = {
        enjoying: 'Are you enjoying this?',
        ifYouLikeIt:
          'If you like it, please consider leaving a star on our GitHub repository!',
        giveStar: 'Give us a star!',
        dontAskAgain: "Don't ask me again!",
        close: 'Close',
      };
      return translations[key];
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('renders the component with correct translations', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    // Check that the translated texts are displayed
    expect(screen.getByText('Are you enjoying this?')).toBeInTheDocument();
    expect(
      screen.getByText(
        'If you like it, please consider leaving a star on our GitHub repository!',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Give us a star!')).toBeInTheDocument();
    expect(screen.getByText("Don't ask me again!")).toBeInTheDocument();
  });

  it('calls the dontAskAgain function when "Dont ask me again" button is clicked', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    const dontAskAgainButton = screen.getByText("Don't ask me again!");
    fireEvent.click(dontAskAgainButton);

    expect(mockDontAskAgain).toHaveBeenCalledTimes(1);
  });

  it('calls the onClose function when the close button is clicked', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    const closeButton = screen.getByRole('button', { name: 'Close' });
    fireEvent.click(closeButton);

    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('exposes an accessible dialog and closes on Escape while recording the closed beacon', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent(
      'Are you enjoying this?',
    );

    (trackModalEvent as jest.Mock).mockClear();
    fireEvent.keyDown(document, { key: 'Escape', repeat: true });
    expect(mockOnClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trackModalEvent).toHaveBeenCalledWith('sponsor', 'closed');
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('has a working GitHub link with correct attributes', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    const githubLink = screen.getByText('Give us a star!').closest('a');

    expect(githubLink).toHaveAttribute(
      'href',
      'https://github.com/Berchez/SteamReveal',
    );
    expect(githubLink).toHaveAttribute('target', '_blank');
    expect(githubLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('fires sponsor engagement beacons (shown once, CTA, close, dismiss)', () => {
    render(<SponsorMe onClose={mockOnClose} dontAskAgain={mockDontAskAgain} />);

    expect(trackModalEvent).toHaveBeenCalledTimes(1);
    expect(trackModalEvent).toHaveBeenCalledWith('sponsor', 'shown');

    fireEvent.click(screen.getByText('Give us a star!'));
    expect(trackModalEvent).toHaveBeenCalledWith(
      'sponsor',
      'cta_clicked',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(trackModalEvent).toHaveBeenCalledWith('sponsor', 'closed');
    expect(mockOnClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Don't ask me again!"));
    expect(trackModalEvent).toHaveBeenCalledWith('sponsor', 'dismissed');
    expect(mockDontAskAgain).toHaveBeenCalledTimes(1);
  });
});
