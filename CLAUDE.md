# CLAUDE.md — EduCraft HQ

## Project Overview

EduCraft HQ is a full-stack operations platform for EduCraft, a Nigerian academic services company. It manages the entire business: client intake, project tracking, worker assignment, quality assurance, ambassador management, financial reporting, and delivery.

EduCraft provides academic writing (final year projects, seminar reports, term papers, IT reports), presentations, CV/resume design, editing, and publication services to university students across Nigeria. The platform is scaling from ~100 projects/year toward 15,000 projects/year (₦1 billion revenue target).

**Founder:** Prince Amadin (amadinprince26@gmail.com)
**Contact:** 07063421088 | educraft611@gmail.com
**Brand tagline:** "EduCraft — Providing Affordable Academic Services"

## Deployment policy

**Push directly to `main` (production) at the end of every session — not a feature branch.** The app has no real users yet; the founder is the only person using it, so production and preview are the same thing right now, and a feature branch just adds a manual merge step for no benefit. Don't ask before pushing to `main` under this policy — it's standing authorization, not a one-off.

This reverses once the app goes live to real users — the founder will say explicitly when that happens. From that point, go back to feature branches / PRs for review before touching `main`.

## AI usage tracking

**The API key is an admin setting (24 Nov 2026, founder).** The key HQ makes its Claude calls with is changed on **Settings > General** or on the **AI usage** tab (the same `ClaudeApiKeyCard` on both, founder only) — no code edit, no Vercel change, no redeploy. `resolveAnthropicKey()` in `src/lib/anthropic-key.ts` resolves it per call the way `resolveFxRate` resolves the ₦/$ rate: the saved key wins, `ANTHROPIC_API_KEY` is the fallback, nothing is cached, so a new key takes effect on the very next call. It is stored sealed with AES-256-GCM (`src/lib/secret-box.ts`, key derived from `AUTH_SECRET` with a purpose string) in `Setting` rows `ai.anthropicApiKey` / `…Hint` / `…SetAt` / `…SetById` / `…VerifiedAt`; only a masked hint (`sk-ant-api03…9fQa`) ever leaves the server, and the key is never in a response, a log line or the `CashflowAuditLog` row (`changed_anthropic_key` / `cleared_anthropic_key`, hints only). A save is proved against Anthropic first with `GET /v1/models` (free, no beta header): **every 4xx except 408 and 429** refuses the save with Anthropic's own message (`anthropicRefusedKey(status)`, pure, in `anthropic-key.ts`), while a 5xx, a throttle, a timeout or no network saves it **unverified** and says so, so an Anthropic outage can never lock the founder out of changing his own key. **It was 401/403 only until 26 Nov 2026, and that let an unusable key through:** a key that is not scoped to a workspace answers **400** "not scoped to a workspace" on every endpoint, so it was saved unverified. **The prefix is NOT the tell** — the replacement key the founder saved the same day is also `sk-ant-usr-…` and works; what separates them is the workspace scope, which only Anthropic's own answer reveals, which is exactly why the save must believe that answer. Once saved such a key beats `ANTHROPIC_API_KEY`, so every Claude call in HQ fails. One was saved on 24 Nov and found on 26 Nov by the NALT pilot, which was the first call to touch it (nothing had asked Claude for anything since 5 Oct, so no client work was lost). The card does say "unverified", but nothing else did until a call failed; a 400 now refuses the save outright. The dialog also takes an optional credit balance, for a new account (it calls the existing `setCreditBalance`, which restarts the spend window). If `AUTH_SECRET` is ever rotated the saved key stops decrypting: HQ falls back to the env var, the card says "re-enter it", and nothing throws. `apiKey()` in `anthropic.ts` is resolved ONCE per logical operation and threaded into `callClaudeForJsonOnce` / `streamOnce` / the web-search loop — never inside a retry, so a missing key is not retried as a dropped connection. Routes: `GET | POST | DELETE /api/admin/settings/anthropic-key` (founder only by the `/api/admin/settings` row plus `requireSuperAdmin()`, rate-limited 10/hour). `npm run check:anthropic-key` (56 pure checks: masking, shape, seal/open, a tampered tag, a rotated secret, the status shape, and which HTTP statuses refuse a save). **A QA harness that forces a bad key by swapping `process.env.ANTHROPIC_API_KEY` (as `scripts/tmp/qa-aim.ts` does) no longer works once a key is saved — clear the `Setting` rows instead.**

Every Claude call made through `src/lib/anthropic.ts` is logged to `AiUsageLog` (pass `usage: {...}` to attribute it) and shown at `/admin/finance/ai-usage`. Since Phase 2 the logger also keeps one Operations Reserve expense per project/subsystem per day in step with the log (`rollUpAiExpense` in `services/expenses.ts`, kind `AI`, category "API cost", kobo kept, locked against deletion), so Claude spend appears in Expenses and leaves the bucket automatically. Costs convert USD to naira at `USD_NGN_RATE` (env var, default 1500) — change it in Vercel and redeploy, no code edit; the rate is stored per row at log time, so old rows keep theirs. Model prices live in `src/lib/ai-pricing.ts` (pure; re-exported by `ai-usage-log.ts`): Opus 5.5 is $4 in / $20 out (`SUPERVISOR_FACING_MODEL` in `anthropic.ts`, founder, 30 Sept 2026: what a supervisor reads first is written by Opus 5.5, i.e. the aim and objectives (`objectives-drafter.ts`), the abstract (`preliminary-pages.ts`), and the independent check of the aim and objectives; everything else, chapters and the acknowledgement and abbreviations included, is Sonnet 5; `callClaudeForJson({ model, effort })` sends Opus with tool_choice auto + strict tool (the schema through `toStrictSchema`: every object closed, the limits strict mode refuses removed, the code validators enforce them) + `fallbacks: "default"`, since Opus 5.5 refuses a forced tool choice, and asks once more when a reply calls no tool, step `<step>_notool`); Sonnet 5 is $2 in / $10 out per million tokens (corrected from $3/$15 on 26 Sept 2026; older rows keep the cost they were stored with), prompt-cache writes cost 1.25x the input price and reads 0.1x (`AiUsageLog.cacheWriteTokens` / `cacheReadTokens`, since D2; `inputTokens` is the uncached part), and Anthropic web-search calls add $10 per 1,000 searches (`AiUsageLog.webSearchRequests`, from `usage.server_tool_use.web_search_requests`). Both `callClaudeForJson` and the streamed `streamClaude` log every attempt, failed ones included. Anthropic has no credit-balance API, so the balance is entered manually (super admin) and HQ subtracts logged spend from it.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14+ (App Router) with TypeScript |
| Database | PostgreSQL on Supabase |
| ORM | Prisma (uses `url` for runtime, `directUrl` for migrations) |
| Auth | NextAuth.js (Auth.js) — email/password, role-based |
| Styling | Tailwind CSS with class-based dark mode |
| UI Components | shadcn/ui |
| Charts | Recharts |
| Forms | React Hook Form + Zod validation |
| Icons | react-icons (Lucide family — `react-icons/lu`) |
| Animations | Framer Motion |
| File Storage | AWS S3 or Cloudinary (when implemented) |
| Hosting | **Hostinger** Unlimited Web Hosting, Node 22, at https://educraft-hq.com since 9 Dec 2026 (deploy: `git archive` + the git-ignored `deploy-secrets/hostinger-production.env` as `.env`, TUS upload, `hosting_nodejs_start-build`; requests cut at 60 s, so `REQUEST_BUDGET_MS` defaults to 50 s off Vercel; schedulers are Supabase pg_cron: `orchestrator:schedule`, `cashflow:schedule`, `crons:schedule`) + Supabase (database, pooler in `eu-west-1`). The Vercel project is kept as a disabled fallback, not deleted |

## Key Commands

```bash
# Development
npm run dev                    # Start dev server (localhost:3000)

# Database (ALWAYS use these, not bare prisma commands)
npm run db:migrate             # Run migrations (uses .env.local via dotenv-cli)
npm run db:seed                # Seed database
npm run db:studio              # Open Prisma Studio
npm run db:generate            # Regenerate Prisma client
npm run catalogue:sync         # Dry-run: service prices vs prisma/catalogue.ts (add -- --apply to write; -- --only=PUB[,CODE] limits it to the services approved)
npm run check:rbac             # Access rules vs the executive tab matrix (no DB) — run after touching rbac.ts / sidebar-config.ts
npm run check:finance          # The Phase 2 finance maths vs the spec (no DB) — run after touching src/lib/finance/commission-config.ts
npm run finance:backfill       # Dry run: money confirmed before the finance platform -> buckets, AI usage -> expenses (add -- --apply to write; idempotent)
npm run check:tiers            # Phase 3 tier / activity / badge / message / week rules + the executive rules (Platinum by office, who is an executive's) vs the spec (no DB) — run after touching src/lib/ambassadors/* or src/lib/executive-identity.ts
npm run check:prompts          # Phase D1 prompt loader + department table vs the approved rules (no DB, no Claude) — run after touching src/lib/generation/* or prompts/; -- --print shows a full prompt
npm run check:generation       # Phase D2 chapter generation: stream reader, retries, prices with cache, brief, plan, parts, cache layout, progress, SSE events (no DB, no Claude)
npm run check:modes            # Phase D3 mode classifier: department defaults, keyword scan, client answer, recommendation, conflicts, section pick, COO decision rules (no DB)
npm run check:sources          # Phase D3b objectives + Law/History source stage: department gate, 16-search budget, URL/blocked-site checks, Supreme Court matching, objectives rules, card view, prompt lines (no DB, no Claude)
npm run check:client-material  # The client's own material: word-for-word matching, citations sorted and matched (a review is never the book), chapters to import, the guide in the brief, a reply held to its file, files that do not fit, where the aim/objectives/plan come from (never a guide), the COO's ticks, drafting waits until confirmed, the Mode 1 titles, the looser rules for the client's own wording (no DB, no Claude)
npm run check:dataupload       # Phase D4 client data upload: canUpload edge cases, frozen countdown + progress wording, order -> raw/analysed data, chapter attachment limits, pause clock, upload limits, the overlap guard, client wording (no DB, no Claude)
npm run check:secondary        # Mode 5 secondary data: department → domain routing over every Table A department, the source registry, the catalogue (domains, cache keys), the per-department model-reader enum, the World Bank / CBN / IMF / DHS / OWID / NASA POWER parsers, 8 s timeout + retry policies + request log, the fallback chain, the five missing-variable codes, the specialist's CSV upload, CSV, EViews statistics, correlations, company studies (annual-report figures checked on their page, formulas, panel regressions; reports found on companies' own websites: names across projects, the company-domain and public-address checks, robots.txt, the best copy, the client request), the World Bank search (no DB, no network, no Claude)
npm run check:progress         # Phase D6 progress dashboard: pause phases and wording, pause statuses, SSE event payloads per audience (worker without Claude cost), queue order (express first) and start estimate, event keys, project phase, chapter titles, waiting reasons (no DB)
npm run check:assembly         # Phase D7 document assembly: chapter parser, text rules (et al., dashes, heading case, proper nouns, subscripts, citations), equation OMML, then two whole reports read back from their XML rule by rule against the 71 formatting rules and the founder's preliminary-page template (no DB, no Word, no Claude; -- --out <dir> writes the two .docx files)
npm run check:quality          # Phase D8 quality gate: the 89 checks on a complete fixture report (scripts/fixtures/quality-fixture.ts), one XML or chapter change per rule family that must fail exactly its rule, voice tables vs anti_ai_rules.md, required sections vs the chapter prompt files, scoring (85/89, CRITICAL block), the 30-minute recall, the failure block in a re-generated brief (no DB, no Claude)
npm run check:dataform         # Phase D3c data pauses: pause points per mode, data-request rules (formats, specificity, never generic), submissions, the data text for Chapters 4-5, Excel/CSV extraction, first-bytes checks, PDF pages, attachments in the chapter calls (no DB, no Claude)
npm run check:questionnaire    # Mode 2 questionnaires written in HQ: the content rules (one Likert section per objective, scales, leading/double-barrelled items, never the EduCraft name), the state machine per actor, versions, online responses + the data sheet, the prompt text, the printed Word file read back, the Chapter 3 hold (no DB, no Claude)
npm run check:evidence         # Phase B: "Also use secondary evidence" on Modes 2 and 6 (documents / a published dataset), the socio-legal Law layout (Ch1 methodology, Ch3 = legal framework written as Mode 1 doctrinal, questionnaire hold from Ch4), the mode card rules, the gate sections, the doctrinal-to-socio-legal conversion refusals, the real prompts (no DB, no Claude)
npm run check:orchestrator     # Phase D9 chapter orchestrator: sequence per mode, the three slots, the watchdog (quiet, stalled, failed), the quality gate's results, holds and stops, Start's refusals (a scheduler that is not calling included), alerts sent once, wording for staff and specialists (no DB, no Claude)
npm run orchestrator:schedule  # Dry run: the Supabase job that calls HQ's tick every 30 s (pg_cron + pg_net, address and secret in Vault); -- --apply creates it, -- --status shows its last runs, -- --remove deletes it
npm run check:chapter-review   # Chapter review rules: a chapter's state (AI draft, returned, awaiting approval, approved, changes asked), the approved version, the report's pending chapters, approval refusals, stale complete documents (no DB)
npm run check:chapterdocx      # The Word reader: every fixture chapter built, read back, built again (same text, same document), equations both ways, one Word edit per case, and two chapters edited in real Word 16 (scripts/fixtures/word-edited-chapter*.docx) (no DB, no Word)
npm run chapters:backfill      # Dry run: full reports' Chapter 3+ to "only in the complete project", finished chapters with no AI draft, complete documents built before chapter review (add -- --apply; idempotent; apply only AFTER the code is deployed)
npm run check:chapter-gate     # The chapter gate: each fixture chapter checked on its own Word file, what does not apply to one chapter, blanks and ST11 for AI text vs uploads, the support minimum, R1/R4, EC-00002's citations, what a rewrite can fix, the check/wait/rewrite/hand-over rule, approval refusals (no DB, no Claude)
npm run check:upload-fix       # "Fix these points" on a failed chapter upload: what can be fixed, a file holding two chapters, heading renumbering, tables/figures introduced, the instruction per failure (the banned words, past the quote's cut), Claude's edits and added sections applied safely, the job's lease and view (no DB, no Claude)
npm run check:own-pages        # Our own preliminary/supplementary pages put into the complete document as uploaded: order, sections (Roman front, Chapter One from 1), pictures, footers, lists, footnotes, styles, hyperlinks, unique ids, namespaces (no DB, no Claude; -- --out <dir> writes the merged .docx)
npm run check:appendices       # The appendix writer: written kinds per department and mode, carried files (tables, text, pictures, code), the appendix text format, figure tracing and the never-evidence refusals, the prompts, code at a data pause, and fixture reports read back (APPENDIX A.., the List of Appendices, LA1-LA3) (no DB, no Claude; -- --out <dir> writes the .docx)
npm run check:nalt             # The NALT law rules vs the guide and the professor-corrected benchmark: headings, the mandatory chapters' sections, footnote collection, citation signals (the benchmark's own 446 footnotes), density, the bibliography classifier, the loader's wording (no DB, no Claude, no Word)
npm run check:paper            # The publication arm: the plan validator, the part grouping, PQ10 report wording, PQ13 every number traced to the report, PQ9 citations, and a paper written in the prompt's own output format built and judged by the 73 formatting rules (no DB, no Claude)
npm run check:papers-order     # Papers added to a report as their own linked order: the price, who may add them, the one payment when they are ready (settled once, delivers), the full amount in reminders, client wording (no DB)
npm run check:journal-profile  # Journal profiles: a rule kept only with its line in the guide, limits, simulated data, the release gate, numbered/APA references, one paper per layout judged by the formatting rules (no DB, no Claude; -- --out <dir> writes the .docx files)
npm run journals:seed          # Dry run: the six journals researched for EC-00032, every rule unconfirmed (add -- --apply; never touches one already there)
npm run check:ent              # The ENT arm (business proposal / feasibility report): the finance maths (every table adds up, the balance sheet balances, the student's capital is a hard constraint), naira in words, the inputs validator, the brief and the cover, the part plan, table placement, ENT1-7 + voice, and a fixture report built and read back against the formatting rules (no DB, no Claude; -- --out <dir> writes the .docx)
npm run check:topic-change     # Topic and scope changes (10 Dec 2026): the CEO's fee table, REFINE (one free) / EXPAND (no default fee) / REDUCE / REPLACE (paid money carries over + restart fee by chapters written, 45% of the new total first), the chapter scan, chapters sent back, the order of steps (no DB, no Claude)
npm run check:trust-start      # Started on trust: who may start an unpaid order, the client seeing an unpaid order (status, updates) until they pay, the one pipeline guard it opens (no DB)
npm run check:handoff          # The hand-over: what may go to QA and what is named as missing, HQ's draft sent as it is, what an admin upload says next, each service's own QA list, whose page a link opens ; whose turn it is and what the card says for every kind of work, status and payment; the progress bar never going back; the team thread's hand-overs, and that no client page or service reads it (no DB)
npm run check:chat             # The chat base (17 Dec 2026): edit 15 min / delete 48 h, 3 pins, one reaction each, ticks, one alert per burst, who reaches which chat (the client never the Team chat), names never an email (no DB)
npm run chat:copy              # Dry run: old ProjectTeamMessage / ProjectMessage rows into the chat base, same ids (add -- --apply; -- --client also the client chat and its files; idempotent)
npm run security:rls           # Is Supabase's public data access closed? Tables without row-level security, tables the anon/authenticated roles can reach (add -- --apply to close them). Run after every migration (Connect 0.1, 18 Dec 2026)
npm run check:connect          # EduCraft Connect pure rules (no DB): the Realtime pass (ES256, kid, sub/role only, 1 hour, forged/expired refused), live events carry no content and match only their own chat, more per phase
npm run connect:keygen         # Makes HQ's Connect signing key into .env.local + deploy-secrets without printing it (-- --rotate to replace; Supabase picks up a new public key within ~30 min)
npm run check:balance-hold     # The balance hold (APPROVED = waiting for the client's balance): not active work, worker free, clock stopped, reminders day 3/7/14 then every 14, CEO/COO deliver without the balance (download opens, balance owed), completed 30 quiet days after delivery, the board and the wiring (no DB)
npm run check:registration     # Project registration: the ticked services, the topic rules, the stage machine, buying topics, the money at activation (no DB, no Claude)
npm run check:service-placement # Services page placement and delete: automatic tabs/sections per service, the founder's tabs and section, what is stored, when a delete removes, hides or is refused (no DB)
npm run check:topics           # The topic package: the stage machine, the 60-day hold, free rounds, reminders, the upgrade's money, the deposit in the commission maths, topic picking, and the approved page reaching Chapter One word for word (no DB, no Claude)
npm run check:express          # Express delivery (8 Dec 2026): the per-day schedule (every day priced, each later day cheaper), the quote, the days a client may pick, the on-time outcome with paused days, the fee split (worker share only when on time), commissions on the price without the fee, the queue order (no DB, no Claude)
npm run express:seed           # Dry run: a starting express schedule for each service that had the old flat fee (add -- --apply ONLY after the founder approves; never touches a service that has a schedule)
npm run check:deck             # The Presentation arm: themes, slide limits, layout fit (nothing below 15 pt, nothing outside the margins, long cover titles), Morph injection, the deck plan validator (numbers traced, pictures, budget), ranges and spines, a fixture deck built in two themes (no DB, no Claude; -- --out <dir> writes the .pptx files)
npm run check:universities     # Universities: the one list (prisma/universities.ts), matching what people type, adding one while approving an ambassador (no DB)
npm run universities:sync      # Dry run: schools in prisma/universities.ts that HQ lacks (add -- --apply; only ever adds)
npm run check:range-edit       # Editing a range of chapters as one Word file: cut at each CHAPTER heading, only changed chapters saved, lost headings / MODE_B / newer versions refused, the view/edit access table (no DB, no Claude)
npm run check:cleanup          # Test project cleanup rules: what blocks a delete (Paystack money, someone paid, a processed bonus, a run working), test hints, the typed confirmation, who may flag/unflag, identifiers for appointments, notifications that name a project, deletion summaries (no DB)
npm run check:pdf-download     # The download format picker: which files offer .docx/.pptx + .pdf (never spreadsheets, never a PDF), the address with ?format=pdf, the .pdf name, which files are approved (released; the formatted copy, never the raw upload behind it; never a draft), the topic page stages, the PDF cache key (same document rebuilt = one key) (no DB, no network)
npm run pdf:backfill           # Dry run: approved Word/PowerPoint documents without a PDF copy (add -- --apply to convert them through PDF_CONVERTER_URL; idempotent)
npm run chapters:check-backfill # Dry run only: written chapters whose current text has no settled chapter check, with the FREE layers' verdict for each (no AI, nothing written); the live app checks them
npm run ambassadors:backfill   # Dry run: referral rows, payout records for converted jobs, recount of every ambassador (add -- --apply; idempotent)
npm run screening:seed-bank    # Dry run: the Stage-1 screening question bank from scripts/data/screening-bank.ts (add -- --apply; idempotent by the seed:<key> tag in notes)

# Build
npm run build                  # Production build
npm run lint                   # Lint check
```

**CRITICAL:** Never run `npx prisma migrate dev` directly. Always use `npm run db:migrate`. Prisma CLI reads `.env`, not `.env.local`. The npm scripts use `dotenv-cli` to load `.env.local` correctly.

## User Roles

Four executive roles run HQ (RBAC Phase 1, Sept 2026 — spec: `DATA/EDUCRAFT_RBAC/EDUCRAFT_Phase1_RBAC_Build.md`). Each executive sees only their own domain's tabs and is silently sent home from any other; the Super Admin sees everything and is the only one who assigns roles (Settings > Team & roles).

| Role | Who | What they see | Home |
|---|---|---|---|
| SUPER_ADMIN | Prince Amadin (CEO & Chief Product Officer) | Everything. The only role that assigns roles, edits services/pricing, edits clients | `/admin` (Command Center) |
| CO_CEO_CFO | Jubilee Abiodun (Co-CEO & CFO) | The Finance Platform (dashboard, revenue, payouts, buckets, founder draws, expenses, AI usage, reports — tabs under `/admin/finance`), Clients (read-only), Bank details | `/admin/finance` |
| HOG | Ayomidele Smith Oyomire (Head of Growth) | Ambassadors (incl. the Sponsorship tab: Growth Fund budget + logging sponsorships), Growth, Growth reports, Bank details | `/admin/ambassadors` |
| COO | Emmanuel Mebawondu (Chief Operating Officer) | Projects, QA Review, Research approvals, Client inbox, Workers, Clients (read-only), Payouts (`/admin/finance/payouts`: the worker list only — review and submit to the CFO, never mark paid; marks client payments paid, finance verifies), Operations reports, Bank details | `/admin/projects` |
| WORKER | | Own assignments, earnings, stats only | `/worker` |
| AMBASSADOR | | Own referrals, commissions, leaderboard only | `/ambassador` |
| CLIENT | | Own projects, status, downloads | `/client` |

`OPS_MANAGER` is retired: the enum value stays (no login holds it, nothing offers it) and `effectiveRole()` in `src/lib/rbac.ts` treats it as COO.

### Tab matrix (source of truth: `ROUTE_PERMISSIONS` in `src/lib/rbac.ts`; `npm run check:rbac` enforces it)

| Tab / route | SUPER_ADMIN | CO_CEO_CFO | HOG | COO |
|---|---|---|---|---|
| Command Center `/admin` | Full | — | — | — |
| Projects `/admin/projects` · QA `/admin/qa` · Research approvals `/admin/research-requests` · Journals `/admin/journals` · Client inbox `/admin/client-inbox` · Workers `/admin/workers` | Full | — | — | Full |
| Clients `/admin/clients` | Full | Read-only | — | Read-only |
| Ambassadors `/admin/ambassadors` · Growth `/admin/growth` | Full | — | Full | — |
| Finance `/admin/finance` (incl. expenses, reconciliation) · AI usage `/admin/finance/ai-usage` | Full | Full | — | — |
| Payout queue `/admin/finance/payouts` | Full | Full | — | Review only |
| Reports `/admin/reports/finance` / `growth` / `operations` (`/admin/reports` forwards each role to theirs) | All three | Finance | Growth | Operations |
| Settings: General `/admin/settings` · Team & roles `/admin/settings/team` · Services `/admin/settings/services` | Full | — | — | — |
| Test data `/admin/settings/cleanup` (delete test projects; `/api/admin/cleanup/*`) | Full | — | — | — |
| Bank details `/admin/settings/bank` | Everyone's | Own | Own | Own |

Anything under `/admin` that no row names is SUPER_ADMIN only (fail closed). `/api/admin/*` is judged by the same table (`API_PERMISSIONS`, method-aware: the CFO and COO may only GET `/api/admin/clients`; marking payouts paid is founder + CFO).

**Sessions are re-checked on every request (27 Sept 2026, founder's call):** sessions are 30-day JWTs, but every server-side read of the session (`auth()` in pages, layouts and API routes, and `/api/auth/session`) looks the login up again in the `jwt` callback in `src/lib/auth.ts` (`recheckLogin`, `src/lib/session-check.ts`, tested by `check:rbac`): a deleted login, a switched-off login or a changed role ends the session at once (a role change signs them out rather than swapping the role, because the edge middleware still routes by the role in the cookie). A database error keeps the session and logs `[auth] could not re-check the login`. The middleware cannot reach the database and still judges the token alone, so every signed-in page and API must call `auth()` (they all do; there are no server actions).

## Brand Design System

### Colors

Source of truth: `DATA/EDUCRAFT_UI_CONSTITUTION.md`. Tokens live in `src/app/globals.css`.

**Light theme (default):**
- Page: `#F8F9FA` (`bg-background`)
- Surface: `#FFFFFF` (`bg-card` + `shadow-soft`)
- Zone band: `#F1F3F5` (`bg-zone`)
- Input fill: `#F5F6F4` (`bg-input`, edge `border-input-border`)
- Text primary: `#0F172A` · secondary: `#475569` · tertiary: `#64748B`
- Accent teal: `#0D9488` (hover `#0F766E`)
- Border (last resort only): `#E8EAED`
- Soft shadow: `0 12px 40px rgba(15, 23, 42, 0.06)`

**Dark theme (secondary — multi-surface depth, not navy + borders):**
- Page: `#0B1120` · Surface: `#131B2E` · Elevated: `#1A2540`
- Text primary: `#F1F5F9` · Border: `#1E3048` (barely visible, sparingly)
- Accent teal: `#0D9488` family · Gold: `#F59E0B`

Status hues (gold, success, danger) are set deeper than their fill swatches in the light theme so they stay legible as text.

### Typography
- Headings: Inter, 700 weight
- Body: Inter, 400 weight
- Data/Numbers: JetBrains Mono, 500 weight
- Brand: Poppins, 700 weight

### Critical UI Rules
- 85% of users are on mobile — mobile-first is mandatory
- All icons from `react-icons/lu` (Lucide family) — ZERO emojis anywhere
- All animations via Framer Motion — purposeful, fast (150–500ms), spring physics
- Light theme is default, dark mode toggle available
- **No boxes inside boxes.** Separate with spacing and type first, then a zone (`bg-zone` / `Surface tone="zone"`), then a soft shadow (`surface` / `Card`). A border is the last resort. Never wrap a form, a table or a stat row in a bordered card
- Stats sit on the page (`StatsCard` + `STATS_GRID`); the pipeline is one rail; tables have faint row dividers and no outer container
- Forms: no outer container — `FormSection` headings organise them; `FormActions` for the submit row; `Textarea` / `Input` / `Select` share `fieldClasses`; universities use `UniversityCombobox`
- Page titles use `PageHeader`. Sentence case everywhere; uppercase only on tiny metadata (`.eyebrow`). Monospace only for data, money and IDs — labels use `.meta-label`
- Desktop: collapsible sidebar (240px/64px)
- Mobile: bottom navigation bar (5 icons max), no sidebar
- Tables transform to card layouts on mobile
- Form inputs minimum 48px height for touch targets
- Both themes must look equally polished

### Logo Files
- Dark backgrounds: `public/images/logo/transparent_light_logo.png`
- Light backgrounds: `public/images/logo/transparent_dark_logo.png`
- Theme toggle should swap the logo automatically

## Project Structure

```
src/
├── app/
│   ├── (public)/          # No auth: landing, services, intake, track, apply
│   ├── (auth)/            # Login page
│   ├── (dashboard)/       # Authenticated: admin/, worker/, ambassador/
│   └── api/               # API routes
├── components/
│   ├── ui/                # shadcn/ui components
│   ├── layout/            # Sidebar, Topbar, MobileNav, ThemeToggle
│   ├── dashboard/         # StatsCard, PipelineBar, ActivityFeed, RevenueChart
│   ├── projects/          # ProjectsTable, ProjectDetail, StatusBadge
│   ├── forms/             # Field, FormSection, FormActions, StepShell, TagInput, UniversityCombobox
│   ├── finance/           # RevenueCards, PayoutQueue, CashFlowBreakdown
│   ├── qa/                # QAQueue, QAChecklist
│   └── shared/            # DataTable, SearchInput, EmptyState, LoadingState
├── lib/
│   ├── db.ts              # Prisma client
│   ├── auth.ts            # NextAuth config
│   ├── utils.ts           # Utilities
│   ├── constants.ts       # App constants
│   ├── validations/       # Zod schemas
│   └── services/          # Business logic (projects, payments, assignments)
├── hooks/                 # Custom React hooks
└── types/                 # TypeScript types
```

## Database

PostgreSQL on Supabase. Prisma schema has 14 core models:

**Core:** User, University, Client, Service, ServiceVariant, Project, ProjectFile, ProjectStatusLog, Worker, Ambassador, Payment, Expense, Notification, Setting

**Key relationships:**
- Client → many Projects
- Project → one Worker, one Ambassador, one Service, many Files, many StatusLogs, many Payments
- Ambassador → many Clients (referrals), many Projects
- Worker → many Projects

**ID formats** (single source: `src/lib/id-format.ts`; `nextId()` in `projects.ts` hands out the highest number + 1, never a row count):
- Client: `ECC-0001` (4-digit minimum; ONE per person, a returning client's new order joins it by email). Was `EC-C-XXXXX` until Sept 2026. Do not confuse with core ambassador slots `ECCA-001`: keep regexes anchored.
- Project: `EC-XXXXX`
- Worker: `ECW-0001` (was `EC-W-XXXXX`)
- Ambassador: `EC-A-XXXXX`
- Payment: `EC-PAY-XXXXX`

## The Project Pipeline

Every project follows this lifecycle:

```
NEW → DOWNPAYMENT_VERIFIED → REQUIREMENTS_CONFIRMED → ASSIGNED
→ IN_PROGRESS → [AWAITING_CLIENT_INPUT] → SUBMITTED
→ IN_QA_REVIEW → [REVISION_NEEDED] → APPROVED
→ BALANCE_VERIFIED → DELIVERED → [SUPERVISOR_CORRECTIONS] → COMPLETED
```

Special statuses: ON_HOLD, CANCELLED, REFUNDED, DISPUTED

**Pipeline rules (enforce strictly):**
1. No advancement past NEW without verified downpayment
2. No assignment without confirmed requirements
3. Worker must accept before IN_PROGRESS
4. No delivery without QA pass (qaStatus = "Passed")
5. No delivery without verified balance payment
6. Deadline alerts: 5 days (gentle), 3 days (urgent), 1 day (critical), passed (OVERDUE)
7. Revision cap: 3 revisions → flag for founder review
8. AWAITING_CLIENT_INPUT pauses the deadline clock

## Payment Model

EduCraft uses a 45%/55% split payment:
- Client pays 45% downpayment upfront (work begins)
- Client pays 55% balance after QA approval (delivery unlocked)

**Revenue split per project — cashflow version 2, in force since 3 October 2026:** workers 35%, ambassadors 15% in total (the referrer's tier rate, the rest to their Core), HOG 3% (ambassador-driven jobs), COO 3%, and EduCraft retains the rest — **44% of a referred job, 62% of a direct one** — splitting it into four buckets. 18% of the price (the ambassador's 15 and the HOG's 3) is owed out the moment the downpayment is confirmed, against a 45% downpayment with a 10% safety buffer.

**Every figure in this file is today's value, not the contract.** Rates live in ONE place: the `CashflowVersion` row published in the database, which the founder edits on Settings > EduCraft Cashflow. `src/lib/finance/cashflow-default.ts` holds the same numbers for the seed and the check scripts only — `check:cashflow-static` fails on any runtime import of it. Money is always computed from the published version, through `cashflowForProject(project)` for an existing job, because every project stamps the version it was priced under and a published change is never retroactive (EC-00002 and EC-00010 are still frozen at the old 40% worker rate). So a percentage written here, and every percentage in the build-status log further down, records what was true when it was written — **the database wins.** After publishing a new version, re-base `cashflow-default.ts` to match it (`npm run cashflow:seed` reports the difference and never rewrites a version) and re-run `check:finance`, `check:cashflow` and `check:tiers`.

Commission is paid to ambassadors immediately when the client pays the downpayment (not on project completion).

## EduCraft Commission Structure (cashflow v2 — 3 October 2026)

The live structure, published by the founder on Settings > EduCraft Cashflow with the reason "This commission changes was made to accommodate the expenses pot". Version 1 — the manual `EduCraft_Cashflow_v2.0.docx` (September 2026), with workers at 40%, HOG and COO at 2.5% and buckets at 37.5/17.5/17.5/27.5 — is closed and stays in the database for the projects priced under it.

### Revenue Split (per project, no Growth Associate)
- Workers:              35% of project value (owed at completion)
- Ambassador:           15% of project value (EduCraft always pays 15% total, owed at the downpayment)
- HOG (Ayomidele):      3% of project value (ambassador-driven projects, owed at the downpayment)
- COO (Emmanuel):       3% of project value (all delivered projects, owed at completion)
- EduCraft retains:     44% of a referred project · 62% of a direct one (the absorber row)

### Ambassador Tier Rates (lifetime conversions = paying clients referred)
- Bronze (0–5):         10%
- Silver (6–15):        12%
- Gold (16–30):         15%
- Platinum (31+):       15% + ₦1,000 quarterly bonus per client referred

### Core/Sub Override (EduCraft always pays 15% total)
- Sub at Bronze → Core override: 5%   (Sub: 10%, Core: 5%)
- Sub at Silver → Core override: 3%   (Sub: 12%, Core: 3%)
- Sub at Gold/Platinum → Core: 0%     (Sub: 15%, Core: 0%)
- Max 10 Sub-Ambassadors per Core
- Core must be Silver+ to activate sub-team

### Growth Associates (Year 2 — currently inactive)
- Earn: 2% from EduCraft's retained share
- When active: EduCraft retains 42% instead of 44%

### EduCraft Bucket Allocation (from the 44% retained share)
- Operations Reserve:   38.7% of retained = 17.0% of total revenue
- Growth Fund:          17% of retained   = 7.5% of total revenue
- Reinvestment Fund:    17% of retained   = 7.5% of total revenue (the absorber)
- Founder Distribution: 27.3% of retained = 12.0% of total revenue

### Founder Monthly Draw (revenue-tiered, 50/50 split)
- Below ₦500K/month:          ₦0 each
- ₦500K–₦999,999:             ₦25,000 each
- ₦1M–₦2,499,999:             ₦75,000 each
- ₦2.5M–₦4,999,999:           ₦150,000 each
- ₦5M–₦9,999,999:             ₦300,000 each
- ₦10M+:                      ₦500,000+ each (reviewed quarterly)

### Executive Performance Bonuses
#### HOG
- Ambassador activation rate > 30%/month:    ₦50,000
- New school to 10+ active clients:          ₦30,000
- Per ambassador completing quarterly challenge: ₦10,000
- New client target exceeded by > 20%:       ₦75,000

#### COO
- QA first-pass rate > 85%/month:            ₦30,000
- On-time delivery rate > 97%:               ₦30,000
- Zero supervisor rejections in a month:     ₦50,000
- Client satisfaction > 90% positive:        ₦25,000

## Payment providers

Client checkouts go through `src/lib/payment-gateway.ts` (15 Dec 2026, founder: HQ leaves Paystack for **Money Moves**, docs.usemoneymoves.xyz). New checkouts use Money Moves once `MONEYMOVES_SECRET_KEY` is set; on the live site only with a LIVE key AND `MONEYMOVES_WEBHOOK_SECRET`, otherwise they stay on Paystack. `PAYMENT_PROVIDER=paystack` forces them back. Bank transfer only; the client pays the fee on top (never counted as revenue).

- **A reference ending `-MM` is Money Moves; anything else is Paystack.** Make references with `checkoutReference()`. Keep the Paystack key and webhook: they confirm old payments.
- `Payment.source = "PAYSTACK"` means "an online checkout", whoever took it; the provider's name is `gatewayName(reference)`. `services/paystack-payments.ts` credits both.
- **A Money Moves checkout that is not paid is `pending`, never failed** (open, expired, cancelled, short): a late bank transfer still lands and must be credited, so nothing is written for it.
- Webhook `/api/webhooks/money-moves`; short payments and disputes (3 days to reply) alert finance, the founder and the COO. `npm run check:payments` after touching any of it.

## Intake Forms

Different services use different multi-step form templates. The `intakeFormTemplate` field on the Service model determines which form loads.

| Template | Used By | Steps |
|---|---|---|
| academic_fyp | FYP Full, Thesis | Personal → Project → Requirements → Preliminary Pages → Review |
| academic_seminar | Seminar Report | Personal → Details → Files → Review |
| academic_termpaper | Term Paper, Assignment, Mini Project | Personal → Details → Files → Review |
| academic_it | IT Report | Personal → IT Details → Files → Review |
| career_cv | CV, Resume | Contact → Education → Experience → Skills → Style → Review |
| design_presentation | PowerPoint | Personal → Details → Preferences → Files → Review |
| editing | Editing, Formatting | Personal → Details → Upload Document → Review |

Each form step validates independently. Data is preserved on back-navigation. Mobile-first with large touch targets and native selects.

## Formatting Standards (Applied to Generated Documents)

When creating or checking .docx files:
- Font: Times New Roman 12pt (body AND headings)
- Line spacing: 2.0 throughout (strict — no extra spacing above/below headings, and no blank line under a heading, the preliminary pages included: rule S3)
- Margins: 1.0 inch all sides
- Alignment: Justified body, Centred H1 (UPPER CASE), Left H2 (Title Case), Left H3 (Sentence case)
- No paragraph indentation
- No hyphens as sentence separators (use commas)
- All *et al.* italicised
- Page numbering: Roman numerals (prelims), Arabic from Chapter One, centre-aligned
- Equations: own line, borderless two-column table, numbered as Chapter.Number (no parentheses)
- Tables: must not break across pages, three-line format for engineering
- TOC: no dotted leaders, includes H1–H3
- Figures/Tables: captions present, all in List of Figures/Tables, cited with sources

## Ambassador System

**Tiers (lifetime paying clients referred):** Bronze 0–5 → 10%, Silver 6–15 → 12%, Gold 16–30 → 15%, Platinum 31+ → 15% + ₦1,000 quarterly bonus per client referred (₦3,000 until cashflow v2 on 3 Oct 2026).

**Core/Sub chain (v2.0 — EduCraft always pays 15% in total):** Sub at Bronze → Sub 10% + Core 5%; Sub at Silver → Sub 12% + Core 3%; Sub at Gold/Platinum → Sub 15% + Core 0%. One level deep, the Core must be Silver+. Live since Phase 2: `resolveParentCommission(childId, childRatePercent)` in `ambassador-commission.ts` gives the Core 15 minus the sub's rate on the job; a rate set on the link (`Ambassador.parentCommRate` with `parentCommRateIsOverride`) can only lower that. The `parent_commission_rate` Setting is no longer the default. Since Phase 3: max 10 Subs per Core (`MAX_SUB_AMBASSADORS` in `src/lib/commission.ts`), a Core must be Silver+ to take any (`isEligibleForSubTeam`), and the tier itself is derived from lifetime conversions (never set by hand; see the Phase 3 entry).

**Executives are Platinum (founder, 27 Sept 2026):** an executive's ambassador record (CEO, CFO, HOG, COO) is always Platinum, whatever its count, and every executive's ambassador and worker record carries their role tag (`RoleChip`: CEO/CFO/HOG/COO) in the ambassador directory, ambassador page, network map, both leaderboards (the ambassadors' own board says "Head of Growth", not "HOG"), the three Commissions tabs (current month, history, quarterly tracker), Slots, the Core / Sub / Manage slots tables (by the slot's ambassador; vacant slots never), Link tracking (and its recent commissions), the workers list, worker page and the assign-worker screens. Row services add `EXEC_RECORD_SELECT` to their ambassador/worker select and read the role with `execRoleForRecord(await loadExecIndex(), row)`. The WhatsApp message texts carry no tag. **Who is an executive's:** a record is identified by its login's email (or, without a login, its own email); it is an executive's when that email is the executive's login email or one of their **Other emails** (`ExecProfile.otherEmails`, max 5, lower-case, edited on Settings > Team & roles, super admin only; one email is one person, so an email another executive signs in with or lists is refused). Rules: `src/lib/executive-identity.ts` (pure, in `check:tiers`); reads: `src/lib/services/executives.ts`. The CEO's other email is `princeamadin25@gmail.com` (EC-A-00030, ECW-0001); ECW-0002 is not his. **Tier:** `recountAmbassador` stores `ambassadorTier(count, executive)`, and every reader uses the stored tier (`toNextTier` / `tierProgressFor` / `platinumByOffice` in `tier-utils.ts`; no "N away from" or "tier up" badge for an executive). `refreshExecutiveTiers()` (in `conversions.ts`) re-derives after every Team & roles invite, edit or removal (removed from the team = back to their count); creating an ambassador and changing an ambassador's email recount that record. Nothing is retroactive: jobs keep their frozen rate (the COO's EC-00002 and EC-00010 stay at 10%, founder's call), and the Platinum quarterly bonus per client (₦1,000 since cashflow v2) counts an executive's clients only from the day they became Platinum (`platinumBonusClients` in `commissions.ts`, from their latest `AmbassadorTierLog` promotion; used by the tracker, "Process Qn bonuses", the dashboard count and the Command Center alert). **One Gmail, every role (founder, 4 Oct 2026):** an executive may hold a worker and/or ambassador record **on their own HQ login (the same Gmail)** — the live default for the HOG (EC-A-00016) and COO (EC-A-00008, ECW-0003). `portalsForUser` returns those portals for a staff login that owns them, the middleware lets staff into `/worker` and `/ambassador`, and `requirePortalProfile` admits them by `userId` (not role), so the account menu's in-session **"Switch to worker/ambassador dashboard"** just works; the exec's `role` stays COO/HOG/etc. and no second login or password is ever created. Applying for another role links onto the one login, whichever way it is started: self-service (`/apply`, `/apply/worker`) sends the proof-of-inbox code and attaches the profile (`findLoginForApplication` returns the staff login for the exec's own email; `markEmailProved` still leaves staff alone, so a staff email never collects client orders); the admin "Create login" control shows **"Link to existing login"** (no password) when the worker/ambassador email already has a login, and `createWorkerLogin`/`createAmbassadorLogin` link onto it rather than creating a second (`src/lib/services/portal-access.ts`). **Separate-email switching (still supported):** an other-email login (the CEO's `princeamadin25@gmail.com`, EC-A-00030/ECW-0001) is a plain worker/ambassador/client login and never opens HQ; its topbar shows the executive's chip and "Switch to EduCraft HQ", and that executive's login shows "Switch to my worker & ambassador account" (the one-click `switchAccountSilent` JWT swap over `ExecProfile.otherEmails`/`sameExecPerson`, falling back to `signOutAndClear`); no login ever acts as another.

**Recruitment:** Waitlist group → Registration every 2 weeks → Auto-generated kit with personalised referral link → 30-Day Activation Challenge → Ambassador Hub community

## Spec Documents (in project root)

These contain the detailed specifications for every system. Reference them when building:

| Document | Content |
|---|---|
| `EDUCRAFT_WORKBASE_BLUEPRINT_v2.md` | Data model, pipeline, screens, forms, financial dashboard |
| `EDUCRAFT_CLAUDE_CODE_SPEC.md` | Tech stack, project structure, Prisma schema, API endpoints, UI spec |
| `EDUCRAFT_QUALITY_STANDARD_v1.md` | Master quality system — 4 layers, pipeline, roles, metrics |
| `EDUCRAFT_VOICE_v1.1.md` | Writing quality rules, banned phrases, chapter voice standards |
| `EDUCRAFT_STRUCTURAL_QUALITY_v1.1.md` | Document structure templates, department overrides, page counts |
| `EDUCRAFT_REFERENCE_VERIFICATION_SYSTEM_v1.md` | Citation verification — 3 tiers, AI prompts, thresholds |
| `EDUCRAFT_FORMATTING_QUALITY_SCRIPT_v1.md` | 71 formatting rules, Python script spec, profiles |
| `EDUCRAFT_REPORT_PRODUCTION_SYSTEM_v1.md` | Parallel agent architecture, quality gates, token monitoring |
| `EDUCRAFT_CLIENT_ACQUISITION_SYSTEM_v1.md` | Ambassador engine, partnerships, content strategy, LTV |
| `EDUCRAFT_20_DAY_BUILD_ROADMAP.md` | Day-by-day build plan with Claude Code prompts |

## Common Patterns

### API Route Pattern
```typescript
// src/app/api/projects/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // ... query db, return data
}
```

### Component Pattern
```typescript
// Use shadcn/ui components, Tailwind classes, Lucide icons
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LuFileText } from "react-icons/lu";

export function StatsCard({ title, value, icon }: Props) {
  return (
    <Card className="bg-card border-border">
      <CardHeader>...</CardHeader>
      <CardContent>...</CardContent>
    </Card>
  );
}
```

### Form Pattern
```typescript
// Use React Hook Form + Zod
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

const schema = z.object({ ... });
const form = useForm({ resolver: zodResolver(schema) });
```

## Things to NEVER Do

1. **Never use emojis as icons** — always use react-icons/lu (Lucide)
2. **Never use localStorage/sessionStorage in artifacts** — use React state or server-side storage
3. **Never hardcode mock data** — always pull from the database, show zeros if empty
4. **Never expose internal automation to clients** — all AI/automation is internal only
5. **Never run bare `prisma` commands** — always use the npm scripts with dotenv-cli
6. **Never put secrets in code** — all secrets in .env.local (local) or Vercel env vars (production)
7. **Never skip mobile testing** — 85% of users are on phones
8. **Never use dotted tab leaders** in TOC, List of Figures, List of Tables, or List of Appendices
9. **Never use parentheses in equation numbering** — format is `3.1` not `(3.1)` (exception: publications)
10. **Never allow tables to break across pages** unless genuinely too long for one page
11. **Never commit `Educraft_Ambassador/`** — the old standalone app, kept for reference at `~/Downloads/Educraft_Ambassador_reference/` outside this repo. It has a hardcoded fallback admin password; it was committed once by mistake and its history had to be scrubbed with `git filter-repo` (Sept 2026). `.gitignore` covers it — don't remove that entry.

## Current Build Status

The full build log (what shipped, why, how it was verified, founder's decisions) lives in **`docs/BUILD_LOG.md`**. Read the relevant entry there before changing a feature (`grep -n "<feature>" docs/BUILD_LOG.md`), and append new entries there, not here. Keep this file short: it is re-sent after every context compaction.
