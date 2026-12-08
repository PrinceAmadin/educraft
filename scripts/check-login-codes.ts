/**
 * The forgot-password code on a login a worker/ambassador record already sits
 * on (8 Dec 2026): an executive's own login takes a code like anyone's; a code
 * never changes the password of a login under another email. No database.
 *
 *   npm run check:login-codes
 */
import { linkedLoginVerdict } from "../src/lib/login-code-rules";

let passed = 0;
const failures: string[] = [];
function check(name: string, got: unknown, want: unknown) {
  if (got === want) passed += 1;
  else failures.push(`${name} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

const coo = "emmanuel@example.com";
const login = (role: string, isActive = true, email = coo) => ({ role, isActive, email });

// Executives: their records sit on their own HQ login (the COO's case).
for (const role of ["SUPER_ADMIN", "CO_CEO_CFO", "HOG", "COO", "OPS_MANAGER"]) {
  check(`${role} own login, same email`, linkedLoginVerdict(login(role), coo), "ok");
  check(`${role} switched off`, linkedLoginVerdict(login(role, false), coo), "inactive");
  check(`${role} under another email`, linkedLoginVerdict(login(role, true, "other@example.com"), coo), "needs_admin");
}
// Workers, ambassadors, clients: unchanged.
for (const role of ["WORKER", "AMBASSADOR", "CLIENT"]) {
  check(`${role} same email`, linkedLoginVerdict(login(role), coo), "ok");
  check(`${role} switched off`, linkedLoginVerdict(login(role, false), coo), "needs_admin");
  check(`${role} under another email`, linkedLoginVerdict(login(role, true, "other@example.com"), coo), "needs_admin");
}
// Case and spaces do not make two emails different.
check("email case", linkedLoginVerdict(login("COO", true, "Emmanuel@Example.com "), coo), "ok");
// An unknown kind of login never takes a code.
check("unknown role", linkedLoginVerdict(login("SOMETHING"), coo), "needs_admin");

if (failures.length) {
  console.error(`check:login-codes — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`check:login-codes — all ${passed} checks passed`);
