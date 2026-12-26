import { useLocale, useTranslations } from 'next-intl';
import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useModalAnalytics } from '@/app/templates/Home/shared/analytics/useModalAnalytics';
import { getClientCountry } from '@/lib/clientCountry';

interface SupportMeProps {
  onClose: () => void;
  dontAskAgain: () => void;
}

const PIX_KEY = 'walterfelipeberchez@outlook.com';
const PIX_QR = '/images/qrcode-pix.png';

const STRIPE = {
  brl: 'https://buy.stripe.com/8x23cv28U9Py27S4pL63K01',
  usd: 'https://buy.stripe.com/4gM14n5l6d1K7sce0l63K00',
  qrBrl: '/images/stripeBR.png',
  qrUsd: '/images/stripeUSD.png',
};

const STEAM_TRADE_URL =
  'https://steamcommunity.com/tradeoffer/new/?partner=186067647&token=YbRxxqXH';

export default function SupportMe({ onClose, dontAskAgain }: SupportMeProps) {
  const translator = useTranslations('SupportMe');
  const feedbackTranslator = useTranslations('feedback');
  const locale = useLocale();

  const [isBrazil, setIsBrazil] = useState<boolean | null>(null);

  const [tab, setTab] = useState<'pix' | 'stripe' | 'steam'>('pix');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const country = getClientCountry();
    const isPT = locale?.toLowerCase().startsWith('pt');
    const isBrazilVar = country === 'BR' || isPT;
    setIsBrazil(isBrazilVar);
    setTab(isBrazilVar ? 'pix' : 'stripe');
  }, [locale]);

  // The component returns null until locale resolution lands — the hook's
  // `enabled` gate defers the shown beacon to the first visible render
  // instead of counting a display the user never saw.
  // CTA covers every donation-intent action: the outbound Stripe/Steam
  // links AND the PIX / trade-URL copy buttons (copying the key IS the
  // donation flow in BR). Tab switches are navigation, not conversion —
  // untracked by design.
  const { handleCta, handleClose, handleDismiss } = useModalAnalytics(
    'support',
    { onClose, dontAskAgain, enabled: isBrazil !== null },
  );

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (isBrazil === null) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat) {
        handleClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isBrazil, handleClose]);

  if (isBrazil === null) {
    return null;
  }

  const stripeLink = isBrazil ? STRIPE.brl : STRIPE.usd;
  const stripeQR = isBrazil ? STRIPE.qrBrl : STRIPE.qrUsd;

  const qrSource: Record<'pix' | 'stripe', string> = {
    pix: PIX_QR,
    stripe: stripeQR,
  };

  const copyToClipboard = async (text: string) => {
    handleCta();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch (err) {
      console.error('Clipboard error', err);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-me-title"
        className="relative max-w-md w-full bg-[#1c1c28] rounded-xl border border-purple-500/40 px-8 py-8 text-center shadow-xl"
      >
        {/* Close */}
        <button
          onClick={handleClose}
          aria-label={feedbackTranslator('close')}
          className="absolute right-4 top-2 text-3xl text-purple-300 hover:text-purple-400"
          type="button"
        >
          &times;
        </button>

        {/* Title + Text */}
        <h2
          id="support-me-title"
          className="text-2xl text-purple-300 font-bold mb-2"
        >
          {translator('supportTitle')}
        </h2>

        <p className="text-purple-100 mb-6 opacity-90 text-sm">
          {translator('supportText')}
        </p>

        {/* Tabs */}
        <div className="flex border-b border-purple-700/30 mb-6 text-sm">
          {isBrazil && (
            <button
              onClick={() => setTab('pix')}
              className={`flex-1 py-2 ${
                tab === 'pix'
                  ? 'text-purple-300 border-b-2 border-purple-500 font-semibold'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
              type="button"
            >
              PIX
            </button>
          )}

          <button
            onClick={() => setTab('stripe')}
            className={`flex-1 py-2 ${
              tab === 'stripe'
                ? 'text-purple-300 border-b-2 border-purple-500 font-semibold'
                : 'text-gray-400 hover:text-gray-200'
            }`}
            type="button"
          >
            STRIPE
          </button>

          <button
            onClick={() => setTab('steam')}
            className={`flex-1 py-2 ${
              tab === 'steam'
                ? 'text-purple-300 border-b-2 border-purple-500 font-semibold'
                : 'text-gray-400 hover:text-gray-200'
            }`}
            type="button"
          >
            STEAM
          </button>
        </div>

        {/* QR (only PIX and Stripe) */}
        {(tab === 'pix' || tab === 'stripe') && qrSource[tab] && (
          <Image
            src={qrSource[tab]}
            alt="QR Code"
            width={220}
            height={220}
            className="mx-auto bg-white p-2 rounded-lg shadow-md"
          />
        )}

        {/* PIX COPY */}
        {tab === 'pix' && isBrazil && (
          <div className="bg-[#262637] border border-purple-500/20 rounded-lg p-3 mt-4">
            <p className="text-purple-300 text-sm font-medium mb-1">
              {translator('myPixKey')}:
            </p>

            <div className="flex items-center justify-between bg-[#1f1f2d] border border-purple-500/20 rounded-md px-3 py-2 gap-x-1">
              <span className="text-gray-200 text-sm select-all break-all ">
                {PIX_KEY}
              </span>

              <button
                onClick={() => copyToClipboard(PIX_KEY)}
                className="text-purple-300 hover:text-purple-400 text-sm"
                type="button"
              >
                {copied ? translator('copied') : translator('copy')}
              </button>
            </div>
          </div>
        )}

        {/* Stripe Button */}
        {tab === 'stripe' && (
          <a
            href={stripeLink}
            target="_blank"
            rel="noreferrer"
            onClick={handleCta}
            className="mt-6 block text-center bg-purple-700/50 text-white py-2 rounded-lg border border-purple-400/60 shadow-[0_0_4px_rgba(168,85,247,0.8)] hover:shadow-[0_0_14px_rgba(168,85,247,1)] hover:-translate-y-[2px] transition"
          >
            {translator('openStripe')}
          </a>
        )}

        {/* Steam Donate */}
        {tab === 'steam' && (
          <div className="bg-[#262637] border border-purple-500/20 rounded-lg p-3 mt-4 text-left">
            <p className="text-purple-300 text-sm font-medium mb-1">
              {translator('tradeLink')}
            </p>

            <div className="flex items-center justify-between bg-[#1f1f2d] border border-purple-500/20 rounded-md px-3 py-2 gap-x-1">
              <span className="text-gray-200 text-sm select-all break-all">
                {STEAM_TRADE_URL}
              </span>

              <button
                onClick={() => copyToClipboard(STEAM_TRADE_URL)}
                className="text-purple-300 hover:text-purple-400 text-sm"
                type="button"
              >
                {copied ? translator('copied') : translator('copy')}
              </button>
            </div>

            <a
              href={STEAM_TRADE_URL}
              target="_blank"
              onClick={handleCta}
              className="mt-4 block text-center bg-purple-700/50 text-white py-2 rounded-lg border border-purple-400/60 shadow-[0_0_4px_rgba(168,85,247,0.8)] hover:shadow-[0_0_14px_rgba(168,85,247,1)] hover:-translate-y-[2px] transition"
              rel="noreferrer"
            >
              {translator('sendSkin')}
            </a>
          </div>
        )}

        {/* Don't ask again */}
        <button
          onClick={handleDismiss}
          className="mt-6 text-gray-500 hover:text-gray-400 underline text-sm"
          type="button"
        >
          {translator('dontAskAgain')}
        </button>
      </div>
    </div>
  );
}
