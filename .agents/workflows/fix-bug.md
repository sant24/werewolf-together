---
description: Diagnose and fix a bug or error, then log it
---
# /fix-bug
Input: the user's pasted error and/or what they did when it happened.

1. Read AGENTS.md, HANDOFF.md and docs/BUGS.md (check if this bug was seen before). Read docs/ROLES.md only if the bug involves game rules.
2. Run `npx tsc --noEmit`, `npx vitest run` and `npm run build` yourself. Never ask the user to run them.
3. Classify the bug: (a) type/build error, (b) failing test, (c) runtime error with no code cause, (d) game rule bug (behavior differs from docs/ROLES.md).
4. For (c), such as "Cannot read properties of undefined" with generated IDs, or behavior that doesn't match the code: delete the .next folder (PowerShell: `Remove-Item -Recurse -Force .next`), restart the dev server, then tell the user to close old browser tabs and hard refresh with Ctrl+Shift+R.
5. Otherwise find the root cause, explain it in 2-3 sentences, and make the smallest fix. Do not change game rules. Do not refactor unrelated code. If the fix needs a rules decision, stop and ask.
6. For logic bugs, add a regression test.
7. Re-run tsc, vitest and build. All must pass before finishing.
8. Append an entry to docs/BUGS.md: date, symptom, cause, fix, and how to recognize it next time.
9. Report in at most 10 lines: cause, files changed, test results, and anything the user must do manually.
