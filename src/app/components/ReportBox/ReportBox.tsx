'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ReportOutcomeKey, StatusColorKey } from '@/@types/cheaterReportTypes';
import {
  buildPlayerSharePath,
  buildPlayerShareUrl,
  buildShareIntentLinks,
  copyTextToClipboard,
} from '@/app/components/ShareBar/shareLinks';
import {
  WhatsAppLogoIcon,
  XLogoIcon,
} from '@/app/components/ShareBar/ShareIcons';
import {
  buildCheaterPngFilename,
  buildCheaterShareText,
  buildCheaterShortShareText,
  canCopyImageToClipboard,
  copyPngToClipboard,
  downloadPngBlob,
  pickTopShareReasons,
  renderCheaterCardPng,
} from './cheaterShare';

interface ReportBoxProps {
  color: StatusColorKey;
  icon: string;
  title: string;
  description: string;
  outcome: ReportOutcomeKey;
  innocenceReasons?: string[];
  suspicionReasons?: string[];
  steamId?: string;
  nickname?: string;
  avatarUrl?: string;
}

const borderColorClasses = {
  red: 'border-red-500',
  orange: 'border-orange-500',
  yellow: 'border-yellow-500',
  green: 'border-green-500',
  'dark-green': 'border-emerald-600',
};

const textColorClasses = {
  red: 'text-red-400',
  orange: 'text-orange-400',
  yellow: 'text-yellow-400',
  green: 'text-green-400',
  'dark-green': 'text-emerald-400',
};

const ACTION_BTN_CLASS =
  'inline-flex items-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-950/50 px-3 py-1.5 text-xs font-semibold text-purple-100 transition hover:border-purple-300/70 hover:bg-purple-800/50 disabled:cursor-wait disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400';

type FeedbackKind =
  | null
  | 'copied'
  | 'imageCopied'
  | 'imageDownloaded'
  | 'imageError';

function ReportBox({
  color,
  icon,
  title,
  description,
  innocenceReasons = [],
  suspicionReasons = [],
  outcome,
  steamId,
  nickname = '',
  avatarUrl,
}: ReportBoxProps) {
  const translator = useTranslations('CheaterReport');
  const shareTranslator = useTranslations('Share');
  const locale = useLocale();
  const [canCopyImage, setCanCopyImage] = useState(false);
  const [busyAction, setBusyAction] = useState<'copy' | 'download' | null>(
    null,
  );
  const [feedback, setFeedback] = useState<FeedbackKind>(null);
  const feedbackTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setCanCopyImage(canCopyImageToClipboard());
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(feedbackTimerRef.current);
    },
    [],
  );

  const flashFeedback = (kind: Exclude<FeedbackKind, null>) => {
    setFeedback(kind);
    window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2200);
  };

  const containerStyle =
    'bg-purple-900 rounded-xl bg-clip-padding backdrop-filter backdrop-blur-sm bg-opacity-20 border-2 text-white p-6 mt-8';

  const titleClasses = 'text-2xl font-bold mb-2 flex items-center gap-2';
  const listClasses = 'list-disc pl-6 space-y-1 text-sm text-gray-200';

  const showShareBar = Boolean(steamId && steamId.length > 0);
  const topReasons = pickTopShareReasons(
    outcome,
    suspicionReasons,
    innocenceReasons,
    3,
  );
  const sharePath = showShareBar ? buildPlayerSharePath(locale, steamId!) : '';
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : '';
  const absoluteShareUrl =
    showShareBar && origin
      ? buildPlayerShareUrl(origin, locale, steamId!)
      : sharePath;
  const footerDisplayUrl = absoluteShareUrl.replace(/^https?:\/\//, '');
  const shortText = buildCheaterShortShareText({
    nickname,
    verdictTitle: title,
    icon,
  });
  const intents = showShareBar
    ? buildShareIntentLinks(absoluteShareUrl, shortText)
    : null;

  const handleCopySummary = async () => {
    if (!showShareBar) return;
    const summary = buildCheaterShareText({
      nickname,
      verdictTitle: title,
      icon,
      reasons: topReasons,
      url: absoluteShareUrl,
    });
    const ok = await copyTextToClipboard(summary);
    if (ok) flashFeedback('copied');
  };

  const generatePng = async (): Promise<Blob> =>
    renderCheaterCardPng({
      steamId: steamId!,
      nickname,
      avatarUrl: avatarUrl ?? null,
      outcome,
      verdictTitle: title,
      reasons: topReasons,
      footerUrl: footerDisplayUrl,
      subtitle: shareTranslator('ogCheaterSubtitle'),
    });

  const handleCopyImage = async () => {
    if (!showShareBar || busyAction !== null) return;
    setBusyAction('copy');
    try {
      const blob = await generatePng();
      const copied = await copyPngToClipboard(blob);
      if (copied) {
        flashFeedback('imageCopied');
      } else {
        downloadPngBlob(blob, buildCheaterPngFilename(steamId!));
        flashFeedback('imageDownloaded');
      }
    } catch {
      flashFeedback('imageError');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadImage = async () => {
    if (!showShareBar || busyAction !== null) return;
    setBusyAction('download');
    try {
      const blob = await generatePng();
      downloadPngBlob(blob, buildCheaterPngFilename(steamId!));
      flashFeedback('imageDownloaded');
    } catch {
      flashFeedback('imageError');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className={`${containerStyle} ${borderColorClasses[color]}`}>
      <h2 className={`${titleClasses} ${textColorClasses[color]}`}>
        {icon} {title}
      </h2>
      <p className="mb-3">{description}</p>

      {innocenceReasons.length > 0 && (
        <>
          {outcome === 'inconclusive' && (
            <h3 className="font-semibold mt-3">
              ✅ {translator('positiveFactors')}
            </h3>
          )}
          <ul className={listClasses}>
            {innocenceReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}

      {suspicionReasons.length > 0 && (
        <>
          {outcome === 'inconclusive' && (
            <h3 className="font-semibold mt-3">
              🚩 {translator('negativeFactors')}
            </h3>
          )}
          <ul className={listClasses}>
            {suspicionReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}

      {showShareBar && intents && (
        <div
          data-testid="cheater-share-bar"
          role="group"
          aria-label={shareTranslator('shareResultLabel')}
          className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4"
        >
          <button
            type="button"
            onClick={handleCopySummary}
            className={ACTION_BTN_CLASS}
          >
            {shareTranslator('copySummary')}
          </button>
          {canCopyImage && (
            <button
              type="button"
              onClick={handleCopyImage}
              disabled={busyAction !== null}
              className={ACTION_BTN_CLASS}
            >
              {shareTranslator('copyImage')}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadImage}
            disabled={busyAction !== null}
            className={ACTION_BTN_CLASS}
          >
            {shareTranslator('downloadImage')}
          </button>
          <a
            href={intents.x}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={shareTranslator('shareOnX')}
            className={ACTION_BTN_CLASS}
          >
            <XLogoIcon className="h-3.5 w-3.5" />
            <span>X</span>
          </a>
          <a
            href={intents.whatsApp}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={shareTranslator('shareOnWhatsApp')}
            className={ACTION_BTN_CLASS}
          >
            <WhatsAppLogoIcon className="h-3.5 w-3.5" />
            <span>WhatsApp</span>
          </a>
          <span
            aria-live="polite"
            className={`text-xs font-medium ${
              feedback === 'imageError' ? 'text-red-300' : 'text-emerald-300'
            }`}
          >
            {feedback !== null ? shareTranslator(feedback) : ''}
          </span>
        </div>
      )}
    </div>
  );
}

export default ReportBox;
