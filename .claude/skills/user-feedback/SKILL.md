---
name: user-feedback
description: Rules for messages and feedback on screens of this repo. Load before planning, writing or reviewing a screen, form, dialog, toast, error text, success text, save state, retry, disabled control, loading state, empty state or error page.
---

# User Feedback Rules — LMS Plus v2

A person is anyone who uses the app. A message is any text that tells a person what happened or what the state is.
The rules apply to new and changed screens. Older screens: #2312. The look of a screen: `.claude/skills/ui-ux/SKILL.md` (R-UI).
- Review: an older screen without a change in the diff is no finding. A `Derive:` command also lists older places.

### R-UF-01 Every message has one level
Rule: Each message on a new or changed screen has one level, the lowest that is true. Red is only for a Blocker; a Problem is amber. A message shows an icon, text and colour together. A screen reader announces a message that appears without a move of the focus.
Why: Too many red alerts teach people to ignore them, and colour alone fails colour-blind people and bright screens.
Check: new check: the shared message parts take a `level` and set colour, icon and role from it; a lint rule refuses `text-danger` outside Blocker parts (#2312). Tests: `alert.test.tsx`, `field-error.test.tsx`, `sonner.test.tsx` in `apps/web/components/ui/`.
Derive: `git grep -nE "text-danger|tone=.danger." -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.w3.org/TR/WCAG22/ 1.4.1 ("Color is not used as the only visual means of conveying information") and 4.1.3 ("status messages can be programmatically determined through role or properties"); https://www.law.cornell.edu/cfr/text/14/25.1322 ("Amber or yellow for caution alert indications"; aircraft law, used here as a model); https://www.nngroup.com/articles/error-message-guidelines/ ("never use exclusively color or animation to indicate errors"); Decision 379 (amber for a Problem)
- Blocker: the person must act now, or loses work or time. Red, `role="alert"`, or a dialog that takes the focus.
- Problem: an action failed; the person acts when ready. Amber, `role="alert"`.
- Notice: a state to know; no action now. Not red, amber or green; `role="status"`.
- Status: the direct answer to a press. Neutral or green; `role="status"` when nothing else on the screen changes.
- A screen uses the colour that the shared part gives. A wrong colour changes in the shared part, never on one screen.
- Text that is on the page from the start needs no role.
- Not a message: a right or wrong answer, a result, the exam countdown, the state of a record and a delete button. They keep the look of Decisions 180, 182, 184 and 239.

### R-UF-02 A message stays until it is closed or fixed
Rule: On a new or changed screen a message never disappears on its own, not even by a timer, a re-render or an automatic page change. It goes only when the person closes it or when its cause is fixed. An error or a warning is next to the control or the part that failed.
Why: Only the person knows if the message was read.
Check: new check: a lint rule that refuses a toast for a new message and a timer that hides one, with a list of old places that only shrinks (#2312). The place next to the control is review.
Derive: `git grep -nE "toast(\.[a-z]+)?\(" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.w3.org/WAI/ARIA/apg/patterns/alert/ ("avoid designing alerts that disappear automatically"); https://www.nngroup.com/articles/error-message-guidelines/ ("Display the error message close to the error's source"); https://www.nngroup.com/articles/indicators-validations-notifications/ (a toast "would be a bad way to implement an error message"); Decision 381 (no message disappears on its own)
- The next press on the same control may replace its message.
- Exception until the dialog is reworked: the admin student and question dialogs may show a format error of the server as a toast (Decision 217).
- A message about data that is not saved is also in the line of R-UF-03.
- Review: search the changed files for a toast call and for a timer that clears a message.

### R-UF-03 The save state is always visible
Rule: A new or changed screen on which a person can change data has a fixed line with the save state. The line says that all is saved, that the app is saving, or how many items are not saved. It follows each change and is never hidden. A confirmation after a problem is part of this line.
Why: A training record is legal proof, so the person must know what is saved.
Check: new check: a browser test that the line is there and changes from saving to saved, and to not saved when the network is off (#2312).
Derive: `git grep -niE "all (answers )?saved|not saved" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.nngroup.com/articles/visibility-system-status/ ("systems should always keep users informed about what is going on, through appropriate feedback within reasonable time"); https://www.w3.org/TR/WCAG22/ 4.1.3 ("status messages can be programmatically determined"); Decisions 380 (the confirmation after a problem) and 381 (the state of the data is always visible)
- Examples: "All answers saved", "Saving…", "2 answers not saved".
- What this line shows needs no second success message (R-UF-04) and no second busy sign (R-UF-09).
- The line never covers the control that has the focus (WCAG 2.2, 2.4.11).
- A page that only shows data has no such line (Decision 422).

### R-UF-04 Success shows where it happened
Rule: On a new or changed screen, a success shows at the place where it happened, with its time. It is part of the screen, or the person closes it.
Why: A person looks at the place of the action, not at a corner of the screen.
Check: not mechanisable: only a reader can judge the place. The lint rule that R-UF-02 asks for also finds a success toast.
Derive: `git grep -n "toast\.success(" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.nngroup.com/articles/visibility-system-status/ ("they need to know whether the interaction was successful"); Decision 381 (success is shown where it happened)
- Example: "Updated 14:02 UTC". The time comes from `formatUtc`.
- A success that the person cannot see on the screen, such as an e-mail that was sent, shows next to the button that sent it.
- If the place is gone, such as a deleted row, the success shows at the list that held it.

### R-UF-05 Say what happened and what to do
Rule: A new or changed message says what happened and what the person can do. It names the thing, for example "Answer C". If the person entered data, it says if the data is kept. A Notice or a Status may leave out the action.
Why: A person must never be lost.
Check: new check: message objects with the fields `what` and `next`, so a missing action fails the type check (#2312). The content is review.
Derive: `git grep -nE "Something went wrong|An unexpected error|Invalid input" -- apps/web/app apps/web/components apps/web/lib ':!*.test.*' ':!*/lab/*'`
Sources: https://design-system.service.gov.uk/components/error-message/ ("Describe what has happened and tell them how to fix it"); https://design-system.service.gov.uk/patterns/problem-with-the-service-pages/ ("information about what has happened to their answers"); https://www.w3.org/TR/WCAG22/ 3.3.1 and 3.3.3 ("suggestions for correction are known, then the suggestions are provided to the user"); https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html ("an application must respond with a generic error message")
- Limit: a message never shows the text of a database or SDK error (R-ENTRY-05).
- Limit: a sign-in or password-reset message never tells if an account exists (R-AUTH-06).
- Limit: no advice on how to correct an input when the advice harms security or the purpose of the content (WCAG 2.2, 3.3.3), for example the answer to an exam question.
- Review: read the `error` texts of a changed server action too, because a screen shows them.

### R-UF-06 Plain, short words
Rule: Write a new or changed message in short sentences with common words, active voice and one instruction in each sentence. Use no error codes and no internal names. Do not use blame, apology or vague words. A button label says the action that the button does.
Why: Many readers are not native English speakers.
Check: new check: a test on the messages for sentence length and for the words below; a scan for a button with the label "OK" (#2312).
Derive: `git grep -nE "(toast\.[a-z]+\(|error: |message: |<FieldError[^>]*>)['\"]?[^'\"]*([Pp]lease|[Oo]ops|[Ii]nvalid |[Ff]ailed to|[Ss]omething went wrong|[Aa]n error occurred|[Uu]nexpected)" -- apps/web/app apps/web/components apps/web/lib ':!*.test.*' ':!*/lab/*'`
Sources: https://design-system.service.gov.uk/components/error-message/ ("The message must be in plain English, use positive language and get to the point"); https://design-system.service.gov.uk/components/button/ ("Write button text in sentence case, describing the action it performs"); https://www.nngroup.com/articles/error-message-guidelines/ ("Take a positive tone and don't blame the user"); https://www.asd-ste100.org/ ("an international standard to write technical documentation"; `CLAUDE.md` RULE 0 names it)
- Limits: 20 words for an instruction, 25 words for a description.
- Not used: "please", "oops", "invalid", "valid", "failed to", "something went wrong", "an error occurred", "unexpected".
- Labels: "Sign in", "Try again", "Delete group". Not "OK".

### R-UF-07 Keep what the person typed
Rule: On a new or changed form, an error never clears a field. Every value that the person typed stays, right and wrong ones.
Why: Typing again causes new errors and anger.
Check: new check: a browser test for each new form: after a refused submit the fields hold the same values (#2312).
Derive: none
Sources: https://design-system.service.gov.uk/components/error-message/ ("Do not clear any form fields when showing the Error message component. Keep both passing and failing answers."); https://www.nngroup.com/articles/error-message-guidelines/ ("Preserve the user's input"); https://react.dev/reference/react-dom/components/form ("React resets all uncontrolled field elements after the Action succeeds")
- A form action that returns an error counts as succeeded for React, so an uncontrolled field is emptied. Keep the value in state or give it back as `defaultValue`.
- Exception: a password or a one-time code may be asked again (WCAG 2.2, 3.3.7: "the information is required to ensure the security of the content").

### R-UF-08 A control that is not available says why
Rule: A new or changed control that can do nothing now is left out, or the screen shows the fact in its place. A control that stays but is not available shows the reason in visible text next to it. The text is linked to the control for screen readers. Dimming alone is not enough. For a control that stays, where a press is safe and no decision says otherwise, prefer one that stays on and explains after the press.
Why: The person must know why, and what to do about it.
Check: new check: a `Button` prop `unavailableReason`; a lint rule asks for it on each `disabled` that is not a busy state (#2312).
Derive: `git grep -nE "disabled=\{" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://design-system.service.gov.uk/components/button/ ("Disabled buttons have poor contrast and can confuse some users, so avoid them if possible"); https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/ ("Browsers remove HTML input elements with the disabled attribute from the tab sequence"); https://base-ui.com/react/components/button ("focusable when disabled"); Decisions 382 (the reason in text), 205 (tooltip), 217 (submit button) and 422 (left out, or the fact in its place)
- A control stays when it is busy (R-UF-09), when it waits for the person's input or for the server, when a rule or a limit blocks it and the person needs to know why, when a decision keeps it, or when its absence moves another control (R-UI-10).
- "Previous" and "Next" stay at the ends of a list, so that nothing jumps (R-UI-10).
- Example of a fact: "Current revision" in place of a button that would change nothing.
- Form of the text: "Not available: <cause>." Example: "Not available: the total would pass the 30-minute limit."
- The link is `aria-describedby`. The Base UI prop `focusableWhenDisabled` keeps the control in the tab order.
- A busy control needs no reason; R-UF-09 applies.
- One text may serve a group of controls that have the same cause.
- Text that is already beside the control counts, such as "Showing 1–20 of 45" beside "Previous page".
- The student and question dialogs switch off their submit button until the required fields are filled (Decision 217). When they change, they also show the reason.
- A tooltip on a wrapping span may give the reason too (Decision 205). It does not show on touch, so the visible text stays.
- Review: find each `disabled` in the changed files and name its cause.

### R-UF-09 Slow work shows that it runs
Rule: On a new or changed screen, work that takes more than a moment shows a busy state on the control that started it. The busy label is a verb with "…". Long work also says what is happening and how to stop it or leave.
Why: People press again when nothing happens.
Check: new check: a lint rule that refuses three dots after a verb and asks for `loadingText` on `LoadingButton` (#2312). The delay is review. Tests: `apps/web/app/segment-boundaries.test.ts` (loading state of a page), `apps/web/components/ui/loading-button.test.tsx`.
Derive: `git grep -nE "['\">][A-Z][a-z ]*ing[a-z ]*\.\.\." -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.nngroup.com/articles/response-times-3-important-limits/ ("no special feedback is necessary during delays of more than 0.1 but less than 1.0 second"; "10 seconds is about the limit for keeping the user's attention"); https://nextjs.org/docs/app/api-reference/file-conventions/loading ("you can show an instant loading state from the server")
- A moment is 1 second. Long is more than 10 seconds.
- The sign is the one character "…" (U+2026): "Saving…", "Sending…". Never three dots.
- The label is the prop `loadingText` of `LoadingButton`.
- A page change will show a thin line under the header instead (R-UI-13; not built yet, #1411).

### R-UF-10 Never block or trap the person
Rule: On a new or changed screen a save never blocks the whole screen. A dialog without a way out is only for a state in which no work is possible. Every other dialog closes with Escape and has Cancel or Close. Every error screen offers "Try again" and a link to a safe page.
Why: People go on working while the app tries again, and nobody meets a dead end.
Check: new check: `ErrorScreen` requires a link out as a prop (#2312); a test that offline, slow and refused saves open no dialog (#2220). Tests: `apps/web/components/ui/confirm-dialog.test.tsx`, `apps/web/app/_components/error-screen.test.tsx`.
Derive: `git grep -LE "href=" -- 'apps/web/app/**/error.tsx' apps/web/app/error.tsx`
Sources: https://web.dev/articles/offline-ux-design-guidelines ("Avoid network requests that block content"); https://www.nngroup.com/articles/error-message-guidelines/ (modal dialogs "should be reserved for severe errors"); https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ("Escape: Closes the dialog."); https://www.nngroup.com/articles/ten-usability-heuristics/ ("They need a clearly marked \"emergency exit\"")
- States without a way back to the work: the sign-in has expired, the attempt is open in another tab or on another device (Decision 228), the exam time is over. Such a dialog still has a button that leads on.
- A dialog may stay open while its own request runs (Decision 204).
- A page that says "not found" or "no access" has only the link: "Try again" does not help there.
- Review: look for the way out of each new dialog and error screen.

### R-UF-11 Try again after a network fault, never after a refusal
Rule: In new or changed code, a save that meets a network fault or a timeout is sent again in the background, with growing waits. The data stays on the device until it is saved. A refusal by the server is never sent again: its reason and the next step show at the control. The app never asks a person to drop data in order to go on.
Why: A repeated refusal hides the reason, and a dropped answer is a lost training record.
Check: new check: unit tests on each save queue (fault or timeout: sent again; refusal: shown, not sent again) and a browser test that saves offline, reloads and finds the answer (#2220). Tests: `with-reconnect.test.ts`, `refused-save.test.ts`, `retry-wait.test.ts` in `apps/web/app/app/quiz/session/_utils/`; `apps/web/e2e/quiz-offline-block.spec.ts`.
Derive: `git grep -nE "withReconnect\(|useOnlineRetry\(" -- apps/web/app ':!*.test.*'`
Sources: https://web.dev/articles/offline-ux-design-guidelines ("queue tasks that will be performed and synced when the connection has improved"); https://nextjs.org/docs/app/getting-started/error-handling ("model expected errors as return values"); https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html ("avoid storing any sensitive information in local storage where authentication would be assumed"); Decisions 383 (try again after a fault, never after a refusal) and 370 (never ask to drop data)
- A refusal is an answer with a known reason. An unknown server error is a fault, not a refusal.
- Send again only a call that is safe to send twice (R-FN-07). For another call, show a Problem and keep the input.
- An expired sign-in is a refusal that a new sign-in repairs. The data stays, and the app sends it after the person signs in again.
- Never store a password, a one-time code or an access code on the device. Only the person who entered the data can see it or send it later.
- The person may still choose to discard work, for example a saved quiz.
- The automatic submit of an exam and its waiting answers: R-ASSESS-09.
- A new retry or timeout also needs the source that R6 in `.claude/skills/code-style/nextjs.md` asks for.
- Review: follow both paths in the code: an answer with a known reason, and a call that breaks or times out.

### R-UF-12 Empty and partial screens say so
Rule: On a new or changed screen, an empty area says what is missing and the next step, if there is one. A screen that cannot load one part shows the other parts. A Problem message stands in the place of the missing part.
Why: A blank area looks like a fault.
Check: not mechanisable: only a reader can judge the words. A part can be built: an action slot in `EmptyNote` (#2312). Tests: `apps/web/components/ui/empty.test.tsx`, `apps/web/app/segment-boundaries.test.ts` (error screen of a page).
Derive: `git grep -nE "<(EmptyNote|EmptyTitle|EmptyDescription)" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.nngroup.com/articles/empty-state-interface-design/ ("Do not default to totally empty states"; "Use Empty States to Provide Direct Pathways for Key Tasks"); https://ui.shadcn.com/docs/components/base/empty ("Use the Empty component to display an empty state"); Decision 306 (a failed read shows an alert with "Try again")
- Example: "No groups yet. Create a group to organise students."
- "Nothing found" and "could not load" are two different messages. A failed read never shows as an empty list (R-ENTRY-04).
- An empty list during loading shows the loading state, not the empty text.
- A page that has no meaning without the part shows the error screen. Example: an exam without all its questions.

### R-UF-13 The app speaks first
Rule: Before the app does something by itself that interrupts a person, it says what will happen, when and why, what happens to their work, and how to stop it if that's possible.
Why: A sudden action surprises a person and can cost work.
Check: not mechanisable: only a reader can tell that an action interrupts a person and can judge the words.
Derive: `git grep -nE "setTimeout\(|setInterval\(|location\.(reload|assign|replace)\(|location\.href *=" -- apps/web/app apps/web/components ':!*.test.*' ':!*/lab/*'`
Sources: https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html ("The user is warned before time expires and given at least 20 seconds to extend the time limit with a simple action" is one of the options; "The time limit is essential and extending it would invalidate the activity" is an exception)
- Example (planned, not built): before a screen lock, a warning says when the screen locks, what happens to the work and how to stop the lock.
- Example: before the time of an exam ends, a warning comes. It offers no extension.
- Example (planned, not built): a sign-in that ends the one on another device tells the person who signs in, before it ends the other one.
