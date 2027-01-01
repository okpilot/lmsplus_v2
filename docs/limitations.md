# Limitations

> One line per accepted limitation: `## L<N> — <YYYY-MM-DD> — <what a user or we notice>. <Decision or #issue>`.
> Never edit a line. A new line that replaces or changes an old one appends `Superseded by L<N>.` or
> `Amended by L<N>.` to it. A limitation stays until the change that ends it is merged; that change
> appends `Ended by #<PR>.` to the line. Bugs and open security gaps do not go here.

## L1 — 2026-12-28 — Discovery shows only multiple-choice questions, gives no score and cannot be continued after a reload. Decision 49.
## L2 — 2026-12-28 — A student can have only one quiz or exam open at a time. Decision 49.
## L3 — 2026-12-28 — A student can keep at most 20 saved quizzes. Decision 115.
## L4 — 2026-12-28 — An answer that is not sent yet is not available on another device, and it is lost when the student closes the tab or signs out. Decision 410.
## L5 — 2026-12-28 — Without a connection the exam time runs on and the student cannot submit; after a late submit the saved answers are graded. Decisions 408, 410.
## L6 — 2026-12-28 — When the server fails for one minute at the end of an exam, the automatic submit stops and the student must press the button. Decision 409.
## L7 — 2026-12-28 — After a reload the answer options can stand in another order. #1455.
## L8 — 2026-12-28 — An ordering question can by chance start in the right order. Decision 106.
## L9 — 2026-12-28 — The practice timer also counts the time when the student is away from the quiz. Decision 226.
## L10 — 2026-12-28 — After a student leaves a course, old reports of that course show the score but not the questions. Decision 164.
## L11 — 2026-12-28 — The flight computer is not available on phones. #2105.
## L12 — 2026-12-28 — On a phone the calculator and the large view of a figure fill the whole screen. #2104.
## L13 — 2026-12-28 — Drawings on a figure are lost after a reload. Decision 328, #2103.
## L14 — 2026-12-28 — The drawing of a label-the-diagram question cannot be opened large. Decision 413.
## L15 — 2026-12-28 — An exam sitting lasts one day and ends at 23:59 UTC. Decision 243.
## L16 — 2026-12-28 — A sitting has one invigilator. Decision 241.
## L17 — 2026-12-28 — A past sitting closes, and an abandoned exam is graded, only when somebody opens a related page or the student starts a new exam. Decisions 244, 304.
## L18 — 2026-12-28 — Extra time in an internal exam is at most 30 minutes in total. Decision 302.
## L19 — 2026-12-28 — A sitting holds at most 500 people and 2000 exam entries. Decisions 253, 413.
## L20 — 2026-12-28 — A student who joins a group later is not added to a sitting made from that group. Decision 249.
## L21 — 2026-12-28 — A student who is removed from a sitting after a pass gets the notice only when an admin sends it. Decisions 269, 270.
## L22 — 2026-12-28 — A closed sitting cannot be opened again. Decision 242.
## L23 — 2026-12-28 — An edited invigilation note does not keep its old text. Decision 281.
## L24 — 2026-12-28 — On the screen an admin can make only multiple-choice questions with four options; other question types need the import script. #2205. Superseded by L31.
## L25 — 2026-12-28 — A deleted question cannot be restored in the app. Decision 413.
## L26 — 2026-12-28 — A deleted subject, topic or subtopic cannot be restored, and its code cannot be used again in the same place. Decision 221.
## L27 — 2026-12-28 — Only admins can read the help pages in the app. Decision 332.
## L28 — 2026-12-28 — The app shows all dates and times in UTC. Decisions 231, 232, 233.
## L29 — 2026-12-28 — Training data is never fully erased. Decision 33.
## L30 — 2026-12-28 — A guard that gets weaker through a file that the selection does not see is found one night later. Decision 411. Ended by #2465.
## L31 — 2026-12-29 — An admin can make only multiple-choice questions with four options, on the screen. Other question types cannot be added to the real app or corrected there until the API exists. Decision 415, #1400.
## L32 — 2026-12-30 — After the Back button, a text like "5m ago" can be out of date until the page is refreshed. #1405.
## L33 — 2026-12-30 — After a release, a tab that already reloaded itself once can show the error page instead of reloading again, in the first minute after a page load. #1405.
## L34 — 2026-12-30 — A deactivated person who knows the password can still change their own password and sign-in e-mail address. Decision 425.
