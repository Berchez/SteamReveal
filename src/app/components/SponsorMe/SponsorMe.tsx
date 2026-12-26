import { useTranslations } from 'next-intl';
import React, { useEffect } from 'react';
import { useModalAnalytics } from '@/app/templates/Home/shared/analytics/useModalAnalytics';

interface SponsorMeProps {
  onClose: () => void;
  dontAskAgain: () => void;
}

function SponsorMe({ onClose, dontAskAgain }: SponsorMeProps) {
  const translator = useTranslations('SponsorMe');
  const feedbackTranslator = useTranslations('feedback');

  // Engagement instrumentation (shown once + CTA/close/dismiss beacons)
  // lives in the shared hook — see it for the StrictMode/fire-and-forget
  // contract.
  const { handleCta, handleClose, handleDismiss } = useModalAnalytics(
    'sponsor',
    { onClose, dontAskAgain },
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat) {
        handleClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [handleClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sponsor-me-title"
        className="flex flex-col relative w-full max-w-md px-8 pt-8 pb-3 bg-[#1c1c28] border border-purple-500 shadow-lg rounded-lg"
      >
        <h2
          id="sponsor-me-title"
          className="text-2xl text-purple-300 font-bold text-center mb-4"
        >
          {translator('enjoying')}
        </h2>
        <p className="text-purple-100 text-center mb-6">
          {translator('ifYouLikeIt')}
        </p>
        <div className="flex justify-center">
          <a
            href="https://github.com/Berchez/SteamReveal"
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleCta}
            className="px-4 py-2 text-white bg-purple-600 hover:bg-purple-700 rounded-lg"
          >
            {translator('giveStar')}
          </a>
        </div>
        <button
          type="button"
          className="self-center mt-6 text-gray-500 underline pointer hover:text-gray-400 bg-transparent border-none"
          onClick={handleDismiss}
        >
          {translator('dontAskAgain')}
        </button>
        <button
          onClick={handleClose}
          type="button"
          aria-label={feedbackTranslator('close')}
          className="absolute top-0 right-2 text-purple-300 hover:text-purple-500 md:text-4xl text-3xl"
        >
          &times;
        </button>
      </div>
    </div>
  );
}

export default SponsorMe;
