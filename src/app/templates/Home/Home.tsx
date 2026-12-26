'use client';

import React, { Suspense, useContext, useLayoutEffect } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';

import targetInfoJsonType, {
  EnrichedUserSummary,
} from '@/@types/targetInfoJsonType';

import QueryToast from '@/app/components/QueryToast';
import PendingLoginRoom from '@/app/components/PendingLoginRoom';

import { HomeDataContext, HomeActionsContext } from './context';
import AntiLoopTokenCapture from './AntiLoopTokenCapture';
import VideoBackground from './sections/VideoBackground';
import MyUserSection from './sections/MyUserSection';
import WelcomeText from './sections/WelcomeText';
import SupportedFormatsSection from './sections/SupportedFormatsSection';

// The two player sections are part of the server-rendered page, so they are
// NOT code-split: while a next/dynamic chunk is in flight next/dynamic
// renders the `loading` fallback instead of the server-rendered markup, the
// section disappears from the DOM and pops back in when the chunk lands.
// On the player page that unmount/remount is a layout shift of its own, and
// worse, the late mount drops the section's skeleton (which grows the
// location card by ~800px) onto a page that already shows the ~6500px
// friends skeleton block - the friends section is then pushed out of the
// viewport, which is the single biggest CLS contributor on the page.
// Rendered in place, the skeleton and the friends block appear in the same
// commit as the profile, so nothing that is already on screen moves.
import LocationSection from './sections/LocationSection';
import FriendsSection from './sections/FriendsSection';

const CheaterReport = dynamic(() => import('./sections/CheaterReport'));
const PostHeroSections = dynamic(() => import('./sections/PostHeroSections'));
const SponsorMe = dynamic(() => import('@/app/components/SponsorMe'), {
  ssr: false,
  loading: () => null,
});
const SupportMe = dynamic(() => import('@/app/components/SupportMe'), {
  ssr: false,
  loading: () => null,
});
const LoginPrompt = dynamic(() => import('@/app/components/LoginPrompt'), {
  ssr: false,
  loading: () => null,
});

export default function Home({
  initialProfile,
}: {
  initialProfile?: EnrichedUserSummary;
}) {
  const data = useContext(HomeDataContext);
  const actions = useContext(HomeActionsContext);
  useLayoutEffect(() => {
    actions?.seedInitialProfile(initialProfile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProfile]);
  if (!data || !actions) {
    throw new Error(
      'Home must be rendered inside HomeProvider (src/app/[locale]/layout.tsx).',
    );
  }
  const {
    closeFriendsJson,
    friendsVisibility,
    targetValue,
    possibleLocationJson,
    targetInfoJson,
    isLoading,
    hasNoDataYet,
    showSponsorMe,
    cheaterData,
    cheaterError,
    showSupportMe,
    showLoginPrompt,
    isReportOpen,
  } = data;
  const {
    onChangeTarget,
    onCloseSponsorMe,
    onCloseSupportMe,
    onCloseLoginPrompt,
    onDismissLoginPrompt,
    retryCheaterReport,
  } = actions;
  const translator = useTranslations('Index');
  const currentYear = new Date().getFullYear();

  // The player route is an ISR page: its static shell is generated without
  // any per-request session data, so `targetInfoJson` is undefined on the
  // first paint and `hasNoDataYet` is true - Home would paint the HOME hero
  // (vertically centered, with the welcome/supported-formats sections) and
  // then swap the whole page for the player layout once the client data
  // landed. That frame-to-frame swap is the "empty-frame -> skeleton -> data
  // collapse" the LHCI CLS gate measures: the representative run measured
  // ~0.62 (budget 0.30) on this tree, against ~0.25 on the pre-ISR tree.
  // A player URL must paint the player layout from the first byte - the
  // sections mount with their skeletons and fill in place - so the hero
  // branch is reserved for the home route.
  //
  // `hasNoDataYet` is exactly "we have no profile AND we are not loading
  // one": on a player route it is FALSE from the first paint (the profile
  // request is in flight, so the player layout + skeletons paint right
  // away) and only becomes TRUE if that request FAILED (an invalid Steam
  // id). That failure used to leave a hybrid page: the home's search box
  // under the player's location/friends headings. Now it settles on the
  // home state - the search box plus the hero - which is what the visitor
  // can actually use.
  const showHomeHero = hasNoDataYet;

  // LCP fix: on the very first render — server-side AND the client's
  // first paint before any layout effect has run — `targetInfoJson` from
  // context is still `undefined` (its initial state comes from the
  // client-only in-memory cache, which is always empty during SSR). That
  // meant MyUserSection rendered UserCardSkeleton in the actual HTML sent
  // to the browser, and the real avatar <img> — our LCP element — only
  // existed after JS downloaded, parsed and hydrated. PageSpeed flagged
  // this directly: "LCP image discoverable from the HTML immediately".
  //
  // `initialProfile` is already fetched server-side (PlayerPage ->
  // getPlayerProfile) specifically for the player this route is
  // rendering, so it's safe to use as a same-render fallback — no effect,
  // no timing gap, so server and client agree on the first paint and
  // there is no hydration mismatch.
  //
  // Scoped ONLY to what MyUserSection needs. LocationSection,
  // FriendsSection, and CheaterReport all keep reading the real
  // `targetInfoJson` from context, completely unchanged — this doesn't
  // touch `hasNoDataYet`, `isLoading`, or any other derived value, and it
  // doesn't affect the seedInitialProfile/getSeededUserInfoJson flow at
  // all: once that effect populates the real `targetInfoJson` in context,
  // this fallback stops being used automatically (targetInfoJson ?? ...
  // just prefers the real value the instant it exists), and the location
  // fills in in-place exactly like it already did before this change.
  const myUserSectionTargetInfoJson: targetInfoJsonType | undefined =
    targetInfoJson ??
    (initialProfile
      ? { profileInfo: initialProfile, targetLocationInfo: {} }
      : undefined);

  // Player wrapper layout mode. Home keeps its exact original box
  // (flow-root + full padding + vertical centering). Player is a flex
  // column with min-h-screen so the sections block (flex-1, below) absorbs
  // leftover space and pins the footer to the viewport bottom on short
  // pages — without absolute positioning, which would take the footer out
  // of flow and reintroduce the CLS it was removed for. NOTE `flow-root`
  // is deliberately absent from the player branch: Tailwind orders it
  // after `flex` in the cascade, so keeping both would silently resolve to
  // display:flow-root and disable the sticky behavior. The player branch
  // also carries no bottom padding: the footer must end flush with the
  // page, and wrapper bottom padding would leave a body-background gap
  // below the full-bleed bar on short pages.
  const wrapperClassName = showHomeHero
    ? 'flow-root absolute top-1/2 transform -translate-y-1/2 pb-8 md:pb-12'
    : 'flex flex-col relative';

  return (
    <main data-testid="home" className="max-h-dvh">
      <Suspense fallback={null}>
        <AntiLoopTokenCapture />
      </Suspense>
      <VideoBackground />
      {/* One-shot landing toasts: /api/watch/confirm (?confirmed=ok|error)
          and the failed Steam callback leg (?auth=error). The toast strips
          its own param. */}
      <QueryToast />
      {/* Login-first waiting room (?login=waiting): the OpenID identity is
          already proven, only the bot friendship is outstanding. Polls the
          pending route until it completes the login by itself; renders
          null without the param. */}
      <PendingLoginRoom />
      {showSponsorMe && (
        <SponsorMe
          onClose={() => onCloseSponsorMe(0)}
          dontAskAgain={() => onCloseSponsorMe(-30)}
        />
      )}
      {showSupportMe && (
        <SupportMe
          onClose={() => onCloseSupportMe(0)}
          dontAskAgain={() => onCloseSupportMe(-50)}
        />
      )}
      {/* Login prompt yields to the monetization modals: only one modal at
          a time, and a user mid-donation/star flow must never be
          interrupted by a login ask. */}
      {showLoginPrompt && !showSponsorMe && !showSupportMe && (
        <LoginPrompt
          onClose={onCloseLoginPrompt}
          dontAskAgain={onDismissLoginPrompt}
        />
      )}
      {/* Mobile: the hero greeting renders NOTHING (space is tight under
          the fixed navbar bar) — but via sr-only, not display:none: this
          block carries the page's only <h1>, so SEO and screen readers
          keep the heading on mobile while nothing paints. sm:not-sr-only
          restores the visible hero on sm+ untouched. */}
      {showHomeHero && (
        <div className="sr-only sm:not-sr-only">
          <WelcomeText />
        </div>
      )}
      {/* Mobile top clearance for the fixed navbar bar (py-2 + h-11 =
          60px band): the player branch starts its content at pt-20 so the
          bar never covers it; the fresh-home branch keeps pt-8 because
          MyUserSection's mt-[15vh] clears the bar (see the load-bearing
          comment there). sm+ restores desktop spacing untouched. */}
      <div
        className={`h-full w-full min-h-screen bg-no-repeat bg-cover px-4 md:px-12 ${showHomeHero ? 'pt-8 md:pt-12' : 'pt-20 sm:pt-8 md:pt-12'} text-white z-20 ${wrapperClassName}`}
      >
        <div className={showHomeHero ? 'min-h-[70dvh]' : undefined}>
          {/* mt-[max(15vh,80px)] is LOAD-BEARING on mobile beyond visual
              rhythm: it is also what clears the fixed navbar bar (~60px
              incl. padding), since the fresh branch keeps the wrapper at
              pt-8 with no other clearance. The 80px floor only binds on
              short/landscape viewports (15vh of a 844px portrait screen is
              ~126px, so portrait is untouched); without it, landscape
              (~56-64px from 15vh alone) would slide under the bar. If this
              value is ever reduced below ~60px of clearance, add explicit
              padding to the wrapper instead. */}
          <MyUserSection
            targetInfoJson={myUserSectionTargetInfoJson}
            isLoading={isLoading.myCard}
            onChangeTarget={onChangeTarget}
            targetValue={targetValue}
            className={showHomeHero ? 'mt-[max(15vh,80px)] sm:mt-[25vh]' : ''}
          />
          {showHomeHero && <SupportedFormatsSection />}
        </div>
        {showHomeHero && <PostHeroSections />}
        {isReportOpen && (
          <CheaterReport
            cheaterData={cheaterData}
            cheaterError={cheaterError}
            nickname={targetInfoJson?.profileInfo?.nickname ?? ''}
            steamId={targetInfoJson?.profileInfo?.steamID ?? ''}
            avatarUrl={targetInfoJson?.profileInfo?.avatar?.large}
            onRetry={retryCheaterReport}
            friendsVisibility={friendsVisibility}
          />
        )}
        {!showHomeHero && (
          // flex-1 + mt-8 (NOT my-8): this block absorbs leftover vertical
          // space to pin the footer down on short pages. Dropping mb-8 keeps
          // the sections→footer gap identical to the old collapsed
          // block-flow value (max(mb-8, mt-12) = mt-12 = 48px): in flex,
          // margins don't collapse, so keeping mb-8 would add 32px here on
          // every player page. Tall pages render pixel-identical.
          <div className="flex flex-col gap-16 mt-8 flex-1">
            <LocationSection
              possibleLocationJson={possibleLocationJson}
              targetInfoJson={targetInfoJson}
              friendsVisibility={friendsVisibility}
              isLoadingProfile={isLoading.myCard}
              isLoadingLocation={isLoading.location}
            />
            <FriendsSection
              closeFriendsJson={closeFriendsJson}
              friendsVisibility={friendsVisibility}
              profileReady={Boolean(targetInfoJson)}
            />
          </div>
        )}
        {/* FOOTER */}
        {/* Full-bleed footer: -mx-4 md:-mx-12 cancels the parent container's
            px-4 md:p-12 horizontal padding so the bar spans edge-to-edge while
            staying relative (in flow) — the P2 CLS fix requires it NOT to be
            absolutely positioned. Keep these margins in sync if the parent's
            horizontal padding ever changes. mt-12 is load-bearing too: the
            player wrapper is flex-col (sticky footer), where margins don't
            collapse, and the sections block above carries mt-8 WITHOUT mb-8
            precisely so this gap stays 48px as before. */}
        <footer className="relative -mx-4 md:-mx-12 mt-12 py-6 text-center text-gray-400 text-sm border-t border-gray-700 bg-gray-800">
          <p>
            © {currentYear} SteamReveal. {translator('footer.rights')}
          </p>
          <p>
            {translator('footer.madeWith')}{' '}
            <a
              href="https://github.com/Berchez/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-300 underline"
            >
              Berchez
            </a>
          </p>
        </footer>
      </div>
    </main>
  );
}
