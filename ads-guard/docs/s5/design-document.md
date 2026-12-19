# Ads Guard — Google Ads API Design Document

*For the Google Ads API Standard Access application. Tool owner: MMS GROUP (Vietnam). Developer token held on the MMS GROUP manager (MCC) account; Basic Access already granted.*

Screenshots referenced below are in this folder (`01-…png` … `14-…png`). They were taken on demo data with a simulated Google Ads backend, so they contain no real customer data.

## 1. What the tool is

Ads Guard is a web application that Vietnamese agencies and small businesses use to manage their **own** Google Ads accounts (or accounts of clients who granted them access):

- reporting (account, campaign, ad group, keyword, ad, search term, bidding strategy);
- campaign creation and management (Search campaigns, ad groups, keywords, responsive search ads, assets, conversion actions, bidding);
- protection against invalid clicks (IP exclusions);
- matching of website leads to clicks (offline conversion upload).

**Tool type:** full-service tool (creation, management and reporting).
**Users:** agency staff and business owners. Every user signs in to Ads Guard with their own account and role (§3). There is no public, anonymous access to any Google Ads data.
**Not a proxy:** Ads Guard does not resell or re-expose Google Ads API access to other programs. The read-only AI-assistant connector (MCP) only returns aggregated numbers already computed by Ads Guard. AI-proposed changes are queued for human approval and are never forwarded to the API directly (§6).

## 2. Architecture

```
Browser (staff / business owner)
   │  HTTPS, session cookie, role-based permissions
   ▼
Ads Guard server (Node.js 22, single tenant per installation, multi-project)
   ├─ SQLite database (per installation; projects are separated by workspace)
   ├─ Quota ledger (separate SQLite file): counts every Google Ads API call per developer token,
   │  spreads the daily operation budget across sync / reports / user actions, blocks calls when the
   │  ledger cannot be written
   ├─ Change log: every mutate is logged before it is sent and updated with the result
   └─ Scheduled sync (reports, every few hours) → Google Ads API (REST, googleAds:searchStream)
```

- Google Ads API is called over REST from the server only. The browser never sees access tokens, refresh tokens or the developer token.
- Each project (one advertiser) is bound to exactly one Google Ads customer ID, chosen by the user from the accounts their Google login can access (`customers:listAccessibleCustomers`).

## 3. Sign-in and authorization flow

1. **Ads Guard login** (screenshot 01). Users sign in with username and password. Two-factor authentication (TOTP) and recovery codes are available. Roles are owner, manager, ads staff, sales, viewer and client portal. Each API route needs a permission: for example, any Google Ads change needs `ads.edit`. Viewers and sales staff cannot change campaigns.
2. **Google OAuth** (screenshot 02). The project owner clicks *Connect Google* and goes through Google's consent screen.
   - Flow: authorization code, `access_type=offline`.
   - Scopes: `adwords`, plus optional read-only Analytics and Search Console, `drive.file` (backups), `openid` and `email`.
   - The refresh token is stored **encrypted at rest** (AES-256-GCM). The key lives outside the database, in the `SECRETS_KEY` environment variable or a key file with mode 600.
   - Access tokens are kept in memory only.
3. **Account selection** (screenshot 02). The user picks the Google Ads account for the project. Manager accounts are expanded to their client accounts. Test accounts are labelled `[TEST]`.
4. **Disconnect.** *Disconnect* revokes the token at Google (`oauth2.googleapis.com/revoke`) and deletes it locally.

Public pages for brand verification: `/home`, `/privacy`, `/terms`, in English and Vietnamese. The privacy policy contains the Google API Services User Data Policy *Limited Use* statement.

## 4. Data read from Google Ads (reporting)

All reads use GAQL through `googleAds:searchStream`. Results are cached in the project's database for reports and comparisons.

| RMF | Screen | Resources / fields |
|---|---|---|
| R.10 | Campaigns → account totals (03) | `campaign` metrics aggregated: impressions, clicks, CTR, average CPC, cost, conversions, CPA |
| R.20 | Campaigns table (03) | `campaign` + `campaign_budget`, impression share |
| R.40 | Campaign → ads (05) | `ad_group_ad` (status, policy approval, ad strength, RSA text, final URL) + 30-day metrics |
| R.50 | Ads advanced → Quality score (12) | `ad_group_criterion` quality info, `position_estimates` (first page, top of page, first position CPC), `keyword_view` metrics |
| R.130 | Campaigns → bidding strategies (08) | `campaign.bidding_strategy_type`, `bidding_strategy_system_status`, targets; `bidding_strategy` (portfolio) |
| — | Search terms, devices, hours, locations, audiences, PMax channels, recommendations (labelled *Google Ads Recommendations*), change history | standard report resources |

## 5. Data written to Google Ads (creation and management)

Every change is made by a signed-in user with the `ads.edit` permission. It needs explicit confirmation in a dialog that says *"Change on Google Ads"* and whether the change can be undone. It is recorded in the change log (who, when, before → after).

| RMF | Action | API |
|---|---|---|
| C.10 / C.30 / C.96–98 | Create a Search campaign: budget, network settings, locations, **language**, schedule, negatives, ad groups, keywords and RSAs. The **bidding strategy and target** (Maximize clicks, Maximize conversions, Target CPA, Target ROAS) are chosen at creation (11). The whole campaign is sent in one atomic `googleAds:mutate`, after a `validateOnly` pass and an internal draft-approval step. It is **always created PAUSED**. | `googleAds:mutate` |
| C.190 | Add an ad group (keywords + RSA created **paused**) to an existing Search campaign (07) | `googleAds:mutate` |
| C.75 | Account-level callout assets: add / remove (10) | `assets`, `customerAssets` |
| C.65 | Create a webpage conversion action and show the global site tag + event snippet (10) | `conversionActions:mutate`, `conversion_action.tag_snippets` |
| M.10 | Edit campaign name, start date, end date (04) | `campaigns:mutate` (`name`, `start_date_time`, `end_date_time`) |
| M.96–98 | Change the bidding strategy or the target CPA / target ROAS / max-CPC ceiling directly (09). Portfolio strategies are refused, so other campaigns are never affected. | `campaigns:mutate` |
| M.110 | Pause / enable / **remove** a campaign. To remove, the user must type the exact campaign name, and the server checks it again (04). | `campaigns:mutate` |
| M.130 | Edit RSA headlines, descriptions, final URL (06); pause / enable ads | `ads:mutate`, `adGroupAds:mutate` |
| M.140 | Change keyword CPC bid, remove keyword, pause / enable keyword (05) | `adGroupCriteria:mutate` |
| — | Budgets, negative keywords (campaign and shared lists), IP exclusions, ad schedule / device bid adjustments, offline click conversions | respective services |

Automatic rules (e.g. "pause when CPA exceeds X") create **proposals** that a person approves. Large changes, such as brand campaigns, high-spend campaigns or big budget increases, always wait for approval.

## 6. AI assistant connector (MCP) — compliance mode

Ads Guard offers an MCP endpoint so a business owner can ask an AI assistant questions about their own account in Vietnamese.

- **Read tools** return aggregated numbers already stored by Ads Guard: spend, CPA, wasted search terms, lead counts. No personal data is returned: no phone numbers, names or e-mails, and IP addresses are masked. The endpoint does not accept GAQL and does not call the Google Ads API on behalf of the assistant.
- **Write tools are in compliance mode by default** (screenshots 13, 14). `apply_fix` / `undo_fix` only create a *request* in Ads Guard and change nothing on Google Ads.
  - A signed-in user with `ads.edit` reviews each request on the Optimize page and clicks *Approve* or *Dismiss*.
  - Only then does Ads Guard make the change, under that user's name.
  - Requests expire after 7 days.
- A "direct" mode exists only for self-hosted installations with their own Google Cloud project. It is off by default, needs a confirmation to turn on, and will not be enabled on the project that holds this developer token.

## 7. Quota and reliability

- A persistent quota ledger records every Google Ads API operation per developer token. The daily budget is split between background sync, reports and user actions. Retries back off when Google returns `RESOURCE_EXHAUSTED`.
- If the ledger cannot be written, Ads Guard **stops calling Google Ads** instead of guessing. It does not fall back to in-memory counting.
- Report results are cached (e.g. the bidding report for 15 minutes) to avoid repeated identical queries.

## 8. Personal data and Google user data

- **Google user data** (Google Ads reports, account names, OAuth tokens) is used only to provide the features above to the user who connected it. It is not sold, not used for advertising, and not shared with third parties except the AI provider. The AI provider is used only when the user explicitly asks for an AI analysis, and it receives only aggregated metrics.
- **Website visitor and lead data** is collected by the customer's own tracking script, under Vietnam's Personal Data Protection Law 91/2025/QH15 and Decree 356/2025.
  - Visitors see a consent banner with no pre-selected choice, and consent is logged.
  - Visit details (IP, pages, clicks) are deleted automatically after a configurable period (default 395 days, range 90–1,100). Daily aggregates are kept.
  - Lead names, phones and e-mails can be anonymized after N days.
  - A deletion request for one person (by phone or e-mail) is executed from Settings → Privacy, and the action is logged.
- **Retention.**
  - Report snapshots and the change log are kept up to 400 days.
  - A deleted project goes to a 7-day trash, then is purged.
  - Disconnecting Google revokes the token immediately.
- **Security.**
  - Secrets are encrypted at rest (AES-256-GCM).
  - Passwords are hashed, and two-factor authentication is available.
  - Permissions are role-based, with an access log of who viewed or exported lead lists.
  - All traffic uses HTTPS.
- **Stop requests.** A customer can disconnect at any time from the Connect page. Written requests to stop processing are handled within 3 business days.

## 9. Screenshots

| # | File | Shows |
|---|---|---|
| 1 | 01-dang-nhap.png | Ads Guard sign-in |
| 2 | 02-ket-noi-google-ads.png | Google Ads connection and account selection (test account) |
| 3 | 03-r10-tong-tai-khoan.png | R.10 account totals, R.20 campaigns |
| 4 | 04-m10-m110-cai-dat-chien-dich.png | M.10 name / dates, M.110 remove with typed confirmation |
| 5 | 05-m140-r40-tu-khoa-mau-quang-cao.png | M.140 keyword bids / remove, R.40 ads report |
| 6 | 06-m130-sua-mau-quang-cao.png | M.130 edit responsive search ad |
| 7 | 07-c190-them-nhom-quang-cao.png | C.190 add ad group to existing campaign |
| 8 | 08-r130-chien-luoc-gia-thau.png | R.130 bidding strategy report |
| 9 | 09-m96-98-sua-gia-thau.png | M.96–98 change bidding strategy / targets |
| 10 | 10-c75-c65-tai-khoan.png | C.75 account callouts, C.65 webpage conversion + tag |
| 11 | 11-c10-dung-chien-dich.png | C.10 / C.30 / C.96–98 campaign creation with bidding and language |
| 12 | 12-r50-goi-y-google.png | R.50 quality score + first-page / top-of-page / first-position bids, *Google Ads Recommendations* tab |
| 13 | 13-duyet-yeu-cau-tro-ly-ai.png | AI-assistant requests waiting for human approval |
| 14 | 14-mcp-che-do-tuan-thu.png | MCP compliance mode (direct write off) |

To regenerate the screenshots: `node scripts/rmf-screens.mjs`. This uses demo data and a simulated Google Ads backend.
