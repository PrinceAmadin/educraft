/**
 * The host-neutral rules for the move off Vercel (Dec 2026): environment
 * names, time budgets, hop limits and the configurable chapter part size.
 * No DB, no network, no Claude. `npm run check:host`.
 */
import { deployEnv, isProductionDeploy, maxHops, onVercel, requestBudgetMs, sliceBudgetMs } from "../src/lib/host";
import { finishWithinBudget } from "../src/lib/within-budget";
import { isPendingAnswer } from "../src/lib/pending-work";
import { partWordLimit } from "../src/lib/generation/chapter-plan";

let failures = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures++;
}

function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    saved[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const clean = { VERCEL: undefined, VERCEL_ENV: undefined, APP_ENV: undefined, REQUEST_BUDGET_MS: undefined, SLICE_BUDGET_MS: undefined };

// Which host, which environment
withEnv({ ...clean, VERCEL: "1", VERCEL_ENV: "production" }, () => {
  check("vercel: recognised", onVercel());
  check("vercel production: production", isProductionDeploy() && deployEnv() === "production");
  check("vercel: request budget 270 s", requestBudgetMs() === 270_000);
  check("vercel: slice budget 270 s", sliceBudgetMs() === 270_000);
  check("vercel: 5 hops (HTTP 508 beyond)", maxHops(5) === 5 && maxHops(6) === 6);
});
withEnv({ ...clean, VERCEL: "1", VERCEL_ENV: "preview" }, () => {
  check("vercel preview: not production", !isProductionDeploy());
});
withEnv({ ...clean, APP_ENV: "production" }, () => {
  check("hostinger production: not vercel", !onVercel());
  check("hostinger production: production", isProductionDeploy());
  check("hostinger: request budget 50 s, under the measured 60 s proxy cut", requestBudgetMs() === 50_000 && requestBudgetMs() < 60_000);
  check("hostinger: background slices keep 270 s unless told otherwise", sliceBudgetMs() === 270_000);
  check("hostinger: no hop limit (no 508 rule)", maxHops(5) > 1000);
});
withEnv({ ...clean, APP_ENV: "staging" }, () => {
  check("hostinger staging: not production (QA_NOTIFY_ONLY honoured)", !isProductionDeploy() && deployEnv() === "staging");
});
withEnv({ ...clean }, () => {
  check("laptop: development", deployEnv() === "development" && !isProductionDeploy());
});
withEnv({ ...clean, APP_ENV: "production", REQUEST_BUDGET_MS: "80000", SLICE_BUDGET_MS: "90000" }, () => {
  check("overrides: request budget", requestBudgetMs() === 80_000);
  check("overrides: slice budget", sliceBudgetMs() === 90_000);
});
withEnv({ ...clean, REQUEST_BUDGET_MS: "5", SLICE_BUDGET_MS: "nonsense" }, () => {
  check("overrides: a tiny budget is raised to 30 s", requestBudgetMs() === 30_000);
  check("overrides: an unreadable budget is ignored", sliceBudgetMs() === 270_000);
});

// Chapter part size
check("part size: default 2,000", partWordLimit(undefined) === 2000);
check("part size: 900 accepted", partWordLimit("900") === 900);
check("part size: below 600 refused", partWordLimit("300") === 2000);
check("part size: above 2,000 refused", partWordLimit("5000") === 2000);
check("part size: not a number refused", partWordLimit("abc") === 2000);

// Within budget
async function asyncChecks() {
  const quick = await finishWithinBudget(Promise.resolve(42), "test", 5_000);
  check("within budget: a quick result is returned", quick.finished === true && quick.value === 42);
  let thrown: unknown = null;
  try {
    await finishWithinBudget(Promise.reject(new Error("boom")), "test", 5_000);
  } catch (e) {
    thrown = e;
  }
  check("within budget: an early error reaches the route", thrown instanceof Error && thrown.message === "boom");
  let finishedLater = false;
  const slow = new Promise<number>((r) => setTimeout(() => { finishedLater = true; r(1); }, 6_500));
  const late = await finishWithinBudget(slow, "test", 5_000);
  check("within budget: slow work answers 'still working'", late.finished === false);
  await new Promise((r) => setTimeout(r, 2_000));
  check("within budget: slow work still finishes afterwards", finishedLater);

  const pending = new Response(JSON.stringify({ pending: true }), { status: 202 });
  check("browser: a 202 { pending } is still working", isPendingAnswer(pending, { pending: true }));
  check("browser: a 200 is a result", !isPendingAnswer(new Response("{}", { status: 200 }), { pending: true }));
  check("browser: a 202 without pending is a result", !isPendingAnswer(new Response("{}", { status: 202 }), { accepted: true }));
}

asyncChecks().then(() => {
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll host checks passed");
  process.exit(failures ? 1 : 0);
});
