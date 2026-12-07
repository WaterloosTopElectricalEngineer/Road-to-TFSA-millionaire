# Road to TFSA Millionaire

Road to TFSA Millionaire is a static congressional-trading research site with a scheduled Python data pipeline. It reads actual House and Senate periodic transaction reports through a checksum-validated public mirror, compares trading activity and filing delays, and can calculate stock returns and run cash-constrained simulations once authorized daily prices are available.

## Quick start

Use Python 3.12 and Node.js 22.12+ (CI uses Node 24). Run from the project root on Linux, macOS, or WSL.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm --prefix frontend ci
python -m backend.update
npm --prefix frontend run dev -- --host 0.0.0.0
```

Open `http://localhost:5173`. The default import uses the current and previous filing years and needs no API keys. It creates the local, ignored `frontend/public/data/snapshot.json`. The producer stores its cached source shards and discovery ledger in `data/cache/`. For production, run `npm --prefix frontend run build` and `npm --prefix frontend run preview -- --host 0.0.0.0`. Vite compresses the snapshot for the production build. Current browsers with `DecompressionStream` are supported.

```sh
# Select a bigger historical window.
python -m backend.update --years 2022 2023 2024 2025 2026

# Direct House-only source. Install pdftotext first (poppler-utils on Ubuntu, poppler on macOS).
python -m backend.update --source house --years 2026 --limit 100
```

The direct adapter is useful when evaluating official House records independently of the mirror. It deduplicates cross-filing exact matches, preserves repeated rows within a filing and quarantines non-New electronic transaction statuses. For a manually verified complete replacement write a JSON object of original document IDs to replacement IDs and pass `--amendments PATH`. A partial correction is unsuitable for a whole-document replacement. The direct adapter does not run OCR and does not reconcile every amendment automatically. The public mirror is the default for reconciled active records from both chambers. Source selection replaces the snapshot with that source's view.

## Pricing and credentials

### Local split-adjusted CSV

Obtain data whose terms permit your intended use. Include SPY and the desired stock symbols. Use a complete SPY trading-session history covering the period and consistent split-adjusted opens and closes across each symbol. Each `ticker,date,open,close` row represents one completed U.S. session, with an ISO date. The CSV itself is not read by the web app.

```sh
CAPITOL_PRICE_CSV=/absolute/path/to/bars.csv python -m backend.update
```

### Alpaca

[Alpaca's Basic plan](https://docs.alpaca.markets/us/docs/about-market-data-api) lists historical IEX data and 200 calls/minute. Generate API credentials in your account. Create a private local `.env` from `.env.example`, set `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY`, and export them before running the updater.

```sh
set -a
. ./.env
set +a
python -m backend.update
```

The adapter requests completed, split-adjusted IEX daily bars, paginated in batches and refreshed at most once per local date while a successful snapshot is available. IEX coverage can have gaps and does not represent the full market. A same-day new symbol may wait for the following refresh. The latest displayed close is dated, and prices are absent when the provider is unconfigured or the exact price is missing. The production snapshot contains prices and derived results when the adapter is enabled. Review [Alpaca market data terms](https://files.alpaca.markets/disclosures/library/TermsAndConditions.pdf) and your applicable plan agreement before exposing prices, derived measurements or caches to others. A free API key alone does not grant public redistribution rights.

## GitHub Pages and scheduled updates

1. Create a GitHub repository, use `main` as the default branch, and push this project's source. Keep `.env`, downloaded PDFs, price files and generated data out of Git.
   ```sh
   git add .
   git commit -m "Build Road to TFSA Millionaire"
   git remote add origin https://github.com/OWNER/REPO.git
   git push -u origin main
   ```
2. To publish, first make sure your planned use of disclosures and any prices is permitted. For free public hosting, use a public repository. Go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. In **Settings → Secrets and variables → Actions → Variables**, optionally set `PUBLISH_PAGES` to `false` to run data jobs without publishing, or to `true` to explicitly enable publishing. With it unset, the workflow publishes when GitHub Pages is enabled. The optional `DISCLOSURE_SOURCE` can be `public` (default) or `house`.
4. To publish or cache licensed market data, enable the adapter only when your rights cover the repository’s users, artifacts, cache and site. Add `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` as **Actions secrets** and set the Actions variable `ENABLE_HOSTED_MARKET_DATA=true`. Leave that variable unset for a filings-only deployment. The authorized CSV adapter is intended for local runs.
5. Under **Actions → Refresh Road to TFSA Millionaire → Run workflow**, choose the default branch and run it. The deployment job reports the Pages URL. For a repository project site it is usually `https://OWNER.github.io/REPO/`; use the job's URL for custom domains or organizational policies.
6. Subsequent scheduled runs start at minute 17 each hour, subject to GitHub scheduling and upstream limits. The audited mirror targets one refresh every 20 hours. Check **Settings** on the site for upstream and local update times. A failed refresh preserves the cached last good structured data if available and publishes its failed attempt state. The workflow also surfaces the failure in Actions.

The workflow serializes refreshes, preserves normalized state in the Actions cache and keeps credentials on the runner. GitHub caches can expire or be evicted. Keep a backup of the normalized discovery and alert state if historical observation continuity matters. If the prior cache is unavailable, the new run establishes a fresh observation baseline. Existing Pages content continues serving unless a later deployment replaces it. GitHub may disable scheduled runs in inactive public repositories. Re-enable the workflow in **Actions** and trigger a manual refresh when needed.

### Optional Discord alerts

Create a Discord channel webhook. Set `DISCORD_WEBHOOK` as a GitHub Actions secret, or export it locally and run `python -m backend.update --alerts`. Optional Actions variables accept:

| Variable | Default | Format |
| --- | --- | --- |
| `ALERT_ACTIONS` | `purchase` | Comma-separated lowercase action names, such as `purchase,sale,partial sale` |
| `ALERT_TICKERS` | Any | Comma-separated uppercase tickers |
| `ALERT_MEMBER_IDS` | Any | Comma-separated Bioguide IDs |
| `ALERT_MAX_DELAY` | 14 | Largest allowed filing delay in calendar days |
| `ALERT_MIN_AMOUNT` | 1001 | Minimum reported lower endpoint in USD |

The first alert run establishes a baseline without sending past disclosures. Later runs send newly observed qualifying rows under 24 hours old and record acknowledgments. A network interruption immediately after Discord accepts a message can lead to a retry. Browser watchlists and saved screens stay local and are configured independently of automation.

## Data source evaluation

| Source | Availability and decision |
| --- | --- |
| [congressional-disclosures code](https://github.com/austin-starks/congressional-disclosures) and [audited public dataset](https://huggingface.co/datasets/austin-starks/congressional-stock-trades) | Default. The code is MIT-licensed. The public data requires no key for the manifest and Parquet shards and is subject to its separate [data use notice](https://huggingface.co/datasets/austin-starks/congressional-stock-trades/blob/main/LICENSE_DATA.md). The mirror targets 20-hour updates and exposes historical shards since 2012. Road to TFSA Millionaire validates its audit flag and shard checksums, uses reconciled active events, and links the official filings. No formal free availability or throughput guarantee was found. |
| [U.S. House Clerk](https://disclosures-clerk.house.gov/FinancialDisclosure) | Alternate. Public annual ZIP indexes and original PDFs work without credentials. The adapter limits request rate, caches files, retries transient errors and supports electronic PDFs. Source use is subject to [5 U.S.C. § 13107](https://uscode.house.gov/us/usc/t5/s13107/). |
| [Senate Ethics financial disclosure](https://www.ethics.senate.gov/ethicsrules/financialdisclosure/) | Official provenance for Senate transactions. Road to TFSA Millionaire uses the published dataset for Senate records. It does not automate or bypass the Senate eFD access agreement. |
| [Congress-Legislators](https://github.com/unitedstates/congress-legislators) | Public-domain current and historical roster for Bioguide IDs, chamber, party, and state. Unresolved metadata stays unavailable. |
| [Quiver](https://api.quiverquant.com/pricing/) and [Unusual Whales](https://unusualwhales.com/pricing?product=api) | Both advertise subscription congressional trade APIs. No paid key, automatic collection or redistribution assumption. |
| [Capitol Trades](https://www.capitoltrades.com/), SteadyShares, Greederboard | Product references. A supported no-cost bulk API grant and redistribution rights were not established. No adapter or scraping. |
| [Alpaca Market Data](https://docs.alpaca.markets/us/docs/about-market-data-api) | Optional free Basic IEX adapter with keys, limited market coverage and use restrictions. SPY supplies the U.S. market-session calendar and default benchmark. An authorized adjusted CSV is the second adapter. |

Public accessibility does not establish unrestricted reuse. The statutory rules include restrictions on commercial use, solicitation, and credit-rating uses. The repository omits the live snapshot by default, and hosted deployment is opt-in.

## Analytics and backtesting

- **Filing speed and activity.** Filing delay is the calendar difference between execution and filing. Recent activity covers today and the preceding 29 days, based on execution. Filing and discovery windows are separately available. Monthly frequency uses calendar coverage, including quiet months. Transaction range midpoints provide volume estimates, with open-ended ranges excluded.
- **Execution and post-disclosure returns.** Execution uses the exact trade-date close. The post-disclosure model enters at the next available SPY session after observed disclosure availability and requires an exact opening bar for the security. Both calculations use the latest observed security close, and SPY uses the identical start and end sessions. Excess is measured in percentage points. Each fixed horizon lands 1, 5, 10, 21, 42, 63, 126 or 252 market sessions after entry. Missing endpoints and immature horizons yield unavailable observations.
- **Information boundary.** The mirror computes `availableAt` from the official filed day, rather than providing a measured publication timestamp. The default records Road to TFSA Millionaire's own first observation. The first backfill therefore does not generate historical signals before this app could have known about them. Superseded versions that had been observed by the app remain in the simulation ledger with a retirement date. Corrections never move a trade's first observation earlier. Use `--availability filing` only for explicitly labeled filing-date proxy research. The strict backtester rejects this mode.
- **Eligibility and execution.** A 21-session outcome counts toward a historical trader filter only when its end date precedes the simulated execution session. The performance gate requires 20 prior benchmark-aligned purchases. Frequency uses modeled disclosures in the prior 365 days. The strategy delay limit runs from execution to modeled signal availability. Capital, aggregate ticker weight, position count, next-session openings, sale exits, commissions and slippage are enforced during the simulation. Positions left open at the end are valued at the latest available close. Missing entry prices skip signals. Missing exit opens defer exits, and missing interim closes use the last mark. Sharpe uses daily changes and a zero risk-free rate when the sample is sufficient.
- **Interpretation.** Trade-level estimates and simulated strategy returns cannot establish members' actual gains. Sales show subsequent asset movement. Splits are addressed through adjusted bars, while dividends, identifier histories, sector mapping, delisting proceeds, comprehensive corporate-action handling, and exact portfolio reconstruction remain outside this release. Unknown publication times keep publication-based counts blank. Win rates and descriptive statistics use eligible purchases and correlated trades limit statistical inference. No confidence intervals are currently reported.

## Project layout

```text
backend/
  providers.py        House, roster and market-price adapters
  public_snapshot.py Audited House/Senate manifest and Parquet adapter
  analytics.py       Benchmark-aligned and fixed-horizon calculations
  update.py          State, publication and alerts
  tests/             Deterministic pipeline validation
frontend/
  src/               React research dashboard, screens and backtesting engine
  public/data/       Generated local snapshot, ignored by Git
  tests/             Browser and backtesting tests
.github/workflows/   Scheduled refresh/Pages deployment and continuous checks
```

## Checks and troubleshooting

```sh
python -m unittest discover -s backend/tests -v
npm --prefix frontend run build
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend test
# Use a system browser when available:
CHROMIUM_PATH=/usr/bin/chromium npm --prefix frontend test
```

- **Screener shows zero members.** The default requires 20 eligible 21-session purchases, positive benchmark excess, quick filing and recent execution. Use **Show all traders** to browse report coverage without qualifying price histories.
- **The snapshot still shows old data.** Check upstream freshness on Settings. A mirror refresh and an hourly job check are separate events. Look for downloader errors in Actions or rerun the local updater. Use `--source house` explicitly for a direct House-only view.
- **Backtest shows cash and benchmark only.** Confirm price and calendar coverage. In observed mode, historical imports become eligible only after first discovery, even if filing dates are years older. Active known signals may still fail the selected delay or other filters.
- **No price history or benchmark.** Check both API secrets or the CSV path and ensure SPY has positive, unique, completed daily bars alongside the ticker history. For an intentional reset run `python -m backend.update --clear-prices` with price variables unset.
- **Local import and production disagree.** Compare source, years, latest upstream check, price coverage and the discovery state. GitHub runners do not see your local filesystem.

## Scope and costs

The dashboard, browse-all screener, recent feed, stock/member/transaction pages, local watchlists, saved screens and provider updates work with disclosures alone. The advanced return screens and simulation use actual authorized market data when configured. Live Alpaca authentication, Discord delivery with a real webhook and an external Pages deployment require user configuration. Price, backtest, mobile and watchlist behavior are tested with deterministic fixtures. The project does not implement member portfolios, official portraits, sector classification, email or Telegram delivery, or all proposed alert types.

Local filing research can run at $0 in subscription fees. Standard [GitHub-hosted Actions](https://docs.github.com/en/actions/concepts/billing-and-usage) are free on public repositories and [Pages on GitHub Free](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) is available for public repos within usage limits. Private hosted workloads have plan allowances and a different Pages eligibility model. Provider terms, pricing, quotas and availability can change. Stay within the current limits and retain a replacement data provider path.

For research only. Disclosures and trading patterns provide no basis on their own for conclusions about unlawful conduct. Investing involves risk.

### Free MarketParquet dashboard gains

Generate a key on the [MarketParquet account page](https://marketparquet.com/account). Add it as the GitHub Actions repository secret `MARKETPARQUET_API_KEY` or pass that environment variable to the local updater. The adapter requests only the recent daily free window. The raw daily bars stay in memory and are never written to the public snapshot or the Actions cache. The site publishes derived dashboard gains and credits MarketParquet. See the [data license](https://marketparquet.com/license).

These estimates use the next market open following known publication, falling back to the official filing date when the publication timestamp is unknown. They do not feed the strict backtester. Trades with incomplete price coverage or an immature horizon are excluded. The dashboard shows the longest completed gain per member in 21-session increments, up to 252 sessions. Derived return checkpoints are retained across overlapping downloads so the rolling free window can mature older purchases to a full year without storing raw prices.

Member profiles show cumulative modeled USD gains and losses for covered common-stock purchases, from the earliest available dated return checkpoint. Each purchase uses the midpoint of its reported amount and contributes only the change in its estimated gain at each checkpoint. Sales and undisclosed holdings are excluded. Update timestamps are displayed in Toronto time with daylight saving applied automatically.

## Government Contracts

The Government Contracts tab uses the [USAspending award search API](https://api.usaspending.gov/docs/endpoints) for newly signed federal prime contracts. The snapshot covers a rolling 30-day search window and combines up to 300 recent and 200 large awards, deduplicated by award ID. An hourly workflow checks whether a contract refresh is due, targets roughly every six hours, and also refreshes on manual runs. Publication can lag the award date.

Filters include award date, federal obligations, reported procurement business size, recipient classifications, contract type, and NAICS industry. Stock tickers use conservative name matches to the SEC directory, including the reported parent when available. Stock options are checked against Cboe’s four published underlying directories. Missing market or business records remain unknown. The amount is cumulative federal obligations on the award. Run `python -m backend.contracts` for a local refresh.

The contract tracker classifies the eleven industry themes using keyword rules against award descriptions and NAICS labels. An award can match more than one theme. Company profiles summarize obligations, awards, agencies, business classifications, and market references within the current snapshot and show the matched terms for each theme. The contract potential score is calculated per recipient out of 100 using obligations (45), award recency (25), repeat funded awards (20), and awarding-agency breadth (10). It measures federal contract activity among imported awards.

The Government Contracts table and company profiles show awards with a public ticker match for the recipient or its reported parent. Unmatched recipients are excluded from the dashboard.

## FDA approvals and SEC Form 4

FDA Approvals uses [Drugs@FDA](https://open.fda.gov/apis/drug/drugsfda/) to show original approval actions and efficacy supplements in a rolling 90-day window. It excludes sponsors without a ticker match in the SEC directory and includes a small explicit alias list for known sponsor names. Product and formulation details come from the application. When available, the current label supplies indications and usage, which can span multiple approval actions. Each entry links to the FDA application.

SEC Form 4 uses the [EDGAR daily indexes](https://www.sec.gov/edgar/search-and-access) and the original ownership filings. It reviews up to 700 unique filings from the two most recent available index dates and shows non-derivative purchases reported under transaction code P. It excludes amended filings, sales, grants and option exercises. The details report the transaction date, reporting owners and their relationships, amounts and filing notes. Both feeds target roughly six-hour updates through the existing Actions workflow. Source errors retain the last available snapshot and appear on the affected tab.

When the SEC archive rejects requests from a hosted runner, Form 4 falls back to [Tracefour’s EDGAR filings API](https://tracefour.com/filings), attributed under CC BY 4.0. The fallback uses up to 500 purchases filed in the last 14 days, retains SEC filing links, and may lack transaction footnotes and security names.

The Government filter switches between U.S. and Canadian federal contracts. Canadian records come from Canada's [Proactive Publication of Contracts dataset](https://open.canada.ca/data/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b), provided under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada). The updater checks up to 5,000 recent records from the over-$10,000 disclosure dataset and requires a conservative vendor-name match to the TSX, TSXV, or SEC ticker directory. Montréal Exchange equity-options matches use the Canadian listing. Canadian values remain in CAD and recipient scores are calculated separately by government. Publication can lag the contract date. The scheduled workflow checks the Canadian source roughly every six hours and retains the previous snapshot if the source fails.

The FDA feed shows percentage stock movement from the first covered split-adjusted close on or after the approval date to the latest covered close. Multi-ticker sponsors show each supported ticker separately. The public snapshot carries derived returns and dates, with no MarketParquet raw price bars.

The Ultimate Picks ranks tickers across four categories over 90 days: congressional purchase disclosures, government contract awards, FDA approvals, and Form 4 purchases. Source caps are 40 for Form 4 purchases, 35 for FDA approvals, 20 for government contracts and 5 for Congress. Each category’s top three signals contribute 65%, 25% and 10% of its weight before recency and quality adjustments. The weights are research-informed heuristics, with citations on the dashboard. The default view requires at least two categories. Each score links to the records behind it and tracks agreement among disclosures. Canadian tickers use exchange suffixes to avoid accidental joins to similarly named U.S. symbols.

### Ultimate Picks phone notifications

Use a Discord channel webhook and the Discord mobile app. In Discord, open **Server Settings → Integrations → Webhooks**, create a webhook for a dedicated channel, and copy its URL. Paste it directly into the repository’s GitHub Actions secret named `PICKS_DISCORD_WEBHOOK`. In the mobile app, long-press the channel and choose **Notifications → All Messages**. Enable Discord push notifications in your phone settings.

Run **Actions → Refresh Road to TFSA Millionaire → Run workflow** with **Send a test Discord notification for Ultimate Picks** enabled to confirm delivery. Normal refreshes send a message when a ticker qualifies with points from at least two source categories. An optional Actions variable `PICKS_MIN_SCORE` adds a minimum score from 0 to 100. The first run can send up to five current qualifying tickers. Later runs remember notified tickers until they fall below the threshold. The step skips sends when a source failed and redelivers unacknowledged notifications on a later successful run. Discord delivery is optional and the webhook stays server-side.

Form 4 ownership estimates divide the reported before and after position by the issuer’s outstanding common shares from [SEC Company Facts](https://www.sec.gov/search-filings/edgar-application-programming-interfaces). The change is the reported purchase as a percentage of that denominator, expressed in percentage points. The denominator must have a measurement date on or before the trade, have been filed by the Form 4 filing date, and be no more than 150 days old. The result covers the position reported on that transaction line. Other holdings or share classes may be reported separately.
