/* eslint-disable no-useless-escape --
 * This file embeds a real browser <script> (regex literals, CSS, etc.)
 * verbatim inside TS template-literal constants. ESLint parses that
 * content as plain TS string data and flags escapes like \/ (regex
 * delimiter) and \- (char-class hyphen) as "useless" -- they are NOT
 * useless: they are load-bearing escapes required by the actual browser
 * JS that runs once this string becomes analytics.html again. Auto-fixing
 * them would corrupt that runtime JS (e.g. turning the CSV-injection
 * guard's [=+\-@] into the char-class range [=+-@], or breaking the
 * safeProfileLink URL-scheme regex into a JS comment -- see the incident
 * note below). Do not accept an autofix for this rule in this file.
 */
/**
 * Static HTML/CSS/JS shell for the analytics dashboard.
 *
 * THIS FILE IS THE ONLY SOURCE OF TRUTH for the dashboard's markup,
 * styling, and client-side behavior. The dashboard route
 * (src/app/api/analytics/dashboard/route.ts) serves the ENTIRE shell via
 * buildAnalyticsHtml(), regenerated on every request from the current
 * getDashboardHistory() window + getDashboardStats() aggregates (plus the
 * Watch/funnel/modal halves), so hand-editing any served HTML has no lasting
 * effect — the next request silently overwrites it with whatever this file
 * currently says. If you want to change the dashboard's look or behavior,
 * edit the HEAD/TAIL templates below, not a generated file.
 *
 * IMPORTANT -- how this file must be edited:
 * The content below is embedded as escaped template-literal string data,
 * not run directly as the browser script it represents. That distinction
 * bit us once already: a previous version of this file had
 * *single*-backslash regex escapes (e.g. \/\/, \-) that are correct in
 * a normal .js file but are NOT correct inside a TS template literal --
 * a lone backslash before a character with no special meaning (like / or
 * -) is silently DROPPED by the template-literal parser. That turned
 * safeProfileLink's URL-scheme check (/^https?:\/\//i) into
 * /^https?:///i, which -- once written into the real <script> tag and
 * parsed by a browser -- splits into the regex /^https?:/ followed by a
 * `//` comment that swallows the rest of the line, making
 * isSafe always true and silently reintroducing the XSS bug.
 * The csvSafeCell guar was hit the same way ([=+\-@]
 * became the char-class range [=+-@]).
 *
 * DO NOT hand-edit HEAD/TAIL by pasting new JS in and manually doubling
 * backslashes -- it's exactly how the bug above happened. Instead:
 *   1. Edit the dashboard's actual <script>/CSS/HTML somewhere you can
 *      run it directly (e.g. a scratch .html file, or analytics.html
 *      itself as a *scratch pad*, knowing the next real write ignores it).
 *   2. Regenerate HEAD/TAIL from that verified-working source
 *      programmatically (split on the <script id="db"> markers, then
 *      JSON.stringify() -- or an escaper that handles backslash/backtick/
 *      ${{}} -- rather than hand-typing escapes).
 *   3. Confirm by actually requiring/evaluating the resulting file and
 *      diffing the runtime string against the source you started from --
 *      not just eyeballing it -- before committing.
 *
 * Split in six around the data blocks: HEAD ends right after the
 * `<script id="db">` opening tag, the entries array follows, then WATCH_MID
 * closes it and opens `<script id="watch-db">`, then the watch JSON, then
 * FUNNEL_DB_MID opens `<script id="login-funnel-db">`, then the funnel
 * JSON, then MODAL_DB_MID opens `<script id="modal-stats-db">`, then the
 * modal JSON, then STATS_DB_MID opens `<script id="dashboard-stats-db">`,
 * then the search-stats JSON, then TAIL (which starts at the stats block's
 * closing tag). buildAnalyticsHtml() joins the parts around the five
 * serialized payloads.
 */

import { CHEATER_OUTCOME_THRESHOLDS_PERCENT } from '@/lib/cheaterOutcomeBands';

// Build-time alias so the interpolated template below reads cleanly. The
// values land in the served <script> as plain numbers — no runtime import
// exists in the browser, the numbers are baked into the string.
const BANDS = CHEATER_OUTCOME_THRESHOLDS_PERCENT;

export const ANALYTICS_DASHBOARD_HEAD = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Steam Friend Finder — Analytics</title>
<style>
  :root {
    --bg: #0f1115;
    --panel: #171a21;
    --border: #2a2e37;
    --text: #e6e8eb;
    --muted: #8b93a1;
    --accent: #4fa3ff;
    --accent2: #7ee0c3;
    --accent3: #ffb454;
    --accent4: #ff6b9e;
    --accent5: #a78bfa;
    --danger: #ff6b6b;
    --safe: #7ee081;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif;
  }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .subtitle { color: var(--muted); font-size: 13px; margin-bottom: 24px; }

  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 12px;
    margin-bottom: 24px;
  }
  .stat-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
  }
  .stat-card .value { font-size: 22px; font-weight: 600; }
  .stat-card .label { font-size: 12px; color: var(--muted); margin-top: 2px; }

  .panel {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px;
    margin-bottom: 24px;
  }
  .panel h2 {
    font-size: 14px;
    margin: 0 0 4px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .panel .panel-note { font-size: 11px; color: var(--muted); margin: 0 0 12px; }

  .charts-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 16px;
    margin-bottom: 24px;
  }
  .charts-grid .panel { margin-bottom: 0; }

  .chart-with-legend { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }

  .legend { list-style: none; margin: 0; padding: 0; font-size: 12px; flex: 1 1 140px; min-width: 120px; }
  .legend li { display: flex; align-items: center; gap: 6px; padding: 3px 0; }
  .legend .swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; flex: none; }
  .legend .val { margin-left: auto; color: var(--muted); padding-left: 8px; }

  /* svgBarChart now renders the SVG at exactly the container size (1:1
     with the viewBox), so this width:100%/height:auto only acts as a
     visual safety net between a window resize and the next re-render
     (which happens debounced) — it keeps scaling uniform (no stretching
     X and Y differently) in that interval. */
  .bar-chart-svg { display: block; width: 100%; height: auto; }
  .bar-rect { cursor: pointer; transition: opacity 0.1s ease; }
  .bar-rect:hover { opacity: 0.8; }

  .chart-tooltip {
    position: fixed;
    display: none;
    pointer-events: none;
    z-index: 1000;
    background: #1c2029;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    color: var(--text);
    white-space: nowrap;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  }
  .chart-tooltip .tt-label { color: var(--muted); margin-right: 6px; }

  .bar-legend {
    list-style: none;
    margin: 10px 0 0;
    padding: 10px 0 0;
    border-top: 1px solid var(--border);
    display: flex;
    flex-wrap: wrap;
    gap: 6px 18px;
    font-size: 12px;
  }
  .bar-legend li { display: flex; align-items: center; gap: 6px; max-width: 100%; }
  .bar-legend .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; display: inline-block; }
  .bar-legend-label { color: var(--text); }
  .bar-legend-value { color: var(--muted); }

  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }

  input#filter, input#cheater-filter {
    flex: 1 1 240px;
    padding: 8px 10px;
    background: #0f1115;
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text);
    font-size: 13px;
  }

  button.btn {
    background: #1c2029;
    border: 1px solid var(--border);
    color: var(--text);
    padding: 8px 14px;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
  }
  button.btn:hover { border-color: var(--accent); color: var(--accent); }

  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 500; font-size: 12px; white-space: nowrap; }
  tr:hover td { background: #1c2029; }

  /* Long tables scroll instead of stretching the page; the header sticks
     so the column meaning stays visible while scrolling. */
  .table-scroll { max-height: 480px; overflow: auto; }
  .table-scroll thead th { position: sticky; top: 0; background: var(--panel); z-index: 1; }
  th.sortable { cursor: pointer; user-select: none; }
  th.sortable:hover { color: var(--text); }
  th.sort-asc::after { content: ' \\25B2'; font-size: 10px; }
  th.sort-desc::after { content: ' \\25BC'; font-size: 10px; }

  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }

  .rank-list { list-style: none; margin: 0; padding: 0; }
  .rank-list li { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid var(--border); font-size: 13px; gap: 8px; }
  .rank-list li:last-child { border-bottom: none; }
  .rank-list .count { color: var(--muted); white-space: nowrap; }

  .badge {
    display: inline-block;
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    background: #1c2029;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .badge.risk-low { color: var(--safe); border-color: var(--safe); }
  .badge.risk-mid { color: var(--accent3); border-color: var(--accent3); }
  .badge.risk-high { color: var(--danger); border-color: var(--danger); }

  details summary { cursor: pointer; color: var(--accent); }
  details ul { margin: 8px 0 0; padding-left: 18px; }
  details li { margin-bottom: 4px; }

  .empty { color: var(--muted); font-size: 13px; padding: 12px 0; }
  .muted-small { color: var(--muted); font-size: 11px; }
</style>
</head>
<body>

<div class="chart-tooltip" id="chart-tooltip"></div>

<h1>Steam Friend Finder — Analytics</h1>
<div class="subtitle">Search history, profiles, friends and behavior signals</div>

<div class="stats" id="stats"></div>

<div class="charts-grid">
  <div class="panel">
    <h2>Searches per day</h2>
    <p class="panel-note">Last 30 days</p>
    <div id="chart-by-day"></div>
  </div>

  <div class="panel">
    <h2>Searches by hour of day</h2>
    <p class="panel-note">Local time of each search, all days combined</p>
    <div id="chart-by-hour"></div>
  </div>

  <div class="panel">
    <h2>Searcher language</h2>
    <p class="panel-note">Requester locale (next-intl)</p>
    <div id="chart-locale" class="chart-with-legend"></div>
  </div>

  <div class="panel">
    <h2>Browser language</h2>
    <p class="panel-note">Browser language (navigator.language)</p>
    <div id="chart-browser-lang" class="chart-with-legend"></div>
  </div>

  <div class="panel">
    <h2>Device</h2>
    <p class="panel-note">Mobile vs. desktop</p>
    <div id="chart-device" class="chart-with-legend"></div>
  </div>

  <div class="panel">
    <h2>Searcher countries</h2>
    <p class="panel-note">Top countries + "others"</p>
    <div id="chart-country"></div>
  </div>

  <div class="panel">
    <h2>Cheater probability</h2>
    <p class="panel-note">Score histogram, colored by outcome band (band totals below)</p>
    <div id="chart-cheater"></div>
  </div>

  <div class="panel" style="grid-column: 1 / -1;">
    <h2>Most predicted target locations</h2>
    <p class="panel-note">#1 location guess (friend-based geolocation) per search</p>
    <div id="chart-locations"></div>
  </div>

  <div class="panel" style="grid-column: 1 / -1;">
    <h2>Most played games — Average per Searched Profile</h2>
    <p class="panel-note">Top 20 games: total game hours / total searched profiles (dilutes popularity)</p>
    <div id="chart-games-per-profile"></div>
  </div>

  <div class="panel" style="grid-column: 1 / -1;">
    <h2>Most played games — Engagement Average</h2>
    <p class="panel-note">Top 20 games: total game hours / number of profiles that played it (measures intensity)</p>
    <div id="chart-games-engagement"></div>
  </div>
</div>

<div class="panel">
  <h2>Cheater reports</h2>
  <p class="panel-note">Every computed report, highest score first</p>
  <div class="toolbar">
    <input id="cheater-filter" type="text" placeholder="Filter by nickname, SteamID, outcome, country..." />
  </div>
  <div class="table-scroll">
  <table id="cheater-table">
    <thead>
      <tr>
        <th data-sort="date" data-sort-dir="desc">Date</th>
        <th data-sort="profile" data-sort-dir="asc">Profile</th>
        <th>SteamID</th>
        <th data-sort="score" data-sort-dir="desc">Score</th>
        <th data-sort="outcome" data-sort-dir="desc">Outcome</th>
        <th data-sort="banned" data-sort-dir="desc">Banned friends</th>
        <th data-sort="friends" data-sort-dir="desc">Friends analyzed</th>
        <th data-sort="computed" data-sort-dir="desc">Computed at</th>
      </tr>
    </thead>
    <tbody id="cheater-body"></tbody>
  </table>
  </div>
  <div class="empty" id="cheater-empty-msg" style="display:none;">No cheater reports computed yet.</div>
</div>

<div class="charts-grid">
  <div class="panel">
    <h2>Active Counter-Strike</h2>
    <p class="panel-note">Profiles where CS has ≥300 hours OR is the most played game</p>
    <div id="chart-cs-active"></div>
  </div>

  <div class="panel">
    <h2>Most searched profiles</h2>
    <ul class="rank-list" id="top-profiles"></ul>
  </div>

  <div class="panel">
    <h2>Most frequent friends</h2>
    <ul class="rank-list" id="top-friends"></ul>
  </div>
</div>

<h1 style="margin-top: 8px;">Watch</h1>
<p class="subtitle">Opt-in Steam-profile monitoring: counts, locales, bot deliveries and current status (read from the watch tables — no extra writes)</p>

<div class="stats" id="watch-stats"></div>

<div class="charts-grid">
  <div class="panel">
    <h2>Signups per day</h2>
    <p class="panel-note">Watch accounts created, last 30 days</p>
    <div id="chart-watch-signups"></div>
  </div>

  <div class="panel">
    <h2>Watcher locales</h2>
    <p class="panel-note">Requester locale at signup (accounts — one row per user)</p>
    <div id="chart-watch-locales" class="chart-with-legend"></div>
  </div>

  <div class="panel">
    <h2>Bot deliveries per day</h2>
    <p class="panel-note">Sent events, all lanes combined, last 30 days</p>
    <div id="chart-watch-deliveries"></div>
  </div>

  <div class="panel">
    <h2>Delivery totals</h2>
    <p class="panel-note">Sent vs dropped, all time by lane</p>
    <ul class="rank-list" id="watch-delivery-totals"></ul>
  </div>
</div>

<h1 style="margin-top: 8px;">Steam login funnel</h1>
<p class="subtitle">Navbar sign-in clicks vs completed logins, per anonymous session (no user ids)</p>

<div class="stats" id="login-funnel-stats"></div>

<h1 style="margin-top: 8px;">SponsorMe</h1>
<p class="subtitle">Star-prompt modal: displays vs CTA clicks vs closes vs never-show-again, all time</p>

<div class="stats" id="modal-sponsor-stats"></div>

<h1 style="margin-top: 8px;">SupportMe</h1>
<p class="subtitle">Donation-prompt modal: displays vs CTA clicks (raw: Stripe/Steam links + PIX/trade-URL copies, repeats included) vs closes vs never-show-again, all time</p>

<div class="stats" id="modal-support-stats"></div>

<h1 style="margin-top: 8px;">Login prompt</h1>
<p class="subtitle">Sign-in-prompt modal: displays vs CTA clicks vs closes (X or Esc) vs never-show-again, all time</p>

<div class="stats" id="modal-login-prompt-stats"></div>

<div class="panel">
  <h2>Search history</h2>
  <p class="panel-note" id="history-window-note"></p>
  <div class="toolbar">
    <input id="filter" type="text" placeholder="Filter by nickname, SteamID, GC name, country, language… (showing window)" />
    <button class="btn" id="export-csv">⬇ Export CSV</button>
  </div>
  <div class="table-scroll">
  <table id="searches-table">
    <thead>
      <tr>
        <th data-sort="date" data-sort-dir="desc">Date</th>
        <th data-sort="profile" data-sort-dir="asc">Searched profile</th>
        <th>GC name</th>
        <th data-sort="friends" data-sort-dir="desc">Friends</th>
        <th data-sort="location" data-sort-dir="asc">Predicted location</th>
        <th data-sort="cheater" data-sort-dir="desc">Cheater</th>
        <th>Origin</th>
        <th data-sort="duration" data-sort-dir="desc">Duration</th>
      </tr>
    </thead>
    <tbody id="searches-body"></tbody>
  </table>
  </div>
  <div class="empty" id="empty-msg" style="display:none;">No searches recorded yet.</div>
</div>

<!--
  This JSON block IS the "database". It is read and rewritten
  programmatically (see analytics.ts) — do not hand-edit
  unless you know what you are doing.

  New fields (requesterLocale, requesterCountry, device, locationGuess,
  cheater, durationMs, friends[].probability/mutualCount, etc.) are
  OPTIONAL. Old entries simply don't have them — that is expected,
  not an error, and all the code below treats that as "no data yet".

  The second block below (<script id="watch-db">, inserted by
  buildAnalyticsHtml between this block's closing tag and TAIL) carries
  the Watch aggregates (or null when those reads failed) — same rules.
  The third block (<script id="login-funnel-db">, after the watch block)
  carries the login-funnel aggregates (or null) — same rules.
  The fourth block (<script id="modal-stats-db">, after the funnel block)
  carries the promo-modal aggregates (or null) — same rules.
  The fifth block (<script id="dashboard-stats-db">, after the modal
  block) carries the pre-aggregated search stats (or null) — same rules.
-->
<script type="application/json" id="db">`;

export const ANALYTICS_DASHBOARD_TAIL = `</script>

<script>
(function () {
  // ---------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Only ever render profile.steamUrl (and similar user-controlled fields)
  // as a clickable <a href>. escapeHtml() alone does not stop a
  // "javascript:" / "data:" scheme from being stored and later clicked.
  // Ideally this would also be scoped to https://steamcommunity.com/, but
  // at minimum we require an http(s) scheme.
  function safeProfileLink(url, label) {
    // NOTE: the doubled backslashes on the next line are load-bearing, NOT
    // a typo: this block lives inside a TS template literal, so a doubled
    // backslash-slash is what arrives at the browser as an escaped slash.
    // Halving them silently turns the scheme check into a bare prefix test
    // plus a // comment (see the incident note in this file's header) --
    // pinned by the escape-guard test. (No backticks/braces in this note:
    // they would need escaping inside the template literal.)
    var isSafe = typeof url === 'string' && /^https?:\\/\\//i.test(url);
    // noreferrer pairs with the route's Referrer-Policy header: profile
    // links must never carry the dashboard URL (bookmarkable ?key=) outward.
    return isSafe
      ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
      : label;
  }

  // Steam nicknames (and GC names) are third-party-controlled strings.
  // Excel/Google Sheets treat a cell starting with =, +, -, or @ as a
  // formula, which is a known CSV-injection vector (e.g. a nickname like
  // "=cmd|'/c calc'!A0"). Prefixing such cells with a single quote forces
  // spreadsheet apps to treat them as literal text instead of evaluating
  // them. Applied to every cell in the CSV export, not just nickname/GC
  // name, since it's cheap and any field could theoretically start with
  // one of these characters.
  function csvSafeCell(value) {
    var s = String(value);
    return /^[\\s]*[=+\\-@\\t\\r]/.test(s) ? "'" + s : s;
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleString('pt-BR');
    } catch (e) {
      return iso;
    }
  }

  function dayKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // Flags are just Unicode regional-indicator pairs built from the 2-letter
  // ISO code, so this works for any country without a lookup table.
  function flagEmoji(cc) {
    if (!cc || typeof cc !== 'string' || cc.length !== 2) return '';
    var chars = cc.toUpperCase().split('').map(function (c) {
      return 127397 + c.charCodeAt(0);
    });
    try {
      return String.fromCodePoint.apply(null, chars);
    } catch (e) {
      return '';
    }
  }

  // Risk badge for a normalized 0-100 cheater score. The color derives from
  // cheaterBandIndex (same single source of truth as the Outcome column and
  // the chart buckets): bands 0-1 (Very trusted/Innocent) read low/green,
  // band 2 (Inconclusive) mid/amber, bands 3-4 (Suspect/Highly suspect)
  // high/red — so the badge can never drift from the outcome label the way
  // fixed 60/30 cuts would. (cheaterBandIndex is declared further below but
  // hoisted, and every call happens after the full script evaluates.)
  function riskBadge(score) {
    if (typeof score !== 'number') return '<span class="badge">—</span>';
    var idx = cheaterBandIndex(score);
    var cls = idx >= 3 ? 'risk-high' : idx === 2 ? 'risk-mid' : 'risk-low';
    return '<span class="badge ' + cls + '">' + score.toFixed(0) + '%</span>';
  }

  // Normalizes a cheater score that may be either a fraction (0-1) or a percent (0-100)
  function normalizeScore(raw) {
    if (typeof raw !== 'number' || isNaN(raw)) return NaN;
    return raw <= 1 ? raw * 100 : raw;
  }

  // Formats a location which can be either a string or an object produced by
  // getCitiesNames() ({ cityName, stateName, countryName, countryCode }).
  function formatLocation(loc) {
    if (!loc) return '';
    if (typeof loc === 'string') return loc;
    var parts = [];
    if (loc.cityName) parts.push(loc.cityName);
    if (loc.stateName) parts.push(loc.stateName);
    if (loc.countryName) parts.push(loc.countryName);
    if (parts.length) return parts.join(', ');
    if (loc.countryCode) return loc.countryCode;
    return JSON.stringify(loc);
  }

  function topNPlusOthers(counts, n) {
    var arr = Object.keys(counts).map(function (k) { return { label: k, value: counts[k] }; });
    arr.sort(function (a, b) { return b.value - a.value; });
    if (arr.length <= n) return arr;
    var top = arr.slice(0, n);
    var restSum = arr.slice(n).reduce(function (s, d) { return s + d.value; }, 0);
    if (restSum > 0) top.push({ label: 'others', value: restSum });
    return top;
  }

  var PALETTE = ['#4fa3ff', '#7ee0c3', '#ffb454', '#ff6b9e', '#a78bfa', '#5cd6c0', '#e0c15c', '#8b93a1'];

  function debounce(fn, wait) {
    var timer;
    return function () {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(null, args); }, wait);
    };
  }

  // Real width (in px) of the chart container. We used to hardcode width=700
  // and stretch the SVG to 100% with preserveAspectRatio="none" — that
  // scales X and Y by different factors whenever the panel isn't
  // exactly 700px (which in a responsive grid is practically never),
  // squeezing/stretching every glyph and leaving labels illegible.
  // Measuring the container and building the chart at that exact width
  // eliminates the distortion.
  function containerWidth(el, fallback) {
    var w = el && el.clientWidth;
    return w && w > 0 ? w : (fallback || 700);
  }

  // Estimated average glyph width in this font stack (~0.56em per
  // character) — enough to decide "does this label fit?" without truly
  // measuring via canvas.
  function estimateTextWidth(text, fontSize) {
    return String(text).length * fontSize * 0.56;
  }

  function truncateToWidth(text, fontSize, maxWidth) {
    var str = String(text);
    if (estimateTextWidth(str, fontSize) <= maxWidth) return str;
    var maxChars = Math.max(1, Math.floor(maxWidth / (fontSize * 0.56)) - 1);
    return str.slice(0, maxChars) + '…';
  }

  // ---- Minimal SVG bar chart (no external deps, matches the dark theme) ----
  // opts.width must be the real container width (see containerWidth
  // above), so the viewBox maps 1:1 to CSS pixels and nothing gets
  // distorted. Each bar also carries data-label/data-value for the popover
  // (see attachChartTooltip below) — the popover shows the exact value,
  // the axis text here is just orientation, so it can stay sparse.
  //
  // Axis labels are picked by real collision, not "every N bars": each one
  // is only drawn if it doesn't overlap the previous one (using the
  // estimated text width). The 90px minimum budget for truncation exists
  // so a short label like "unknown" or "20-30%" isn't cut just because
  // its bar is narrow — the unlabeled neighbor bar yields the space.
  //
  // opts.showLabels: false turns the axis text off entirely. Used in the
  // "Most predicted locations" chart, where the strings (city+state+country)
  // are too long to fit under any bar without turning into a mess
  // — there we use a legend underneath (see barLegendHtml) instead.
  function svgBarChart(data, opts) {
    opts = opts || {};
    var width = opts.width || 700;
    var showLabels = opts.showLabels !== false;
    var height = opts.height || (showLabels ? 190 : 160);
    var fontSize = opts.fontSize || 10;
    var padding = { top: 14, right: 6, bottom: showLabels ? 26 : 8, left: 6 };
    var innerW = width - padding.left - padding.right;
    var innerH = height - padding.top - padding.bottom;
    var max = Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1]));
    var barGap = data.length > 20 ? 2 : 4;
    var barW = data.length ? Math.max(1, innerW / data.length - barGap) : 0;
    var slot = barW + barGap;

    if (!data.length || max === 0) {
      return '<div class="empty">Not enough data yet.</div>';
    }

    var lastLabelRight = -Infinity;
    var minGap = 6;

    var bars = data.map(function (d, i) {
      var barH = max ? (d.value / max) * innerH : 0;
      var x = padding.left + i * slot;
      var y = padding.top + (innerH - barH);
      var color = d.color || opts.color || 'var(--accent)';
      var cx = x + barW / 2;
      var rawLabel = String(d.label);

      var text = '';
      if (showLabels) {
        var labelBudget = Math.max(90, slot);
        var fitLabel = truncateToWidth(rawLabel, fontSize, labelBudget);
        var estWidth = estimateTextWidth(fitLabel, fontSize);
        var labelLeft = cx - estWidth / 2;
        if (barW > 4 && labelLeft >= 0 && cx + estWidth / 2 <= width && labelLeft > lastLabelRight + minGap) {
          text = '<text x="' + cx.toFixed(1) + '" y="' + (height - 8) + '" font-size="' + fontSize + '" fill="var(--muted)" text-anchor="middle">' + escapeHtml(fitLabel) + '</text>';
          lastLabelRight = cx + estWidth / 2;
        }
      }

      return '<rect class="bar-rect" data-label="' + escapeHtml(rawLabel) + '" data-value="' + escapeHtml(String(d.value)) +
        '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(barH, 1).toFixed(1) +
        '" fill="' + color + '" rx="2"></rect>' + text;
    }).join('');

    return '<svg class="bar-chart-svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '">' + bars + '</svg>';
  }

  // Legend below the chart (swatch + full name + value), for
  // categories whose text is too long to fit on an axis (e.g. predicted
  // locations). Reuses the same layout as the other charts' axis text:
  // never truncates, never overlaps, only wraps.
  function barLegendHtml(data) {
    if (!data.length) return '';
    return '<ul class="bar-legend">' + data.map(function (d) {
      return '<li><span class="swatch" style="background:' + (d.color || 'var(--accent)') + ';"></span>' +
        '<span class="bar-legend-label">' + escapeHtml(String(d.label)) + '</span>' +
        '<span class="bar-legend-value">' + escapeHtml(String(d.value)) + '</span></li>';
    }).join('') + '</ul>';
  }

  // ---- Hover popover for the bars ----
  // Delegation on a single listener (instead of one per bar) because the
  // charts are regenerated on every resize — so nothing needs re-attaching
  // after re-rendering.
  function attachChartTooltip() {
    var tooltipEl = document.getElementById('chart-tooltip');
    if (!tooltipEl) return;

    function positionTooltip(evt) {
      var pad = 14;
      var left = evt.clientX + pad;
      var top = evt.clientY + pad;
      var maxLeft = window.innerWidth - tooltipEl.offsetWidth - pad;
      var maxTop = window.innerHeight - tooltipEl.offsetHeight - pad;
      tooltipEl.style.left = Math.max(pad, Math.min(left, maxLeft)) + 'px';
      tooltipEl.style.top = Math.max(pad, Math.min(top, maxTop)) + 'px';
    }

    document.addEventListener('mousemove', function (evt) {
      var bar = evt.target.closest && evt.target.closest('.bar-rect');
      if (!bar) {
        tooltipEl.style.display = 'none';
        return;
      }
      tooltipEl.innerHTML = '<span class="tt-label">' + escapeHtml(bar.getAttribute('data-label')) + '</span>' + escapeHtml(bar.getAttribute('data-value'));
      tooltipEl.style.display = 'block';
      positionTooltip(evt);
    });

    document.addEventListener('mouseleave', function () {
      tooltipEl.style.display = 'none';
    });
  }

  attachChartTooltip();

  // ---- Minimal SVG donut chart + legend ----
  function donutAndLegend(data, opts) {
    opts = opts || {};
    var size = opts.size || 140;
    var thickness = opts.thickness || 20;
    var r = (size - thickness) / 2;
    var cx = size / 2, cy = size / 2;
    var circumference = 2 * Math.PI * r;
    var total = data.reduce(function (s, d) { return s + d.value; }, 0);

    if (!data.length || total === 0) {
      return '<div class="empty">Not enough data yet.</div>';
    }

    var colors = opts.colors || PALETTE;
    var offset = 0;
    var segments = data.map(function (d, i) {
      var frac = d.value / total;
      var dash = frac * circumference;
      var seg = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + colors[i % colors.length] +
        '" stroke-width="' + thickness + '" stroke-dasharray="' + dash.toFixed(2) + ' ' + (circumference - dash).toFixed(2) +
        '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')">' +
        '<title>' + escapeHtml(d.label) + ': ' + d.value + ' (' + (frac * 100).toFixed(1) + '%)</title>' +
        '</circle>';
      offset += dash;
      return seg;
    }).join('');

    var svg = '<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" style="flex:none;">' + segments + '</svg>';

    var legend = '<ul class="legend">' + data.map(function (d, i) {
      var pct = ((d.value / total) * 100).toFixed(1);
      return '<li><span class="swatch" style="background:' + colors[i % colors.length] + ';"></span>' +
        '<span>' + escapeHtml(d.label) + '</span>' +
        '<span class="val">' + d.value + ' (' + pct + '%)</span></li>';
    }).join('') + '</ul>';

    return svg + legend;
  }

  // ---------------------------------------------------------------------
  // Load + normalize data
  // ---------------------------------------------------------------------

  var raw = document.getElementById('db').textContent;
  var entries = [];
  try {
    entries = JSON.parse(raw) || [];
  } catch (e) {
    console.error('Failed to read the analytics.html data block', e);
  }

  // Pre-aggregated search stats (single GROUP BY snapshot — see
  // getDashboardStats): counts, top-N lists and cheater rows without
  // shipping full tables. 'entries' above is now ONLY the capped history
  // window (getDashboardHistory) — deriving all-time numbers from it
  // would silently lie, so every aggregate panel below reads 'ds' and
  // degrades to an explicit unavailable state when it is null (failed
  // read), never to plausible-looking windowed numbers.
  var dashboardStats = null;
  try {
    dashboardStats = JSON.parse(document.getElementById('dashboard-stats-db').textContent);
  } catch (e) {
    console.error('Failed to read the dashboard-stats data block', e);
  }
  var ds = dashboardStats;

  // Timestamps for browser-local day/hour/today/week bucketing (same code
  // as before, fed by the timestamps list instead of full records).
  var tsEntries = ds ? ds.searchTimestamps.map(function (t) { return { searchedAt: t }; }) : [];

  var totalSearches = ds ? ds.summary.totalSearches : 0;
  var uniqueProfiles = ds ? ds.summary.uniqueProfiles : 0;
  var uniqueFriends = ds ? ds.summary.uniqueFriends : 0;
  var avgFriends = totalSearches && ds
    ? (ds.summary.totalFriends / totalSearches).toFixed(1)
    : '0';

  var gcMatches = ds ? ds.summary.gcMatches : 0;
  var gcMatchRate = totalSearches ? ((gcMatches / totalSearches) * 100).toFixed(1) + '%' : '—';

  var privateListSearches = ds ? ds.summary.privateListSearches : 0;

  var withCheater = ds ? ds.cheaterRows.map(function (r) {
    return {
      searchedAt: r.searchedAt,
      profile: {
        steamId: r.steamId,
        nickname: r.nickname,
        gcName: r.gcName,
        countryCode: r.countryCode,
        steamUrl: r.steamUrl,
      },
      friendCount: r.friendCount,
      cheater: {
        score: r.score,
        bannedFriendsCount: r.bannedFriendsCount,
        computedAt: r.computedAt,
      },
    };
  }) : [];
  var cheaterScores = withCheater.map(function (e) { return normalizeScore(e.cheater.score); }).sort(function (a, b) { return a - b; });
  var avgCheater = withCheater.length
    ? (cheaterScores.reduce(function (s, v) { return s + v; }, 0) / cheaterScores.length).toFixed(1) + '%'
    : '—';
  // Median next to the mean: with scores clustered ~50, the pair tells
  // whether the average is pulled by a tail (mean != median) or the whole
  // distribution sits in one band (mean ~= median, the current disease).
  var medianCheater = withCheater.length
    ? (cheaterScores.length % 2
      ? cheaterScores[(cheaterScores.length - 1) / 2]
      : (cheaterScores[cheaterScores.length / 2 - 1] + cheaterScores[cheaterScores.length / 2]) / 2
      ).toFixed(1) + '%'
    : '—';

  var avgDurationMs = ds ? ds.summary.avgDurationMs : null;
  var avgDuration = typeof avgDurationMs === 'number'
    ? (avgDurationMs / 1000).toFixed(1) + 's'
    : '—';

  var now = new Date();
  var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var startOfWeek = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
  var searchesToday = tsEntries.filter(function (e) { return new Date(e.searchedAt) >= startOfToday; }).length;
  var searchesThisWeek = tsEntries.filter(function (e) { return new Date(e.searchedAt) >= startOfWeek; }).length;

  // ---- Stat cards ----
  var statsEl = document.getElementById('stats');
  if (!ds) {
    statsEl.innerHTML = '<div class="stat-card"><div class="value">—</div><div class="label">Search stats unavailable</div></div>';
  } else {
    var stats = [
      { value: totalSearches, label: 'Recorded searches' },
      { value: uniqueProfiles, label: 'Unique searched profiles' },
      { value: uniqueFriends, label: 'Unique cataloged friends' },
      { value: avgFriends, label: 'Average friends per search' },
      { value: privateListSearches, label: 'Private-list searches' },
      { value: gcMatchRate, label: 'GamersClub match rate' },
      { value: searchesToday, label: 'Searches today' },
      { value: searchesThisWeek, label: 'Searches in the last 7 days' },
      { value: avgDuration, label: 'Average search duration' },
      { value: avgCheater, label: 'Average cheater probability' },
      { value: medianCheater, label: 'Median cheater probability' },
    ];
    statsEl.innerHTML = stats.map(function (s) {
      return '<div class="stat-card"><div class="value">' + escapeHtml(s.value) + '</div><div class="label">' + escapeHtml(s.label) + '</div></div>';
    }).join('');
  }

  // ---- Searches per day (30 days) ----
  var dayCounts = {};
  tsEntries.forEach(function (e) {
    var d = new Date(e.searchedAt);
    if (isNaN(d.getTime())) return;
    dayCounts[dayKey(d)] = (dayCounts[dayKey(d)] || 0) + 1;
  });
  var byDay = [];
  for (var i = 29; i >= 0; i -= 1) {
    var d = new Date(startOfToday.getTime() - i * 24 * 60 * 60 * 1000);
    byDay.push({
      label: String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'),
      value: dayCounts[dayKey(d)] || 0,
    });
  }
  function renderByDayChart() {
    var el = document.getElementById('chart-by-day');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    el.innerHTML = svgBarChart(byDay, { width: containerWidth(el), color: 'var(--accent)' });
  }
  renderByDayChart();

  // ---- Searches by hour of day ----
  var hourCounts = new Array(24).fill(0);
  tsEntries.forEach(function (e) {
    var d = new Date(e.searchedAt);
    if (isNaN(d.getTime())) return;
    hourCounts[d.getHours()] += 1;
  });
  var byHour = hourCounts.map(function (v, i) { return { label: String(i), value: v }; });
  function renderByHourChart() {
    var el = document.getElementById('chart-by-hour');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    el.innerHTML = svgBarChart(byHour, { width: containerWidth(el), color: 'var(--accent2)' });
  }
  renderByHourChart();

  // ---- Language ----
  // Pre-bucketed server-side (COALESCE/LOWER/unknown parity with the old
  // client-side loop — see getDashboardStats); unknown keys can't occur
  // beyond 'unknown' itself.
  var localeCounts = ds ? ds.localeCounts : null;
  document.getElementById('chart-locale').innerHTML = !ds
    ? '<div class="empty">Search stats unavailable.</div>'
    : donutAndLegend(topNPlusOthers(localeCounts, 6));

  // ---- Browser language ----
  var browserLangCounts = ds ? ds.browserLangCounts : null;
  document.getElementById('chart-browser-lang').innerHTML = !ds
    ? '<div class="empty">Search stats unavailable.</div>'
    : donutAndLegend(topNPlusOthers(browserLangCounts, 6));

  // ---- Device ----
  var deviceCounts = ds ? ds.deviceCounts : null;
  document.getElementById('chart-device').innerHTML = !ds
    ? '<div class="empty">Search stats unavailable.</div>'
    : donutAndLegend(topNPlusOthers(deviceCounts, 6));

  // ---- Searcher countries ----
  var countryCounts = ds ? ds.countryCounts : null;
  var countryData = countryCounts ? topNPlusOthers(countryCounts, 8).map(function (d, i) {
    return { label: (flagEmoji(d.label) ? flagEmoji(d.label) + ' ' : '') + d.label, value: d.value, color: PALETTE[i % PALETTE.length] };
  }) : [];
  function renderCountryChart() {
    var el = document.getElementById('chart-country');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    el.innerHTML = svgBarChart(countryData, { width: containerWidth(el) });
  }
  renderCountryChart();

  // ---- Cheater probability distribution ----
  // Histogram over the report outcome bands. The cuts come from
  // @/lib/cheaterOutcomeBands (interpolated at build time via the
  // CHEATER_OUTCOME_THRESHOLDS_PERCENT import) — the single source of truth
  // shared with CheaterReport/utils.ts, so the dashboard and the report
  // can never drift apart.
  //
  // The strictness of each cut (> vs >=) mirrors classifyCheaterOutcome
  // exactly, and lives in ONE place — cheaterBandIndex() below. The table
  // labels (cheaterOutcome), the sort key (cheaterOutcomeRank), the bar
  // COLORS (via each bin's midpoint) and the band totals in the legend all
  // derive from it, so editing a boundary can never desync them silently.
  // A bin straddling a cut (e.g. 40-50% over the 45 cut) takes the color of
  // the band its midpoint falls in — documented approximation, pinned by
  // the cross-consistency test.
  //
  // NaN parity note: every comparison below is false for NaN, so an
  // invalid score falls to band 0 ("Very trusted") — exactly like the
  // server-side classifyCheaterOutcome, whose guards all fail for NaN and
  // return VERY_TRUSTED. cheaterBinOf routes NaN to the first bin for the
  // same reason, so chart and table can never disagree on it. Unreachable
  // in practice (scores arrive via JSON, which has no NaN — non-numbers
  // are filtered by withCheater above), documented so nobody "fixes" the
  // fallthrough back into a divergence.
  var CHEATER_BAND_LABELS = ['Very trusted', 'Innocent', 'Inconclusive', 'Suspect', 'Highly suspect'];
  var CHEATER_BAND_COLORS = ['#7ee081', '#b5e48c', '#ffb454', '#ff9f43', '#ff6b6b'];
  function cheaterBandIndex(score) {
    if (score > ${BANDS.HIGHLY_SUSPECT_MIN}) return 4;
    if (score > ${BANDS.SUSPECT_MIN}) return 3;
    if (score >= ${BANDS.INCONCLUSIVE_MIN}) return 2;
    if (score > ${BANDS.VERY_TRUSTED_MAX}) return 1;
    return 0;
  }
  // Histogram granularity, in percentage points per bar. Bump to 5 for a
  // finer shape once n is large enough that most bins stay non-empty.
  var CHEATER_HISTOGRAM_BIN_WIDTH = 10;
  var CHEATER_HISTOGRAM_BIN_COUNT = Math.ceil(100 / CHEATER_HISTOGRAM_BIN_WIDTH);
  // Bins are half-open [lo, hi): score 20 lands in 20-30%, never 10-20%.
  // Out-of-range scores clamp to the edge bins; 100 lands in the last bin.
  function cheaterBinOf(score) {
    if (typeof score !== 'number' || isNaN(score)) return 0;
    var idx = Math.floor(score / CHEATER_HISTOGRAM_BIN_WIDTH);
    if (idx < 0) return 0;
    if (idx >= CHEATER_HISTOGRAM_BIN_COUNT) return CHEATER_HISTOGRAM_BIN_COUNT - 1;
    return idx;
  }
  var cheaterBands = [
    { label: 'Very trusted (<=${BANDS.VERY_TRUSTED_MAX}%)', color: CHEATER_BAND_COLORS[0] },
    { label: 'Innocent (${BANDS.VERY_TRUSTED_MAX}-${BANDS.INCONCLUSIVE_MIN}%)', color: CHEATER_BAND_COLORS[1] },
    { label: 'Inconclusive (${BANDS.INCONCLUSIVE_MIN}-${BANDS.SUSPECT_MIN}%)', color: CHEATER_BAND_COLORS[2] },
    { label: 'Suspect (${BANDS.SUSPECT_MIN}-${BANDS.HIGHLY_SUSPECT_MIN}%)', color: CHEATER_BAND_COLORS[3] },
    { label: 'Highly suspect (>${BANDS.HIGHLY_SUSPECT_MIN}%)', color: CHEATER_BAND_COLORS[4] },
  ];
  var cheaterData = [];
  for (var cheaterBin = 0; cheaterBin < CHEATER_HISTOGRAM_BIN_COUNT; cheaterBin += 1) {
    var binLo = cheaterBin * CHEATER_HISTOGRAM_BIN_WIDTH;
    var binHi = binLo + CHEATER_HISTOGRAM_BIN_WIDTH;
    var binMid = (binLo + binHi) / 2;
    cheaterData.push({
      label: binLo + '-' + binHi + '%',
      value: 0,
      color: CHEATER_BAND_COLORS[cheaterBandIndex(binMid)],
    });
  }
  withCheater.forEach(function (e) {
    cheaterData[cheaterBinOf(normalizeScore(e.cheater.score))].value += 1;
  });
  // Band totals for the legend (same single-source cuts as the table, so
  // the legend and the Outcome column always agree by construction).
  var cheaterBandLegend = cheaterBands.map(function (band, idx) {
    var count = 0;
    withCheater.forEach(function (e) {
      if (cheaterBandIndex(normalizeScore(e.cheater.score)) === idx) count += 1;
    });
    return { label: band.label, value: count, color: band.color };
  });
  function renderCheaterChart() {
    var el = document.getElementById('chart-cheater');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    el.innerHTML = withCheater.length
      ? svgBarChart(cheaterData, { width: containerWidth(el) }) + barLegendHtml(cheaterBandLegend)
      : '<div class="empty">No cheater reports computed yet.</div>';
  }
  renderCheaterChart();

  // ---- Cheater reports detail table ----
  // Outcome labels share the report bands via the build-time interpolated
  // thresholds (same module as the chart above). Scores here are 0-100
  // (normalizeScore); the report works in 0-1 — the module keeps both
  // scales in sync.
  function cheaterOutcome(score) {
    return CHEATER_BAND_LABELS[cheaterBandIndex(score)];
  }
  var cheaterState = { q: '', key: 'score', dir: -1 };

  function cheaterOutcomeRank(score) {
    return cheaterBandIndex(score);
  }

  function cheaterKeyFn(key) {
    if (key === 'profile') return function (e) { return ((e.profile.nickname || e.profile.steamId) || ''); };
    if (key === 'score') return function (e) { return normalizeScore(e.cheater.score); };
    if (key === 'outcome') return function (e) { return cheaterOutcomeRank(normalizeScore(e.cheater.score)); };
    if (key === 'banned') return function (e) { return (typeof e.cheater.bannedFriendsCount === 'number') ? e.cheater.bannedFriendsCount : null; };
    if (key === 'friends') return function (e) { return (typeof e.friendCount === 'number') ? e.friendCount : 0; };
    if (key === 'computed') return function (e) {
      var ms = e.cheater.computedAt ? Date.parse(e.cheater.computedAt) : NaN;
      return isFinite(ms) ? ms : null;
    };
    return function (e) {
      var ms = Date.parse(e.searchedAt);
      return isFinite(ms) ? ms : null;
    };
  }

  // Static empty-state copy (restored on every render — the ds-null
  // branch below temporarily overwrites it and must not leak).
  var cheaterEmptyDefault = document.getElementById('cheater-empty-msg').textContent;
  function renderCheaterTable() {
    var body = document.getElementById('cheater-body');
    var emptyMsg = document.getElementById('cheater-empty-msg');
    if (!ds) {
      body.innerHTML = '';
      emptyMsg.textContent = 'Search stats unavailable.';
      emptyMsg.style.display = 'block';
      return;
    }
    emptyMsg.textContent = cheaterEmptyDefault;
    var q = cheaterState.q;
    var list = !q ? withCheater : withCheater.filter(function (e) {
      var haystack = [
        e.profile.steamId, e.profile.nickname,
        e.profile.countryCode, cheaterOutcome(normalizeScore(e.cheater.score)),
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.indexOf(q) !== -1;
    });
    var rows = sortList(list, cheaterKeyFn(cheaterState.key), cheaterState.dir);
    if (!rows.length) {
      body.innerHTML = '';
      emptyMsg.style.display = 'block';
      return;
    }
    emptyMsg.style.display = 'none';
    body.innerHTML = rows.map(function (e) {
      var score = normalizeScore(e.cheater.score);
      var profileLabel = escapeHtml(e.profile.nickname || e.profile.steamId);
      var flag = flagEmoji(e.profile.countryCode);
      var profileLink = safeProfileLink(e.profile.steamUrl, (flag ? flag + ' ' : '') + profileLabel);
      var banned = e.cheater.bannedFriendsCount;
      var friendTotal = (typeof e.friendCount === 'number') ? e.friendCount : 0;
      return '<tr>' +
        '<td>' + escapeHtml(formatDate(e.searchedAt)) + '</td>' +
        '<td>' + profileLink + '</td>' +
        '<td><span class="muted-small">' + escapeHtml(e.profile.steamId) + '</span></td>' +
        '<td>' + riskBadge(score) + '</td>' +
        '<td>' + escapeHtml(cheaterOutcome(score)) + '</td>' +
        '<td>' + (typeof banned === 'number' ? banned : '<span class="muted-small">—</span>') + '</td>' +
        '<td>' + friendTotal + '</td>' +
        '<td>' + (e.cheater.computedAt ? escapeHtml(formatDate(e.cheater.computedAt)) : '<span class="muted-small">—</span>') + '</td>' +
        '</tr>';
    }).join('');
  }

  attachThSort('cheater-table', 'score', -1, function (key, dir) {
    cheaterState.key = key;
    cheaterState.dir = dir;
    renderCheaterTable();
  });
  markInitialSort('cheater-table', 'score', -1);
  renderCheaterTable();

  document.getElementById('cheater-filter').addEventListener('input', function (ev) {
    cheaterState.q = ev.target.value.trim().toLowerCase();
    renderCheaterTable();
  });

  // ---- Most predicted locations ----
  // Pre-bucketed by raw location JSON (see getDashboardStats): parse +
  // format the top pairs client-side. Corrupt payloads skip per-row
  // (same behavior as the old per-entry parse) — they simply never reach
  // the top-10 the chart renders.
  var locationCounts = {};
  if (ds) {
    ds.locations.forEach(function (row) {
      try {
        var locLabel = formatLocation(JSON.parse(row.location));
        locationCounts[locLabel] = (locationCounts[locLabel] || 0) + row.count;
      } catch (e) {
        // One corrupted payload must not take the panel down.
      }
    });
  }
  var locationData = topNPlusOthers(locationCounts, 10).map(function (d, i) {
    return { label: d.label, value: d.value, color: PALETTE[i % PALETTE.length] };
  });
  function renderLocationsChart() {
    var el = document.getElementById('chart-locations');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    if (!locationData.length) {
      el.innerHTML = '<div class="empty">No location predictions recorded yet.</div>';
      return;
    }
    el.innerHTML = svgBarChart(locationData, { width: containerWidth(el), height: 170, showLabels: false }) + barLegendHtml(locationData);
  }
  renderLocationsChart();

  // ---- Games Analytics (Top 20) ----
  // Metric 1: Average per searched profile (diluted across the total population)
  // Metric 2: Engagement average (only among those who played)
  var TOP_GAMES_LIMIT = 20; // CONFIGURABLE
  var CS_HOUR_THRESHOLD = 300; // CONFIGURABLE

  // Pre-aggregated per game (see getDashboardStats): same fields the loop
  // below used to accumulate, so the averages sort/limit/render unchanged.
  var gameRows = ds ? ds.games : [];
  var csActiveCount = ds ? ds.csActiveCount : 0;
  var totalProfiles = ds ? ds.totalProfilesForGames : 0;

  var topGamesPerProfile = gameRows
    .map(function (game) {
      return {
        name: game.name,
        avgPerProfile: totalProfiles > 0
          ? Math.round((game.totalHours / totalProfiles) * 10) / 10
          : 0,
        avgEngagement: game.profilesCount > 0
          ? Math.round((game.totalHours / game.profilesCount) * 10) / 10
          : 0,
        profilesCount: game.profilesCount,
      };
    })
    .sort(function (a, b) { return b.avgPerProfile - a.avgPerProfile; });

  var topGamesPerProfileLimit = topGamesPerProfile.slice(0, TOP_GAMES_LIMIT);

  var topGamesEngagement = topGamesPerProfile.slice().sort(function (a, b) { return b.avgEngagement - a.avgEngagement; }).slice(0, TOP_GAMES_LIMIT);

  function renderGameChart(games, elementId, showMetric) {
    var el = document.getElementById(elementId);
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    if (!games.length) {
      el.innerHTML = '<div class="empty">No games data. Run: node scripts/enrich-analytics.mjs</div>';
      return;
    }

    var maxValue = Math.max.apply(null, games.map(function (g) { 
      return showMetric === 'engagement' ? g.avgEngagement : g.avgPerProfile;
    }));
    var html = '<div class="games-chart">';

    games.forEach(function (game, idx) {
      var value = showMetric === 'engagement' ? game.avgEngagement : game.avgPerProfile;
      var barWidth = maxValue > 0 ? (value / maxValue) * 100 : 0;
      var barColor = PALETTE[idx % PALETTE.length];
      var subtitle = showMetric === 'engagement' 
        ? '(' + game.profilesCount + ' players)'
        : '(' + game.profilesCount + ' profiles)';
      
      html += '<div class="game-row">' +
        '<div class="game-label">' + (idx + 1) + '. ' + escapeHtml(game.name) + '</div>' +
        '<div class="game-bar" style="position:relative; background:#2a2e37; height:24px; border-radius:4px; overflow:hidden;">' +
          '<div style="width:' + barWidth + '%; height:100%; background:' + barColor + '; transition:width 0.3s ease;"></div>' +
          '<div style="position:absolute; top:0; right:8px; height:100%; display:flex; align-items:center; color:var(--text); font-size:12px; font-weight:bold;">' +
            value + 'h ' + subtitle + '</div>' +
        '</div>' +
      '</div>';
    });

    html += '</div>';
    el.innerHTML = html;
  }

  renderGameChart(topGamesPerProfileLimit, 'chart-games-per-profile', 'per-profile');
  renderGameChart(topGamesEngagement, 'chart-games-engagement', 'engagement');

  function renderCSActiveChart() {
    var el = document.getElementById('chart-cs-active');
    if (!ds) {
      el.innerHTML = '<div class="empty">Search stats unavailable.</div>';
      return;
    }
    var total = totalProfiles;
    var percentage = total > 0 ? Math.round((csActiveCount / total) * 100) : 0;

    var html = '<div class="cs-active-panel">' +
      '<div style="display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:16px;">' +
        '<div style="background:rgba(167, 139, 250, 0.1); border:1px solid rgba(167, 139, 250, 0.3); border-radius:6px; padding:12px; text-align:center;">' +
          '<div style="font-size:24px; font-weight:bold; color:#a78bfa;">' + csActiveCount + '</div>' +
          '<div style="font-size:12px; color:var(--muted); margin-top:4px;">CS Active</div>' +
        '</div>' +
        '<div style="background:rgba(167, 139, 250, 0.1); border:1px solid rgba(167, 139, 250, 0.3); border-radius:6px; padding:12px; text-align:center;">' +
          '<div style="font-size:24px; font-weight:bold; color:#a78bfa;">' + percentage + '%</div>' +
          '<div style="font-size:12px; color:var(--muted); margin-top:4px;">of ' + total + ' profiles</div>' +
        '</div>' +
      '</div>' +
    '</div>';

    el.innerHTML = html;
  }
  renderCSActiveChart();

  // Rebuilds the charts whenever the layout changes width
  // (e.g. resizing the window), to keep the viewBox 1:1 with the container.
  window.addEventListener('resize', debounce(function () {
    renderByDayChart();
    renderByHourChart();
    renderCountryChart();
    renderCheaterChart();
    renderLocationsChart();
    renderGameChart(topGamesPerProfileLimit, 'chart-games-per-profile', 'per-profile');
    renderGameChart(topGamesEngagement, 'chart-games-engagement', 'engagement');
    renderWatchSignups();
    renderWatchDeliveries();
  }, 200));

  // ---------------------------------------------------------------------
  // Watch section (opt-in Steam-profile monitoring: counts + locales + bot
  // deliveries + current status). Reads the #watch-db JSON block (null when
  // the reads failed — every panel below degrades to an explicit empty
  // state instead of breaking the page, same fail-open contract as the
  // server side that served null).
  // ---------------------------------------------------------------------

  var watch = null;
  try {
    watch = JSON.parse(document.getElementById('watch-db').textContent);
  } catch (e) {
    console.error('Failed to read the watch data block', e);
  }

  function watchDayCounts(rows, getDate) {
    var counts = {};
    rows.forEach(function (r) {
      var stamp = getDate(r);
      if (typeof stamp !== 'string' || !stamp) return;
      var d = new Date(stamp);
      if (isNaN(d.getTime())) return;
      counts[dayKey(d)] = (counts[dayKey(d)] || 0) + 1;
    });
    var out = [];
    for (var i = 29; i >= 0; i -= 1) {
      var day = new Date(startOfToday.getTime() - i * 24 * 60 * 60 * 1000);
      out.push({
        label: String(day.getDate()).padStart(2, '0') + '/' + String(day.getMonth() + 1).padStart(2, '0'),
        value: counts[dayKey(day)] || 0,
      });
    }
    return out;
  }

  function renderWatchSignups() {
    if (!watch) return;
    var el = document.getElementById('chart-watch-signups');
    var byDay = watchDayCounts(watch.accounts || [], function (a) { return a.createdAt; });
    el.innerHTML = svgBarChart(byDay, { width: containerWidth(el), color: 'var(--accent5)' });
  }

  function renderWatchDeliveries() {
    if (!watch) return;
    var el = document.getElementById('chart-watch-deliveries');
    var sent = (watch.events || []).filter(function (ev) {
      return ev.status === 'sent' && typeof ev.sentAt === 'string' && ev.sentAt;
    });
    var byDay = watchDayCounts(sent, function (ev) { return ev.sentAt; });
    el.innerHTML = svgBarChart(byDay, { width: containerWidth(el), color: 'var(--accent2)' });
  }

  (function renderWatchSection() {
    var statsEl = document.getElementById('watch-stats');
    if (!watch) {
      statsEl.innerHTML = '<div class="stat-card"><div class="value">—</div><div class="label">Watch data unavailable</div></div>';
      ['chart-watch-signups', 'chart-watch-locales', 'chart-watch-deliveries'].forEach(function (id) {
        document.getElementById(id).innerHTML = '<div class="empty">Watch data unavailable.</div>';
      });
      document.getElementById('watch-delivery-totals').innerHTML = '<li class="empty">Watch data unavailable.</li>';
      return;
    }
    var accounts = watch.accounts || [];
    var watched = watch.watched || [];
    var events = watch.events || [];

    // Raw counts only, deliberately no cross-table rates: confirmed_at is
    // written solely by the legacy confirm-link lane (single-state logins
    // never touch it), and accounts vs watched_profiles populations can
    // drift (grandfathered rows) — so any signup-denominated % would decay
    // or exceed 100% without anything breaking. Counts stay truthful.
    var signups = accounts.length;
    var active = watched.filter(function (w) { return w.status === 'active'; }).length;
    var pending = watched.filter(function (w) { return w.status !== 'active'; }).length;
    var weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    var loginsWeek = accounts.filter(function (a) {
      return typeof a.lastLoginAt === 'string' && Date.parse(a.lastLoginAt) >= weekAgo;
    }).length;
    statsEl.innerHTML = [
      { value: signups, label: 'Watch accounts' },
      { value: active, label: 'Active watches' },
      { value: pending, label: 'Pending watches' },
      { value: loginsWeek, label: 'Active users (7d)' },
    ].map(function (s) {
      return '<div class="stat-card"><div class="value">' + escapeHtml(s.value) + '</div><div class="label">' + escapeHtml(s.label) + '</div></div>';
    }).join('');

    renderWatchSignups();

    var watcherLocales = {};
    // accounts ONLY: accounts and watched_profiles are 1:1 for the same user
    // (signup creates both with the same locale), so counting both would
    // count every normal user twice and skew the donut. watched rows without
    // an account (grandfathered pre-confirmation rows) are rare enough that
    // one truthful population beats a doubled one.
    accounts.forEach(function (a) {
      var key = (typeof a.locale === 'string' && a.locale) || 'unknown';
      watcherLocales[key] = (watcherLocales[key] || 0) + 1;
    });
    var localeData = topNPlusOthers(watcherLocales, 6);
    document.getElementById('chart-watch-locales').innerHTML = localeData.length
      ? donutAndLegend(localeData)
      : '<div class="empty">No data yet.</div>';

    renderWatchDeliveries();

    // Lanes derived from the data, not a hardcoded list: a new event kind
    // added to WatchEventKind/validKinds shows up here automatically instead
    // of silently disappearing from the breakdown. Single pass over events
    // (not one .filter() per lane per status).
    var totals = {};
    events.forEach(function (ev) {
      var lane = (typeof ev.kind === 'string' && ev.kind) || 'unknown';
      if (!totals[lane]) totals[lane] = { sent: 0, dropped: 0 };
      if (ev.status === 'sent') totals[lane].sent += 1;
      else if (ev.status === 'dropped') totals[lane].dropped += 1;
    });
    var laneNames = Object.keys(totals).sort();
    var totalsHtml = laneNames.length
      ? laneNames.map(function (kind) {
          var t = totals[kind];
          return '<li><span>' + escapeHtml(kind) + '</span><span class="count">' + t.sent + ' sent · ' + t.dropped + ' dropped</span></li>';
        }).join('')
      : '<li class="empty">No deliveries yet.</li>';
    var live = watch.liveness;
    var liveLine;
    // STALE_MS mirrors BOT_ONLINE_MAX_AGE_MS in src/lib/watch/botLiveness.ts:
    // past it the bot process is down even when the last row said connected.
    var STALE_MS = 4 * 60 * 1000;
    if (!live || typeof live.beatAt !== 'string') {
      liveLine = 'Bot heartbeat: unknown (no beat recorded yet)';
    } else {
      var beatMs = Date.parse(live.beatAt);
      if (!isFinite(beatMs)) {
        liveLine = 'Bot heartbeat: unknown (invalid beat timestamp)';
      } else {
        var ageMs = Math.max(0, Date.now() - beatMs);
        var ageText;
        if (ageMs < 60 * 1000) {
          ageText = Math.round(ageMs / 1000) + 's ago';
        } else if (ageMs < 60 * 60 * 1000) {
          ageText = Math.round(ageMs / (60 * 1000)) + 'm ago';
        } else if (ageMs < 24 * 60 * 60 * 1000) {
          ageText = Math.round(ageMs / (60 * 60 * 1000)) + 'h ago';
        } else {
          ageText = Math.round(ageMs / (24 * 60 * 60 * 1000)) + 'd ago';
        }
        var sessionText = live.connected ? 'connected' : 'disconnected';
        if (ageMs >= STALE_MS) {
          sessionText = 'stale, likely offline (last: ' + sessionText + ')';
        }
        liveLine = 'Bot heartbeat: ' + ageText + ', session ' + sessionText;
      }
    }
    document.getElementById('watch-delivery-totals').innerHTML = totalsHtml +
      '<li><span>' + escapeHtml(liveLine) + '</span><span class="count">now</span></li>';
  })();

  // ---------------------------------------------------------------------
  // Steam login funnel (navbar sign-in clicks -> completed logins). Reads
  // the #login-funnel-db JSON block (null when the reads failed — the
  // panel degrades to an explicit empty state instead of breaking the
  // page, same fail-open contract as the Watch section above).
  // ---------------------------------------------------------------------

  var loginFunnel = null;
  try {
    loginFunnel = JSON.parse(document.getElementById('login-funnel-db').textContent);
  } catch (e) {
    console.error('Failed to read the login-funnel data block', e);
  }

  (function renderLoginFunnelSection() {
    var statsEl = document.getElementById('login-funnel-stats');
    if (!loginFunnel) {
      statsEl.innerHTML = '<div class="stat-card"><div class="value">—</div><div class="label">Login funnel unavailable</div></div>';
      return;
    }
    var num = function (v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; };
    // Rate invariant (server-side, by SQL construction — see
    // getLoginFunnelStats): completedSessions is the INTERSECTION with
    // clicking sessions, so a completion whose CTA beacon was lost
    // (ad-blockers on /recordAnalyticsLogin, keepalive raced by the
    // navigation) counts in the raw totals but never inflates the rate
    // past 100%. The server sends null (not 0) while no CTA session
    // exists yet — "no data", not "zero".
    var rate = loginFunnel.conversionRate;
    var rateText = (typeof rate === 'number' && isFinite(rate)) ? rate.toFixed(1) + '%' : '—';
    // Mid-step cards (017) split the click→login gap: returned vs left at
    // Steam, waiting-room entry vs leak. The cards don't form an equation:
    // already-friend logins complete with no waiting row, and fail-closed
    // gate errors record a return with neither waiting nor completion.
    // Pre-mid-step rows have no callback/waiting rows — legacy completions
    // are excluded from abandon, but legacy click-only sessions still read
    // as abandon, so compare leak/abandon across time, not against the
    // all-time click total.
    // Popup-prompt half (same JSON block, no extra payload): defensive
    // '|| {}' so a stale block without the popup object still renders the
    // navbar cards instead of throwing mid-IIFE and killing every panel
    // below this one.
    var popup = loginFunnel.popup || {};
    var popupRate = popup.popupConversionRate;
    var popupRateText = (typeof popupRate === 'number' && isFinite(popupRate)) ? popupRate.toFixed(1) + '%' : '—';
    statsEl.innerHTML = [
      { value: num(loginFunnel.ctaEvents), label: 'Sign-in clicks' },
      { value: num(loginFunnel.ctaSessions), label: 'Clicking sessions' },
      { value: num(loginFunnel.callbackSessions), label: 'Returned from Steam' },
      { value: num(loginFunnel.steamAbandonSessions), label: 'Left at Steam' },
      { value: num(loginFunnel.waitingSessions), label: 'Entered waiting room' },
      { value: num(loginFunnel.waitingLeakSessions), label: 'Waiting-room leak' },
      { value: num(loginFunnel.completedSessions), label: 'Logged-in sessions' },
      // Health signal, not a funnel step: completions with a NULL/unknown
      // session. Growing while the rate sits at 0% means the ctx-cookie
      // read broke server-side (a bug), not that users stopped converting.
      { value: num(loginFunnel.unattributedCompletions), label: 'Unattributed logins' },
      { value: rateText, label: 'Click → login conversion' },
      { value: num(popup.popupShown), label: 'Popup shown' },
      { value: num(popup.popupClicks), label: 'Popup sign-in clicks' },
      { value: num(popup.popupAttributedSignins), label: 'Popup-attributed logins' },
      { value: popupRateText, label: 'Popup → login conversion' },
    ].map(function (s) {
      return '<div class="stat-card"><div class="value">' + escapeHtml(s.value) + '</div><div class="label">' + escapeHtml(s.label) + '</div></div>';
    }).join('');
  })();

  // ---------------------------------------------------------------------
  // Promo-modal engagement (SponsorMe / SupportMe / login-prompt). Reads
  // the #modal-stats-db JSON block (null when the reads failed — each
  // section degrades to an explicit empty state instead of breaking the
  // page, same fail-open contract as the funnel section above).
  //
  // Canonical source note: the Login-prompt numbers here come from
  // modal_events (per-modal engagement), while the funnel panel's Popup
  // cards come from login_popup_events (popup→signin attribution). Same
  // displays, different tables and questions — expect small drift, never
  // exact equality (independent rows, independent beacons).
  // ---------------------------------------------------------------------

  var modalStats = null;
  try {
    modalStats = JSON.parse(document.getElementById('modal-stats-db').textContent);
  } catch (e) {
    console.error('Failed to read the modal-stats data block', e);
  }

  // One renderer for the three modal sections (same four cards each):
  // shown / CTA clicks / X closes / never-show-again. A missing section
  // object (stale block from before a modal existed) renders zeros, never
  // throws mid-IIFE — one bad section must not kill the panels below it.
  // Own num() guard (the funnel one lives inside its IIFE scope).
  var modalNum = function (v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; };
  function renderModalSection(elementId, section, unavailableLabel) {
    var statsEl = document.getElementById(elementId);
    if (!modalStats) {
      statsEl.innerHTML = '<div class="stat-card"><div class="value">—</div><div class="label">' + unavailableLabel + '</div></div>';
      return;
    }
    var s = section || {};
    statsEl.innerHTML = [
      { value: modalNum(s.shown), label: 'Shown' },
      { value: modalNum(s.ctaClicks), label: 'CTA clicks' },
      { value: modalNum(s.closed), label: 'Closed (X)' },
      { value: modalNum(s.dismissed), label: 'Never show again' },
    ].map(function (card) {
      return '<div class="stat-card"><div class="value">' + escapeHtml(card.value) + '</div><div class="label">' + escapeHtml(card.label) + '</div></div>';
    }).join('');
  }

  (function renderModalSections() {
    if (!modalStats) {
      renderModalSection('modal-sponsor-stats', null, 'SponsorMe unavailable');
      renderModalSection('modal-support-stats', null, 'SupportMe unavailable');
      renderModalSection('modal-login-prompt-stats', null, 'Login prompt unavailable');
      return;
    }
    renderModalSection('modal-sponsor-stats', modalStats.sponsor);
    renderModalSection('modal-support-stats', modalStats.support);
    renderModalSection('modal-login-prompt-stats', modalStats.loginPrompt);
  })();

  // ---- Ranking: most searched profiles / most frequent friends ----
  function topRankHtml(counts, labelFn) {
    var arr = Object.keys(counts).map(function (k) { return { key: k, count: counts[k].count, meta: counts[k].meta }; });
    arr.sort(function (a, b) { return b.count - a.count; });
    arr = arr.slice(0, 8);
    if (!arr.length) return '<li class="empty">No data yet.</li>';
    return arr.map(function (item) {
      return '<li><span>' + escapeHtml(labelFn(item)) + '</span><span class="count">' + item.count + 'x</span></li>';
    }).join('');
  }

  // Pre-ranked server-side (latest meta row wins — mirrors the old
  // last-wins overwrite); topRankHtml re-sorts + slices defensively.
  function topEntriesToCounts(list) {
    var counts = {};
    list.forEach(function (row) {
      counts[row.steamId] = {
        count: row.count,
        meta: {
          nickname: row.nickname,
          gcName: row.gcName,
          countryCode: row.countryCode,
        },
      };
    });
    return counts;
  }
  if (!ds) {
    document.getElementById('top-profiles').innerHTML = '<li class="empty">Search stats unavailable.</li>';
    document.getElementById('top-friends').innerHTML = '<li class="empty">Search stats unavailable.</li>';
  } else {
    document.getElementById('top-profiles').innerHTML = topRankHtml(topEntriesToCounts(ds.topProfiles), function (item) {
      var flag = flagEmoji(item.meta.countryCode);
      return (flag ? flag + ' ' : '') + (item.meta.nickname || item.meta.gcName || item.key);
    });
    document.getElementById('top-friends').innerHTML = topRankHtml(topEntriesToCounts(ds.topFriends), function (item) {
      var flag = flagEmoji(item.meta.countryCode);
      return (flag ? flag + ' ' : '') + (item.meta.nickname || item.meta.gcName || item.key);
    });
  }

  // ---------------------------------------------------------------------
  // Sortable tables (search history + cheater reports)
  // ---------------------------------------------------------------------

  // Nulls always sort last, in either direction; numbers numerically,
  // anything else case-insensitively as text.
  function cmpCell(a, b, dir) {
    var aNull = (a === null || a === undefined);
    var bNull = (b === null || b === undefined);
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
    return String(a).toLowerCase().localeCompare(String(b).toLowerCase()) * dir;
  }

  function sortList(list, keyFn, dir) {
    return list.slice().sort(function (x, y) {
      return cmpCell(keyFn(x), keyFn(y), dir);
    });
  }

  // Turns th[data-sort] into sort toggles. First click on a new column
  // uses that column's data-sort-dir default, repeat clicks (including on
  // the initially-sorted column) flip. Calls onSort(key, dir) and moves
  // the arrow indicator. initialKey/initialDir must match the caller's
  // starting sort, otherwise the first click re-applies instead of
  // flipping. Returns nothing (state lives in the caller).
  function attachThSort(tableId, initialKey, initialDir, onSort) {
    var state = { key: initialKey, dir: initialDir };
    var ths = document.querySelectorAll('#' + tableId + ' th[data-sort]');
    Array.prototype.forEach.call(ths, function (th) {
      th.classList.add('sortable');
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.key === key) {
          state.dir = -state.dir;
        } else {
          state.key = key;
          state.dir = th.getAttribute('data-sort-dir') === 'asc' ? 1 : -1;
        }
        Array.prototype.forEach.call(ths, function (o) {
          o.classList.remove('sort-asc', 'sort-desc');
        });
        th.classList.add(state.dir === 1 ? 'sort-asc' : 'sort-desc');
        onSort(state.key, state.dir);
      });
    });
    return state;
  }

  function markInitialSort(tableId, key, dir) {
    var th = document.querySelector('#' + tableId + ' th[data-sort="' + key + '"]');
    if (th) {
      th.classList.add('sortable');
      th.classList.add(dir === 1 ? 'sort-asc' : 'sort-desc');
    }
  }

  // ---------------------------------------------------------------------
  // History table
  // ---------------------------------------------------------------------

  var body = document.getElementById('searches-body');
  var emptyMsg = document.getElementById('empty-msg');

  function renderRows(list) {
    if (!list.length) {
      body.innerHTML = '';
      emptyMsg.style.display = 'block';
      return;
    }
    emptyMsg.style.display = 'none';
    body.innerHTML = list.map(function (e) {
      var friends = e.friends || [];
      var friendsList = friends.map(function (f) {
        var prob = typeof f.probability === 'number' ? ' (' + f.probability.toFixed(0) + '%)' : '';
        return '<li>' + escapeHtml(f.nickname || f.steamId) + prob + (f.gcName ? ' — GC: ' + escapeHtml(f.gcName) : '') + '</li>';
      }).join('');
      var friendsCell = friends.length
        ? '<details><summary>' + friends.length + ' friend(s)</summary><ul>' + friendsList + '</ul></details>'
        : '0';

      var profileLabel = escapeHtml(e.profile.nickname || e.profile.steamId);
      var flag = flagEmoji(e.profile.countryCode);
      var profileLink = safeProfileLink(e.profile.steamUrl, (flag ? flag + ' ' : '') + profileLabel);

      var topLoc = e.locationGuess && e.locationGuess[0]
        ? escapeHtml(formatLocation(e.locationGuess[0].location)) + ' <span class="muted-small">(' + (typeof e.locationGuess[0].probability === 'number' ? e.locationGuess[0].probability.toFixed(0) : '') + '%)</span>'
        : '<span class="muted-small">—</span>';

      var cheaterCell = e.cheater && typeof e.cheater.score === 'number'
        ? riskBadge(normalizeScore(e.cheater.score))
        : '<span class="muted-small">—</span>';

      var originBits = [];
      if (e.requesterLocale) originBits.push(escapeHtml(e.requesterLocale.toUpperCase()));
      var originFlag = flagEmoji(e.requesterCountry);
      if (originFlag) originBits.push(originFlag);
      if (e.device) originBits.push(e.device === 'mobile' ? '📱' : '💻');
      if (e.requesterBrowserLanguage) originBits.push('🌐 ' + escapeHtml(e.requesterBrowserLanguage));
      var originCell = originBits.length ? originBits.join(' ') : '<span class="muted-small">—</span>';

      var durationCell = typeof e.durationMs === 'number'
        ? (e.durationMs / 1000).toFixed(1) + 's'
        : '<span class="muted-small">—</span>';

      return '<tr>' +
        '<td>' + escapeHtml(formatDate(e.searchedAt)) + '</td>' +
        '<td>' + profileLink + '<br><span class="muted-small">' + escapeHtml(e.profile.steamId) + '</span></td>' +
        '<td>' + escapeHtml(e.profile.gcName || '—') + '</td>' +
        '<td>' + friendsCell + '</td>' +
        '<td>' + topLoc + '</td>' +
        '<td>' + cheaterCell + '</td>' +
        '<td>' + originCell + '</td>' +
        '<td>' + durationCell + '</td>' +
        '</tr>';
    }).join('');
  }

  // Row-level history is a capped window (see getDashboardHistory) while
  // every panel above aggregates all-time: filter, sort and CSV export all
  // operate on this same window, and the note says so explicitly.
  var historyNote = document.getElementById('history-window-note');
  if (historyNote) {
    historyNote.textContent = ds
      ? 'Showing last ' + entries.length + ' of ' + ds.summary.totalSearches + ' searches (filter and export apply to this window)'
      : 'Showing last ' + entries.length + ' searches';
  }

  var historyState = { q: '', key: 'date', dir: -1 };

  function historyKeyFn(key) {
    if (key === 'profile') return function (e) { return ((e.profile.nickname || e.profile.steamId) || ''); };
    if (key === 'friends') return function (e) { return (e.friends || []).length; };
    if (key === 'location') return function (e) {
      var g = e.locationGuess && e.locationGuess[0];
      return (g && g.location) ? formatLocation(g.location) : null;
    };
    if (key === 'cheater') return function (e) {
      return (e.cheater && typeof e.cheater.score === 'number') ? normalizeScore(e.cheater.score) : null;
    };
    if (key === 'duration') return function (e) { return (typeof e.durationMs === 'number') ? e.durationMs : null; };
    return function (e) {
      var ms = Date.parse(e.searchedAt);
      return isFinite(ms) ? ms : null;
    };
  }

  function renderHistory() {
    var q = historyState.q;
    var list = !q ? entries : entries.filter(function (e) {
      var haystack = [
        e.profile.steamId, e.profile.nickname, e.profile.gcName,
        e.requesterLocale, e.requesterCountry, e.device,
        e.locationGuess && e.locationGuess[0] ? formatLocation(e.locationGuess[0].location) : '',
      ].concat((e.friends || []).flatMap(function (f) { return [f.steamId, f.nickname, f.gcName]; }))
        .filter(Boolean).join(' ').toLowerCase();
      return haystack.indexOf(q) !== -1;
    });
    renderRows(sortList(list, historyKeyFn(historyState.key), historyState.dir));
  }

  attachThSort('searches-table', 'date', -1, function (key, dir) {
    historyState.key = key;
    historyState.dir = dir;
    renderHistory();
  });
  markInitialSort('searches-table', 'date', -1);
  renderHistory();

  document.getElementById('filter').addEventListener('input', function (ev) {
    historyState.q = ev.target.value.trim().toLowerCase();
    renderHistory();
  });

  // ---- Export CSV ----
  document.getElementById('export-csv').addEventListener('click', function () {
    var header = ['Date', 'SteamID', 'Nickname', 'GC Name', 'Language', 'Country', 'Device', 'Duration(s)', 'Cheater(%)', 'Predicted location', 'Friend count'];
    var rows = [header];
    entries.forEach(function (e) {
      rows.push([
        e.searchedAt,
        e.profile.steamId,
        e.profile.nickname || '',
        e.profile.gcName || '',
        e.requesterLocale || '',
        e.requesterCountry || '',
        e.device || '',
        typeof e.durationMs === 'number' ? (e.durationMs / 1000).toFixed(1) : '',
        e.cheater && typeof e.cheater.score === 'number' ? normalizeScore(e.cheater.score).toFixed(1) : '',
        // formatLocation, not the raw value: locationGuess[0].location is
        // an OBJECT (cityName/stateName/...), and String(obj) would export
        // the literal text "[object Object]". formatLocation handles the
        // object, string and missing shapes alike.
        (e.locationGuess && e.locationGuess[0] ? formatLocation(e.locationGuess[0].location) : ''),
        (e.friends || []).length,
      ]);
    });

    var csv = rows.map(function (r) {
      return r.map(function (v) {
        var s = csvSafeCell(v);
        s = s.replace(/"/g, '""');
        return /[",\\r\\n]/.test(s) ? '"' + s + '"' : s;
      }).join(',');
    }).join('\\n');

    var blob = new Blob(['\\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    // The export covers the history WINDOW, not the full database (see
    // getDashboardHistory): stamp the window into the filename so a saved
    // file can never be mistaken for a complete backup.
    var stamp = new Date().toISOString().slice(0, 10);
    var windowTag = ds
      ? '-last' + entries.length + 'of' + ds.summary.totalSearches
      : '-last' + entries.length;
    a.download = 'steamreveal-analytics-' + stamp + windowTag + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
})();
</script>

</body>
</html>`;

/** Closes the entries block and opens the watch block (joined by buildAnalyticsHtml). */
const WATCH_DB_MID = `</script>
<script type="application/json" id="watch-db">`;

/** Closes the watch block and opens the login-funnel block (joined by buildAnalyticsHtml). */
const FUNNEL_DB_MID = `</script>
<script type="application/json" id="login-funnel-db">`;

/** Closes the login-funnel block and opens the modal-stats block (joined by buildAnalyticsHtml). */
const MODAL_DB_MID = `</script>
<script type="application/json" id="modal-stats-db">`;

/** Closes the modal-stats block and opens the dashboard-stats block (joined by buildAnalyticsHtml). */
const STATS_DB_MID = `</script>
<script type="application/json" id="dashboard-stats-db">`;

/**
 * Assembles a full analytics.html from the dashboard shell (HEAD/TAIL,
 * above) around the already-serialized JSON payloads, in order: the
 * searches array for the <script id="db"> block, the Watch aggregates
 * (or 'null' when those reads failed) for the <script id="watch-db">
 * block, the login funnel aggregates (or 'null') for the
 * <script id="login-funnel-db"> block, the promo-modal aggregates
 * (or 'null') for the <script id="modal-stats-db"> block, and the
 * pre-aggregated search stats (or 'null') for the
 * <script id="dashboard-stats-db"> block.
 *
 * Deliberately takes pre-serialized strings rather than SearchRecord[]:
 * this file only knows about markup/styling/behavior, not about what a
 * "search record" is or how it should be escaped for embedding (that's
 * dashboardRender.ts's job -- see its `<` -> `\u003c` escaping, which
 * guards against a malicious nickname/URL containing "</script>").
 * Keeping that split also avoids a circular import, since dashboardRender.ts
 * already imports from this file.
 */

/**
 * Named JSON blocks (five same-type strings — positional args silently
 * swapped funnel/modals/stats once already in review, so this is an
 * object now: a swapped key is a loud type error, never a wrong panel).
 */
export interface DashboardHtmlBlocks {
  entries: string;
  watch?: string;
  funnel?: string;
  modals?: string;
  stats?: string;
}

export const buildAnalyticsHtml = (blocks: DashboardHtmlBlocks): string => {
  const {
    entries,
    watch = 'null',
    funnel = 'null',
    modals = 'null',
    stats = 'null',
  } = blocks;
  return `${ANALYTICS_DASHBOARD_HEAD}\n${entries}\n${WATCH_DB_MID}\n${watch}\n${FUNNEL_DB_MID}\n${funnel}\n${MODAL_DB_MID}\n${modals}\n${STATS_DB_MID}\n${stats}\n${ANALYTICS_DASHBOARD_TAIL}`;
};

/**
 * Convenience wrapper for an empty-history dashboard — used by tests and by
 * dashboardRender.ts's renderDashboard() when there are no records at all.
 */
export const buildEmptyAnalyticsHtml = (): string =>
  buildAnalyticsHtml({ entries: '[]' });
