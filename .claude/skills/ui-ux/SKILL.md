---
name: ui-ux
description: Screen rules of this repo. Load before planning, writing or reviewing a page, component, layout, list, table row, dialog, page change, menu entry, design token, icon, colour, control state, date on a screen or any text that a user reads, and for accessibility, keyboard use, small screens and touch targets.
---

# Screen Rules — LMS Plus v2

A shared part is a component in `apps/web/components/`, `apps/web/app/_components` or `apps/web/app/app/_components` that more than one screen uses. A token is a named colour, size or space in `apps/web/lib/design`.
The rules apply to new and changed screens; § UI Rules applies to all app code. Older screens: #2312. Messages and feedback: `.claude/skills/user-feedback/SKILL.md` (R-UF).
- Review: only a breach that the diff adds, changes or causes can be a finding. An old breach on a changed screen is no finding (#2312).
- R-UI-14 and R-UI-15 are for the builder.

### R-UI-08 Learn one page, know them all
Rule: The same thing looks the same, stands in the same place and works the same way on every screen. A new screen starts from a page type that exists: a list, one thing, a form or an overview. It differs only where the task of the person needs it, and the plan names the reason.
Why: A person learns the app by using it, without a manual.
Check: not mechanisable: if a task needs a difference is a judgement. Shared parts carry most of it (R-UI-01).
Derive: `git ls-files apps/web/app/page.tsx 'apps/web/app/**/page.tsx'`
Sources: https://www.nngroup.com/articles/consistency-and-standards/ ("something against conventions will add to your users’ cognitive load"); https://www.nngroup.com/articles/ten-usability-heuristics/ ("forcing them to learn something new"); Decision 416
- The rules below serve this rule. A screen rule wins over an older screen: a new screen never copies a breach (older screens: #2312). "The same" means the same as the screens that follow the rules.
- A reason is a need of the task, such as "an exam shows no menu". "It looks better here" is no reason. A comment in the code, at the place that differs, names it too.
- The plan of a new screen names its page type, and the screen of that type that it follows.
- Review: open a screen of the same type and compare the places, the words and the parts.

### R-UI-01 Build screens from tokens and shared parts
Rule: A new or changed screen uses only the tokens and the shared parts. A new look is a new token or a new shared part, never a style on one screen. One job has one shared part, without an option for a second version. A fault is corrected in the shared part, for every screen. A new token, or a change to a decided look, needs a yes from the product owner first.
Why: Many modules look like one product, and a change is made in one place.
Check: existing check: CHK-UI-01 (design tokens) and CHK-SEC-03 (Biome: `noRestrictedElements`, `noJsRestrictedProperties`, `noRestrictedGlobals` in `biome.json`). Not covered: a copy of a shared part under another name. Tests: `apps/web/components/ui/opacity-sites.test.ts`, `apps/web/components/ui/button-variants.test.ts`, `apps/web/lib/design/*.test.ts`.
Derive: `node .claude/hooks/check-design-tokens.mjs --report`
Sources: https://ui.shadcn.com/docs/theming ("Override those tokens in your CSS to change the look of your app without rewriting component classes"); https://www.nngroup.com/articles/consistency-and-standards/ ("they should use the same patterns everywhere inside the system"); Decisions 111, 171, 174, 212, 239
- An exception to the token check goes in its allowlist with a reason and an owner. An exception to a Biome rule is one `biome-ignore` line with a reason or an issue.
- A screen may join shared parts in its own components, such as a question card. How it places them (rows, columns, gaps from the tokens) is not a new look.
- A decided variant or size for a different use, such as the main action and a secondary action, is not a second version. A second look or behaviour for the same use is.
- § UI Rules of this skill is part of this rule. It applies to all app code and to e-mail templates.
- Review: search the shared folders for a part that does the same job as a new component.

### R-UI-02 Every control shows its state
Rule: Every control on a new or changed screen looks different when it has the focus and when it is not available. A button also looks different when it is pointed at and pressed. The shared parts give these states; a screen does not build its own.
Why: Every touch gives an answer.
Check: new check: a unit test for each shared control that each state of the rule has a look (#2312). Tests: `apps/web/components/ui/button-variants.test.ts`; `focus-widths-sites.test.ts`, `foundations-sites.test.ts` in `apps/web/lib/design/`.
Derive: `git grep -n "variant=.bare." -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.w3.org/TR/WCAG22/ 2.4.7 ("the keyboard focus indicator is visible") and 1.4.11 ("Visual information required to identify user interface components and states"); https://www.nngroup.com/articles/button-states-communicate-interaction/ ("enabled, disabled, hovered, focused, pressed"); Decisions 186, 194
- A touch screen has no pointing state.
- A checkbox, a radio button and a switch show a press by their new state.
- `Button variant="bare"` gives only the focus ring (Decision 199). A new use adds the pointed and pressed look from the tokens.
- The busy state is R-UF-09. The reason for a control that is not available is R-UF-08.

### R-UI-03 Everybody can use the screen
Rule: A new or changed screen meets WCAG 2.2 level AA.
Why: Pilots and staff have different eyes, hands and devices.
Check: new check: `@axe-core/playwright` with the WCAG A and AA tags in the browser test of each new or changed screen (#2312). Tests: `tokens-css.test.ts`, `foundations.test.ts`, `ink-contrast.test.ts` in `apps/web/lib/design/` (contrast of the tokens); Lighthouse accessibility at a release (`.github/workflows/lighthouse.yml`).
Derive: `git grep -ln "axe-core" -- apps/web package.json`
Sources: https://www.w3.org/TR/WCAG22/ ("Content that conforms to WCAG 2.2 also conforms to WCAG 2.0 and WCAG 2.1"); https://www.etsi.org/deliver/etsi_en/301500_301599/301549/04.01.01_60/en_301549v040101p.pdf (EN 301 549 V4.1.1, 2026-09: "The content of the present document has been updated to align with the WCAG 2.2 Recommendation"); https://www.gov.uk/service-manual/helping-people-to-use-your-service/making-your-service-accessible-an-introduction ("meet level AA of the Web Content Accessibility Guidelines (WCAG) 2.2 as a minimum"); https://playwright.dev/docs/accessibility-testing ("automated testing cannot detect all types of WCAG violations"); Decision 206
- When the automatic check exists, the browser test of each new or changed screen runs it. It does not find everything: also try the screen with the keyboard only.
- Every field has a real label: `<Label htmlFor>` for one control, a group with `aria-labelledby` for several. A search field with only a placeholder also has an `aria-label` (Decision 206).
- Reduced motion comes from the one global rule in `apps/web/app/globals.css`.
- Review: read the labels, the roles and the order of the controls in the code. A green automatic check is no proof.

### R-UI-04 Fit every device and finger
Rule: A new or changed screen works at a width of 320 pixels, upright and on its side, without scrolling sideways. A touch target is at least 24 by 24 pixels. Shared buttons and fields are 44 pixels high for a finger and 36 pixels high for a mouse. The screen also works in half a computer window. Something is hidden only when there is no space left, the least important first.
Why: People use tablets and phones everywhere.
Check: new check: the browser test of a new or changed screen runs at 320 pixels and at 950 pixels and fails when the page scrolls sideways; the rule `target-size` of axe (#2312). Tests: `apps/web/components/ui/button.test.tsx`, `apps/web/components/ui/input.test.tsx`; `spacing-roles.test.ts`, `breakpoint-sites.test.ts` in `apps/web/lib/design/`.
Derive: `git grep -nE "setViewportSize|viewport:" -- apps/web/e2e`
Sources: https://www.w3.org/TR/WCAG22/ 1.4.10 ("Vertical scrolling content at a width equivalent to 320 CSS pixels"), 1.3.4 ("Content does not restrict its view and operation to a single display orientation") and 2.5.8 ("at least 24 by 24 CSS pixels"); https://www.w3.org/TR/mediaqueries-4/ ("a pointing device of limited accuracy"); Decisions 173, 419
- Pixels are CSS pixels.
- Exception: a part that needs two directions may scroll inside its own area: a data table, a chart, a map or an exam figure (1.4.10).
- Exceptions for the target size are those of 2.5.8: enough space around it, a link inside a sentence, a second control that does the same.
- The page widths and breakpoints are in `apps/web/lib/design/scale.ts`. There is no `md`, `xl` or `2xl`.
- Half a computer window is 950 pixels wide, with a mouse.
- The small sizes of a shared part keep their look (Decisions 173, 196).
- The shared parts still take their height from the width of the window (#2312). Until they change, a height that a shared part gives is no finding.

### R-UI-05 Everything has its place
Rule: A person reaches a new screen from the app menu, in one or more steps. The menu and repeated controls keep the same order on every screen. The main thing on a page stands out. The actions of the page stand in one bar, and the actions for ticked rows stand at the table.
Why: Many modules must feel like one product.
Check: not mechanisable: the choice of place is design. The menu is one file, `apps/web/app/app/_components/nav-items.ts`, with a test beside it.
Derive: `git ls-files apps/web/app/page.tsx 'apps/web/app/**/page.tsx'`
Sources: https://www.w3.org/TR/WCAG22/ 3.2.3 ("occur in the same relative order each time they are repeated"); https://www.nngroup.com/articles/consistency-and-standards/ ("Internal consistency relates to consistency within a product or a family of products"); https://www.gov.uk/service-manual/service-standard/point-4-make-the-service-simple-to-use ("provide users with a consistent experience from start to finish"); Decision 420
- The menu shows only what the role of the person may use. The order of the rest stays the same.
- Outside the menu on purpose: sign-in and password pages, consent, legal pages, print pages and the page that is shown while an exam runs.
- The plan of a new screen names its menu entry or its parent screen.
- The bulk-actions bar floats today. It moves when its list is reworked (#2017); until then it is no finding.
- Review: for each new `page.tsx`, find the menu entry or the link that leads to it.

### R-UI-06 One thing, one word
Rule: New or changed text uses the one word that the app already has for a thing. It never adds a second word for it. The spelling is British English. A word says what really happens, and it is clear where it stands.
Why: Readers who are not native speakers rely on fixed words.
Check: new check: a list of forbidden words with the right word for each, and a British spelling check on changed text (#2226). The meaning is review.
Derive: `git grep -niwE "school|color|behavior|organization|canceled" -- 'apps/web/content/docs/*.md' 'apps/web/app/**/*.tsx' ':!*.test.*'`
Sources: https://www.nngroup.com/articles/ten-usability-heuristics/ ("Users should not have to wonder whether different words, situations, or actions mean the same thing"); https://www.w3.org/TR/WCAG22/ 3.2.4 ("Components that have the same functionality within a set of web pages are identified consistently"); `CLAUDE.md` RULE 0 (one word per meaning); Decision 384 (British English)
- "organisation", never "school" (`.claude/skills/code-style/docs-and-comments.md` § 11).
- Names from a library, an API or CSS, official names and quotes keep their spelling. Code and database names follow #2226.
- The words for taking something away are open: #2414.
- Review: search the app for the word in use before you flag another one.

### R-UI-07 One situation, one text
Rule: The same situation has the same text and the same action on every new or changed screen. Reuse the text that exists; do not write a second one. Every date and time on the screen comes from the shared formatter, in UTC.
Why: One text can be corrected and translated once.
Check: existing check: CHK-SEC-03 blocks other date formats (Biome plugin `biome-plugins/no-locale-date-format.grit`). new check: a lint rule that refuses a second copy of a shared text (#2312). Tests: `apps/web/lib/utils/format-utc.test.ts`.
Derive: `git grep -hoE "error: '[^']+'" -- apps/web/app apps/web/lib ':!*.test.*' ':!*/lab/*' | sort | uniq -c | sort -rn`
Sources: https://www.w3.org/International/questions/qa-i18n ("Separating localizable elements from source code or content"); https://nextjs.org/docs/app/guides/internationalization ("objects that give us a mapping from some key to a localized string"); https://www.nngroup.com/articles/ten-usability-heuristics/ ("Users should not have to wonder whether different words, situations, or actions mean the same thing"); Decisions 231, 232, 233
- Shared formatter: `formatUtc` in `apps/web/lib/utils/format-utc.ts`. A table says "(UTC)" once in the column header (Decision 233).
- If the text that exists breaks R-UF-05 or R-UF-06, correct it in its one place and use it.
- Expired sign-in: one text, the constant `SIGN_IN` in `apps/web/app/app/quiz/actions/progress-error-messages.ts`, with the action "Sign in". The app compares this text exactly, so import the constant and do not type the text. Its wording changes only there (#2312). The message says if the work is kept (R-UF-05).
- Review: search the app for a text on the same situation before you accept a new one.

### R-UI-09 Trying is safe
Rule: On a new or changed screen a person can undo an action or bring back what it changed. Where that is not possible, the app asks first and says what will happen.
Why: People only try things that they cannot break.
Check: not mechanisable: only a reader can judge if an action can be undone. Tests: `apps/web/components/ui/confirm-dialog.test.tsx`.
Derive: `git grep -ln "ConfirmDialog" -- apps/web/app apps/web/components ':!*.test.*'`
Sources: https://www.nngroup.com/articles/ten-usability-heuristics/ ("Support Undo and Redo"); https://www.w3.org/TR/WCAG22/ 3.3.4 ("Submissions are reversible"); Decision 416
- The question names the thing and the result, for example "Submit the exam? You cannot change your answers after that."
- An action that can be brought back needs no question.
- An answer to one question, in practice or in an exam, needs none either: the press is the task itself. The app asks before it submits the whole exam.

### R-UI-10 Nothing jumps
Rule: On a new or changed screen, after a press, the pressed control and everything that stays on the screen keep their place. No empty space is held for this: the part that changes stands where it pushes nothing away.
Why: A person who must find the button again loses the thread.
Check: new check: a browser test that compares the places of the named parts before and after each press (#2441). The browser measure CLS leaves out a shift soon after a press, so it does not replace this test.
Derive: `git grep -n "boundingBox()" -- apps/web/e2e`
Sources: https://web.dev/articles/cls ("A layout shift occurs any time a visible element changes its position from one rendered frame to the next"); Decision 416
- A part that the person opens or closes may move what is below it. The control that opened it stays.
- A message that answers the press, such as an error under a field, may move what is below it when it comes and when it goes (R-UF-02, R-UF-04, R-UF-08). It does not move the control that has the focus, except the submit button of a refused form.
- A list whose content changes by a filter, a search, a page step or a row that is added or removed may grow or shrink. What stands above it stays.
- A step to another question or thing on the same screen shows new content. A difference in the length of that content may move what stands below it, also "Previous" and "Next". A control or a line that only some of them have still pushes nothing.
- The next page is not covered: R-UI-13.
- One shared cause is not corrected yet (#2441): the busy label (`BusyLabel`, also inside `LoadingButton`) changes the width of its button. Until then, a move that only it causes is no finding.
- The strip that the app keeps free for the scroll bar is not empty space in the sense of this rule.
- Usual causes and answers: #2441.
- Review: for each part that exists only in one state, find what stands after it.

### R-UI-11 Show each thing once
Rule: A new or changed screen shows each fact and each action once, and no field that nobody uses. A list row takes one line. The filters above a list take two lines at most.
Why: The content gets the space.
Check: not mechanisable: only a reader sees that two texts say the same.
Derive: none
Sources: https://www.nngroup.com/articles/ten-usability-heuristics/ ("Interfaces should not contain information that is irrelevant or rarely needed"); Decision 416
- If something does not fit, first remove what is there twice.
- A long text in a row is cut with "…", and the whole text is one press away.
- On a phone a row may become a card, and the filters may stand in a sheet.

### R-UI-12 A thing has its own page
Rule: On a new or changed list, a press anywhere on a row opens the thing. The thing is read and changed on its own page, not in a dialog. Back leads to the list as it was.
Why: A page has room, an address and a way back.
Check: new check: one shared part for a row that opens, and a check that refuses `router.push` on a table row (#2422).
Derive: `git grep -nE "<TableRow[^>]*onClick|router\.push\(" -- apps/web/app/app apps/web/components ':!*.test.*'`
Sources: https://www.nngroup.com/articles/modal-nonmodal-dialog/ ("Modal dialogs interrupt users and demand an action"); Decision 417
- The row is a real link. A tick box and a button in the row keep their own press area.
- A row that opens nothing has no hover look and no pointer.
- A short question, such as a confirmation, stays a dialog.
- The dialogs for a student and a question stay until they are reworked (#2017).

### R-UI-13 A page changes once
Rule: On a new or changed screen, the old page stays until the new one is ready. The menu and the header stand still. A thin line under the header shows a wait. A grey shell is only for a page that needs more than 1 second.
Why: Each extra change on the screen looks like a fault.
Check: new check: a browser test that counts the changes of the page after a press (#1411). `apps/web/app/segment-boundaries.test.ts` lists each page without `loading.tsx`.
Derive: `git ls-files 'apps/web/app/**/loading.tsx'`
Sources: https://www.nngroup.com/articles/skeleton-screens/ ("skeleton screens should be used with a wait time that’s under 10 seconds"); https://nextjs.org/docs/app/api-reference/functions/use-link-status ("track the pending state of a `<Link>`"); Decision 418
- The line shows after 150 ms. It is the busy sign of a page change, in place of the sign of R-UF-09.
- The held page and the line are not built yet: #1411. Until then a page follows the `loading.tsx` line in § UI Rules, and its grey shell is no finding.

### R-UI-14 Look at the whole page
Rule: Before a screen is shown to the product owner, the builder looks at the whole page with realistic content: full and half window, light and dark, empty and full, first and last item.
Why: A fault stands next to the part that changed.
Check: not mechanisable: only a person sees that a page looks wrong.
Derive: none
Sources: Decision 416
- Realistic content has long names, many rows and one slow page.
- Local data only.

### R-UI-15 Design again, do not patch
Rule: After the second remark on the same part of a screen, the builder stops the repair and designs that area again.
Why: Small repairs of a wrong design never end.
Check: not mechanisable: it is a way of working.
Derive: none
Sources: Decision 416

## UI Rules — Redesign (#1416)
Enforced by prevention (Decision 111) and a class-scan guard for class tokens (Decision 212).
- Font is Geist only. `apps/web/app/globals.css` maps `--font-mono` to `--font-sans` and sets `code`/`kbd`/`samp`/`pre` to `font-family: inherit`. Use `tabular-nums` where digits must align.
- Raw `<button>`, `<input>`, `<select>`, `<textarea>`, `<h1>`, `<h2>`, `<h3>` outside test files — use `Button`, `Input`, `Select`, `Textarea`, `Heading`. Biome `noRestrictedElements` (error); a deliberate exception, `components/ui/**` included, is a per-line `biome-ignore` naming its reason or issue.
- `window.confirm|alert|prompt` and bare `confirm|alert|prompt` — use `ConfirmDialog`. Biome `noJsRestrictedProperties` / `noRestrictedGlobals` (error).
- Reduced motion: one global `prefers-reduced-motion: reduce` rule in `apps/web/app/globals.css`. No per-class `motion-reduce:` needed.
- Every page directory (one with `page.tsx`) has its own `error.tsx` and `loading.tsx`. `apps/web/app/segment-boundaries.test.ts` fails on a new gap and on a listed gap that is fixed. This line changes with #1411 (R-UI-13).
- Tailwind palette colour classes (e.g. `bg-red-500`) — use theme tokens. `apps/web/app/tokens.css` resets every stock hue, so a hue class compiles to nothing; white and black stay.
- Class tokens (spacing steps, z-index, border/ring widths, `/NN` colour modifiers, arbitrary values, stock names of reset namespaces, raw radius and text sizes, native `title=`, numeric `strokeWidth`, email hex) — `.claude/hooks/check-design-tokens.mjs` at pre-commit and CI (Decision 212); exceptions go in its allowlist with a reason and owner.
- Design reference: Apple Human Interface Guidelines (https://developer.apple.com/design/human-interface-guidelines/).
