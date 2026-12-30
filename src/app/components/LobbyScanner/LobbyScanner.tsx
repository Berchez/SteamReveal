'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import CountryFlag from '@/app/components/CountryFlag';
import { copyTextToClipboard } from '@/app/components/ShareBar/shareLinks';
import {
  isAllowedSteamAvatarUrl,
  OUTCOME_CARD_PALETTE,
  OUTCOME_TITLE_KEYS,
} from '@/lib/cheaterShareMeta';
import { countryDisplayName } from '@/lib/countryFlag';
import type {
  LobbyTopCity,
  VerifiedCheaterVerdict,
} from '@/lib/analytics/types';
import useGamersClubName from '@/app/components/UserQuickLinks/useGamersClubName';
import {
  extractFaceitMatchId,
  extractSteamUrlsFromHtml,
  isOfficialValveStatusWithoutIds,
} from '@/lib/lobby/parseLobbyInput';

const STEAM_COPLAY_URL = 'https://steamcommunity.com/my/friends/coplay';

interface LobbyPlayerRow {
  steamId: string;
  nickname: string;
  avatarUrl: string | null;
  countryCode: string | null;
  accountCreatedAt: string | null;
  accountAgeYears: number | null;
  isPublic: boolean;
  vacBanned: boolean;
  vacBans: number;
  gameBans: number;
  daysSinceLastBan: number;
  economyBan: string | null;
  verdict: VerifiedCheaterVerdict | null;
  gcName?: string | null;
  realName?: string | null;
  topCity?: LobbyTopCity | null;
  faceitLevel?: number | null;
  teamName?: string | null;
}

function LobbyRealNameCell({
  steamId,
  cachedGcName,
  steamRealName,
  emptyLabel,
}: {
  steamId: string;
  cachedGcName: string | null | undefined;
  steamRealName: string | null | undefined;
  emptyLabel: string;
}) {
  const { name, isLoading } = useGamersClubName(steamId, {
    enabled: !cachedGcName,
  });
  const displayName = cachedGcName || name || steamRealName;
  if (displayName) {
    return (
      <span className="max-w-[160px] truncate text-xs font-medium text-purple-200" title={displayName}>
        {displayName}
      </span>
    );
  }
  if (isLoading) {
    return (
      <span className="inline-block h-3.5 w-16 animate-pulse rounded bg-purple-900/50" />
    );
  }
  return <span className="text-xs text-gray-500">{emptyLabel}</span>;
}

interface LobbyResponse {
  players: LobbyPlayerRow[];
  unresolved: string[];
  truncatedCount: number;
}

interface LobbyErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}

export default function LobbyScanner() {
  const t = useTranslations('Lobby');
  const tCheater = useTranslations('CheaterReport');
  const locale = useLocale();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pastedCount, setPastedCount] = useState<number | null>(null);
  const [result, setResult] = useState<LobbyResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const html = event.clipboardData?.getData('text/html') ?? '';
    const extracted = extractSteamUrlsFromHtml(html);
    if (extracted.length > 0) {
      event.preventDefault();
      setInput(extracted.join('\n'));
      setError(null);
      setPastedCount(extracted.length);
      return;
    }
    setPastedCount(null);
  };

  const handleScan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!input.trim()) {
      setError(t('emptyError'));
      return;
    }
    if (!extractFaceitMatchId(input) && isOfficialValveStatusWithoutIds(input)) {
      setError(t('valveStatusError'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/lobby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input }),
      });
      if (!res.ok) {
        const errBody = (await res
          .json()
          .catch(() => null)) as LobbyErrorPayload | null;
        const errCode = errBody?.error?.code;
        if (errCode === 'VALVE_STATUS_NO_IDS') {
          setError(t('valveStatusError'));
        } else if (errCode === 'FACEIT_MATCH_NOT_FOUND') {
          setError(t('faceitNotFoundError'));
        } else {
          setError(res.status === 400 ? t('emptyError') : t('genericError'));
        }
        return;
      }
      const data = (await res.json()) as LobbyResponse;
      setResult(data);
    } catch {
      setError(t('genericError'));
    } finally {
      setLoading(false);
    }
  };

  const handleClear = () => {
    setInput('');
    setResult(null);
    setError(null);
    setPastedCount(null);
  };

  const handleCopySummary = async () => {
    if (!result || result.players.length === 0) return;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const lines = result.players.map((p) => {
      const totalBans = p.vacBans + p.gameBans;
      const banLabel =
        totalBans > 0
          ? `🚨 ${t('banSummary', { count: totalBans, days: p.daysSinceLastBan })}`
          : `✅ ${t('banClean')}`;
      const faceitLabel =
        typeof p.faceitLevel === 'number'
          ? ` | ${t('faceitLevelBadge', { level: p.faceitLevel })}`
          : '';
      const resolvedRealName = p.gcName || p.realName;
      const realNameLabel = resolvedRealName ? ` | ${resolvedRealName}` : '';
      const cityLabel = p.topCity
        ? ` | ${p.topCity.cityName} (${Math.round(p.topCity.probability)}%)`
        : '';
      const verdictLabel = p.verdict
        ? ` | ${tCheater(OUTCOME_TITLE_KEYS[p.verdict.outcome])} (${Math.round(p.verdict.score * 100)}%)`
        : '';
      return `• ${p.nickname} (${p.steamId}) — ${banLabel}${realNameLabel}${cityLabel}${faceitLabel}${verdictLabel}`;
    });
    const text = `${t('summaryHeader', { count: result.players.length })}\n${lines.join('\n')}\n\n${origin}/${locale}/lobby`;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const totalBansCount = result
    ? result.players.filter((p) => p.vacBanned || p.gameBans > 0).length
    : 0;
  const savedVerdictsCount = result
    ? result.players.filter((p) => p.verdict !== null).length
    : 0;
  const newAccountsCount = result
    ? result.players.filter(
        (p) => p.accountAgeYears !== null && p.accountAgeYears < 1,
      ).length
    : 0;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-20 text-white sm:pt-24">
      <div className="mb-6">
        <Link
          href={`/${locale}`}
          className="text-sm text-purple-300 transition hover:text-purple-200 hover:underline"
        >
          {t('backHome')}
        </Link>
        <h1 className="mt-3 text-3xl font-bold text-white sm:text-4xl">
          {t('title')}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-gray-300 sm:text-base">
          {t('subtitle')}
        </p>
      </div>

      <form
        onSubmit={handleScan}
        className="rounded-2xl border border-purple-500/30 bg-[#1a152c]/80 p-5 shadow-xl backdrop-blur-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-400/20 bg-purple-950/30 px-3.5 py-2.5 text-xs text-purple-100 sm:text-sm">
          <span className="text-gray-200">{t('recentPlayersHint')}</span>
          <a
            href={STEAM_COPLAY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center rounded-lg border border-purple-400/50 bg-purple-700/40 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-600/60"
          >
            {t('recentPlayersCta')}
          </a>
        </div>
        <textarea
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setPastedCount(null);
          }}
          onPaste={handlePaste}
          placeholder={t('placeholder')}
          rows={6}
          aria-label={t('title')}
          className="w-full rounded-xl border border-purple-400/30 bg-[#110e1f] p-4 font-mono text-xs text-gray-100 placeholder-gray-500 focus:border-purple-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/60 sm:text-sm"
        />
        {pastedCount !== null && (
          <p role="status" className="mt-2 text-xs text-emerald-300 sm:text-sm">
            {t('pastedFromHtmlNote', { count: pastedCount })}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-purple-500 disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? t('scanning') : t('scanButton')}
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="rounded-xl border border-gray-600 px-4 py-2.5 text-sm font-medium text-gray-200 transition hover:border-gray-400"
          >
            {t('clearButton')}
          </button>
          {result && result.players.length > 0 && (
            <button
              type="button"
              onClick={handleCopySummary}
              className="ml-auto rounded-xl border border-purple-400/40 bg-purple-950/60 px-4 py-2.5 text-sm font-semibold text-purple-100 transition hover:bg-purple-800/60"
            >
              {copied ? t('copied') : t('copySummary')}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-400">
            {error}
          </p>
        )}
      </form>

      {result && (
        <div className="mt-8 space-y-5">
          {result.truncatedCount > 0 && (
            <p className="rounded-xl border border-yellow-500/40 bg-yellow-950/40 px-4 py-2.5 text-sm text-yellow-200">
              {t('truncatedNote', { count: result.truncatedCount })}
            </p>
          )}
          {result.unresolved.length > 0 && (
            <p className="rounded-xl border border-gray-600 bg-gray-900/60 px-4 py-2.5 text-sm text-gray-300">
              {t('unresolvedNote', { items: result.unresolved.join(', ') })}
            </p>
          )}

          {/* KPI strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-purple-500/30 bg-[#1a152c]/80 p-4">
              <p className="text-xs text-gray-400">{t('kpiTotal')}</p>
              <p className="mt-1 text-2xl font-bold text-white">
                {result.players.length}
              </p>
            </div>
            <div className="rounded-xl border border-red-500/30 bg-[#1a152c]/80 p-4">
              <p className="text-xs text-gray-400">{t('kpiBans')}</p>
              <p className="mt-1 text-2xl font-bold text-red-400">
                {totalBansCount}
              </p>
            </div>
            <div className="rounded-xl border border-purple-400/30 bg-[#1a152c]/80 p-4">
              <p className="text-xs text-gray-400">{t('kpiVerdicts')}</p>
              <p className="mt-1 text-2xl font-bold text-purple-300">
                {savedVerdictsCount}
              </p>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-[#1a152c]/80 p-4">
              <p className="text-xs text-gray-400">{t('kpiNewAccounts')}</p>
              <p className="mt-1 text-2xl font-bold text-amber-300">
                {newAccountsCount}
              </p>
            </div>
          </div>

          {/* Comparison table */}
          <div className="overflow-x-auto rounded-2xl border border-purple-500/30 bg-[#171226]/90 shadow-xl">
            <table className="w-full min-w-[920px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs uppercase tracking-wide text-gray-400">
                  <th className="px-4 py-3">{t('colPlayer')}</th>
                  <th className="px-4 py-3">{t('colGcName')}</th>
                  <th className="px-4 py-3">{t('colCity')}</th>
                  <th className="px-4 py-3">{t('colAge')}</th>
                  <th className="px-4 py-3">{t('colBans')}</th>
                  <th className="px-4 py-3">{t('colVerdict')}</th>
                  <th className="px-4 py-3 text-right">{t('colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {result.players.map((p) => {
                  const totalBans = p.vacBans + p.gameBans;
                  const countryName = p.countryCode
                    ? countryDisplayName(p.countryCode, locale)
                    : null;
                  const palette = p.verdict
                    ? OUTCOME_CARD_PALETTE[p.verdict.outcome]
                    : null;
                  return (
                    <tr
                      key={p.steamId}
                      data-testid="lobby-player-row"
                      className="transition hover:bg-purple-500/5"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {isAllowedSteamAvatarUrl(p.avatarUrl) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.avatarUrl}
                              alt={p.nickname}
                              width={40}
                              height={40}
                              className="h-10 w-10 rounded-lg border border-purple-500/30 object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-800 text-sm font-bold text-white">
                              {(p.nickname.charAt(0) || 'S').toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 font-semibold text-white">
                              <span className="truncate">{p.nickname}</span>
                              {p.countryCode && countryName && (
                                <CountryFlag
                                  code={p.countryCode}
                                  label={countryName}
                                />
                              )}
                              {typeof p.faceitLevel === 'number' && (
                                <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-orange-300">
                                  {t('faceitLevelBadge', {
                                    level: p.faceitLevel,
                                  })}
                                </span>
                              )}
                              {!p.isPublic && (
                                <span className="rounded bg-gray-700 px-1.5 py-0.5 text-[10px] font-medium text-gray-300">
                                  {t('privateProfile')}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-mono text-xs text-gray-400">
                                {p.steamId}
                              </p>
                              {p.teamName && (
                                <span className="rounded bg-purple-900/50 px-1.5 py-0.5 text-[10px] font-medium text-purple-200">
                                  {p.teamName}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <LobbyRealNameCell
                          steamId={p.steamId}
                          cachedGcName={p.gcName}
                          steamRealName={p.realName}
                          emptyLabel={t('gcNameNone')}
                        />
                      </td>
                      <td className="px-4 py-3">
                        {p.topCity ? (
                          <div className="flex items-center gap-1.5 text-xs text-gray-200">
                            {p.topCity.countryCode && (
                              <CountryFlag
                                code={p.topCity.countryCode}
                                label={
                                  countryDisplayName(
                                    p.topCity.countryCode,
                                    locale,
                                  ) || p.topCity.countryCode
                                }
                              />
                            )}
                            <span className="truncate">
                              {p.topCity.cityName}
                            </span>
                            <span className="shrink-0 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-purple-200">
                              {t('cityProbability', {
                                probability: Math.round(p.topCity.probability),
                              })}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-500">
                            {t('cityNone')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {p.accountAgeYears === null && (
                          <span className="text-gray-500">{t('ageHidden')}</span>
                        )}
                        {p.accountAgeYears !== null && p.accountAgeYears < 1 && (
                          <span className="rounded-full bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-300">
                            {t('ageNew')}
                          </span>
                        )}
                        {p.accountAgeYears !== null && p.accountAgeYears >= 1 && (
                          <span className="text-gray-200">
                            {t('ageYears', {
                              years: p.accountAgeYears.toFixed(1),
                            })}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {totalBans > 0 ? (
                          <span className="rounded-full bg-red-500/20 px-2.5 py-1 text-xs font-semibold text-red-300">
                            {t('banSummary', {
                              count: totalBans,
                              days: p.daysSinceLastBan,
                            })}
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300">
                            {t('banClean')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {p.verdict && palette ? (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold"
                            style={{
                              backgroundColor: palette.badgeBg,
                              color: palette.badgeText,
                            }}
                          >
                            <span>
                              {tCheater(OUTCOME_TITLE_KEYS[p.verdict.outcome])}
                            </span>
                            <span className="opacity-80">
                              {Math.round(p.verdict.score * 100)}%
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-gray-500">
                            {t('verdictNone')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/${locale}/player/${p.steamId}`}
                          className="inline-block rounded-lg border border-purple-400/40 bg-purple-700/30 px-3 py-1.5 text-xs font-semibold text-purple-100 transition hover:bg-purple-600/50"
                        >
                          {t('investigate')}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
