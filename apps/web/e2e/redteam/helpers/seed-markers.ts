// E2E hermiticity markers — exported per code-style.md §7 so cleanup queries
// in any spec or maintenance script can target the rows these tests create.
export const E2E_REDTEAM_CODE_PREFIX = 'RT'
export const E2E_XSS_MARKER = '[E2E_XSS]'
export const E2E_REDTEAM_UNAUTH_COMMENT_MARKER = '[E2E_REDTEAM] unauth-read fixture'
export const E2E_REDTEAM_COMMENT_IDOR_MARKER = '[E2E_REDTEAM] comment-idor fixture'
// Vector IP: comments first-page count/data agreement fixture (#1550).
export const E2E_REDTEAM_COMMENT_COUNT_MARKER = '[E2E_REDTEAM] comment-count fixture'
// get_report_answer_keys spec (#989): marks the non-MC fixture questions it inserts
// (egmont is MC-only) so cleanup/maintenance can target them by question_number/text.
export const E2E_REDTEAM_EN_MARKER = '[E2E_REDTEAM_EN]'
// get_report_answer_keys spec (#989) EN4: the dedicated, reused throwaway student
// whose soft-delete proves the active-user gate. Exported so cleanup/maintenance can
// target it (kept distinct from the shared redteam-victim@ to bound soft-delete blast radius).
export const E2E_REDTEAM_EN_SOFTDEL_STUDENT_EMAIL =
  'redteam-softdel-report-keys-student@lmsplus.local'
export const E2E_REDTEAM_EN_SOFTDEL_STUDENT_PASSWORD = 'redteam-softdel-report-keys-student-2026!'
// Dedicated throwaway student for the soft-deleted-caller sub-vector of the Study/Discovery
// start RPCs. Distinct email so a soft-delete blast radius stays bounded to the specs using it.
export const E2E_REDTEAM_EO_SOFTDEL_STUDENT_EMAIL = 'redteam-softdel-study-student@lmsplus.local'
export const E2E_REDTEAM_EO_SOFTDEL_STUDENT_PASSWORD = 'redteam-softdel-study-student-2026!'
// start_discovery / start_practice_quiz red-team specs: marks the throwaway
// MC/short_answer questions they insert (egmont + redteam-other-org) so cleanup/maintenance
// can target them by question_text/question_number. start_discovery deliberately returns
// the MC answer key for Study Mode, so these specs pin the org / soft-delete / status /
// question_type guard boundaries around that exposure.
export const E2E_REDTEAM_EO_MARKER = '[E2E_REDTEAM_EO]'
// questions direct-write spec (Vector EX): marks the throwaway MC questions it
// inserts so cleanup/maintenance can target them by question_number/question_text.
// Every write target the spec attacks is one of its OWN marked rows — a shared
// seeded question must never be the target of a DELETE probe.
export const E2E_REDTEAM_QW_MARKER = '[E2E_REDTEAM_QW]'
// tenant-table direct-write spec (Vector FJ): marks the throwaway orgs and banks
// it creates so cleanup/maintenance can target them by
// slug/name/title. Every write target this spec attacks is one of its OWN rows
// in one of its OWN orgs — never a shared seeded row. That is load-bearing for
// the DELETE and UPDATE probes: on a database where mig 20260820000100 is NOT
// applied those probes really do mutate, so pointing them at the shared egmont
// org or its single bank would corrupt state every downstream spec depends on.
export const E2E_REDTEAM_TW_MARKER = '[E2E_REDTEAM_TW]'
export const E2E_REDTEAM_TW_ORG_A_SLUG = 'redteam-tenantwrite-a'
export const E2E_REDTEAM_TW_ORG_B_SLUG = 'redteam-tenantwrite-b'
export const E2E_REDTEAM_TW_STUDENT_A_EMAIL = 'redteam-tenantwrite-student-a@lmsplus.local'
export const E2E_REDTEAM_TW_STUDENT_B_EMAIL = 'redteam-tenantwrite-student-b@lmsplus.local'
export const E2E_REDTEAM_TW_ADMIN_A_EMAIL = 'redteam-tenantwrite-admin-a@lmsplus.local'
export const E2E_REDTEAM_TW_PASSWORD = 'redteam-tenantwrite-2026!'
// rpc-admin-report-answer-keys-idor spec (Vector FK, #991 review follow-up): marks the
// throwaway non-MC (short_answer/dialog_fill) fixture questions it inserts into egmont
// so cleanup/maintenance can target them by question_number/question_text. ALSO written
// into that spec's fixture quiz_sessions as `config.e2e_marker` — sessions carry no
// question_number, so the pre-sweep reaches them on that JSON key instead. Sweep BOTH.
export const E2E_REDTEAM_FK_MARKER = '[E2E_REDTEAM_FK]'
// ordering derived-id CHECK spec (Vector FX, #1045): marks the ordering fixture questions it
// inserts so cleanup/maintenance can target them by question_number.
export const E2E_REDTEAM_FX_MARKER = '[E2E_REDTEAM_FX]'
// get_quiz_questions id-oracle spec (Vector EY, #1215): marks the diagram_label / ordering
// fixture questions it inserts so cleanup/maintenance can target them by question_number.
export const E2E_REDTEAM_EY_MARKER = '[E2E_REDTEAM_EY]'
// is_valid_diagram_config bypass spec (Vector LB, #1215): marks the fixture questions it inserts
// so cleanup/maintenance can target them by question_number.
export const E2E_REDTEAM_LB_MARKER = '[E2E_REDTEAM_LB]'
// quiz-progress spec (Vectors GG-GJ, #1026): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_QP_MARKER = '[E2E_REDTEAM_QP]'
// quiz_sessions direct-INSERT spec (Vectors GK/GL): written into the attacker's probe rows as
// `config.e2e_marker` so cleanup soft-deletes any row the INSERT manages to land.
export const E2E_REDTEAM_SI_MARKER = '[E2E_REDTEAM_SI]'
// saved-quiz spec (Vectors GM-GO, #1026 PR 1b): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_SQ_MARKER = '[E2E_REDTEAM_SQ]'
// exam-revive spec (Vector GP): written into the fixture mock_exam as `config.e2e_marker`.
export const E2E_REDTEAM_ER_MARKER = '[E2E_REDTEAM_ER]'
// late-resend spec (Vector GT short_answer arm, #1447): marks the throwaway short_answer question it inserts.
export const E2E_REDTEAM_GT_MARKER = '[E2E_REDTEAM_GT]'
// quiz-progress Server Action spec (Vectors GQ-GS, #1026 PR 2a): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_QA_MARKER = '[E2E_REDTEAM_QA]'
// finish-quiz-session spec (Vectors GU-GZ, #1026 PR 2c): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_QF_MARKER = '[E2E_REDTEAM_QF]'
// quiz-session id-route specs (#1026 PR 3): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_QR_MARKER = '[E2E_REDTEAM_QR]'
// draft-resume seed specs (Vectors HC, HF, #1026 PR 3): written into fixture quiz_sessions as
// `config.e2e_marker` and into fixture quiz_drafts as `session_config.subjectName`.
export const E2E_REDTEAM_DS_MARKER = '[E2E_REDTEAM_DS]'
// blocked-start saved-cap spec (Vector HL): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_BS_MARKER = '[E2E_REDTEAM_BS]'
// quiz-draft cross-student delete spec (Vector HQ, #1463): written into fixture quiz_drafts as `session_config.subjectName`.
export const E2E_REDTEAM_DD_MARKER = '[E2E_REDTEAM_DD]'
// discardQuiz Server Action spec (Vectors EF, HT): written into fixture quiz_sessions as
// `config.e2e_marker` and into fixture quiz_drafts as `session_config.subjectName`.
export const E2E_REDTEAM_DQ_MARKER = '[E2E_REDTEAM_DQ]'
// legacy-completion-rpcs-dropped spec (Vector HW): marks the throwaway mock_exam sessions it
// inserts (config.e2e_marker) so cleanup/maintenance can target them.
export const E2E_REDTEAM_LC_MARKER = '[E2E_REDTEAM_LC]'
// check-answer-rpc-sole-guard spec (Vector HZ): marks the quiz_sessions it inserts (config.e2e_marker).
export const E2E_REDTEAM_HZ_MARKER = '[E2E_REDTEAM_HZ]'
// deactivated-student direct RLS-write spec (Vector ID, #1412): comment body prefix, quiz_drafts
// `session_config.e2e_marker`, quiz_sessions `config.e2e_marker`, users.full_name probe value.
export const E2E_REDTEAM_ID_MARKER = '[E2E_REDTEAM_ID]'
// student direct exam-session soft-delete spec (Vector IE): quiz_sessions `config.e2e_marker`.
export const E2E_REDTEAM_IE_MARKER = '[E2E_REDTEAM_IE]'
// question-images storage write-policy spec (Vector IF): object file-name prefix.
export const E2E_REDTEAM_IF_MARKER = 'e2e-redteam-if-'
// get_session_reports spec (Vector IH, #1414): marks the completed sessions it seeds.
export const E2E_REDTEAM_IH_MARKER = '[E2E_REDTEAM_IH]'
// admin render gate spec (Vector IM): dedicated throwaway admin soft-deleted mid-session to prove
// requireAdmin() is the sole admin render gate for a live token. Distinct email bounds the blast radius.
export const E2E_REDTEAM_IM_SOFTDEL_ADMIN_EMAIL = 'redteam-softdel-render-admin@lmsplus.local'
export const E2E_REDTEAM_IM_SOFTDEL_ADMIN_PASSWORD = 'redteam-softdel-render-admin-2026!'
// discardQuizAndRefresh Server Action spec (Vectors IQ, IR): quiz_sessions `config.e2e_marker`.
export const E2E_REDTEAM_IQ_MARKER = '[E2E_REDTEAM_IQ]'
// toggleFlag active-internal-exam spec (Vector IS): quiz_sessions `config.e2e_marker`.
export const E2E_REDTEAM_IS_MARKER = '[E2E_REDTEAM_IS]'
// saveBlockingQuizForLater Server Action spec (Vectors IT, IU): quiz_sessions `config.e2e_marker`.
export const E2E_REDTEAM_SB_MARKER = '[E2E_REDTEAM_SB]'
// saved-quiz / draft refresh Server Actions spec (Vectors IV, IW, IX): quiz_sessions
// `config.e2e_marker` and quiz_drafts `session_config.subjectName`.
export const E2E_REDTEAM_IV_MARKER = '[E2E_REDTEAM_IV]'
// get_restored_feedback spec (Vectors JK, JL, JM, #1549): quiz_sessions `config.e2e_marker`.
export const E2E_REDTEAM_RF_MARKER = '[E2E_REDTEAM_RF]'
// deactivated-student live-token reads spec (Vectors JU, JV, #1607): quiz_sessions `config.e2e_marker`,
// quiz_drafts `session_config.e2e_marker`, audit_events `metadata.e2e_marker`, user_consents
// `document_version`. Dedicated throwaway student bounds the deactivation blast radius.
export const E2E_REDTEAM_JU_MARKER = '[E2E_REDTEAM_JU]'
export const E2E_REDTEAM_JU_STUDENT_EMAIL = 'redteam-ju-deactivated-reads@lmsplus.local'
export const E2E_REDTEAM_JU_STUDENT_PASSWORD = 'redteam-ju-deactivated-reads-2026!'
// /auth/signout deactivation route spec (Vectors JW, JX, #1608). Dedicated throwaway student.
export const E2E_REDTEAM_JW_MARKER = '[E2E_REDTEAM_JW]'
export const E2E_REDTEAM_JW_STUDENT_EMAIL = 'redteam-jw-signout@lmsplus.local'
export const E2E_REDTEAM_JW_STUDENT_PASSWORD = 'redteam-jw-signout-2026!'
// omitted-device-key progress RPCs spec (Vectors JY, JZ, #1609): quiz_sessions `config.e2e_marker`,
// questions `question_text` prefix.
export const E2E_REDTEAM_JY_MARKER = '[E2E_REDTEAM_JY]'
// set_user_enrolments escalation spec (Vectors KC, KD, KE, #1635). Dedicated throwaway student and
// instructor bound the enrolment changes; course_enrolments has no free-text column to tag.
export const E2E_REDTEAM_KC_STUDENT_EMAIL = 'redteam-kc-enrolments@lmsplus.local'
export const E2E_REDTEAM_KC_STUDENT_PASSWORD = 'redteam-kc-enrolments-2026!'
export const E2E_REDTEAM_KC_INSTRUCTOR_EMAIL = 'redteam-kc-instructor@lmsplus.local'
export const E2E_REDTEAM_KC_INSTRUCTOR_PASSWORD = 'redteam-kc-instructor-2026!'
// set_user_enrolments soft-deleted-admin + concurrency spec (Vectors KF, KG, #1635). Dedicated
// throwaway admin (soft-deleted and restored per test) and student bound the enrolment changes.
export const E2E_REDTEAM_KF_ADMIN_EMAIL = 'redteam-kf-admin@lmsplus.local'
export const E2E_REDTEAM_KF_ADMIN_PASSWORD = 'redteam-kf-admin-2026!'
export const E2E_REDTEAM_KF_STUDENT_EMAIL = 'redteam-kf-student@lmsplus.local'
export const E2E_REDTEAM_KF_STUDENT_PASSWORD = 'redteam-kf-student-2026!'
// updateStudent course_ids Server Action spec (Vector KH, #1636). Dedicated throwaway in-org student
// bounds the control-arm enrolment change.
export const E2E_REDTEAM_KH_STUDENT_EMAIL = 'redteam-kh-enrolments@lmsplus.local'
export const E2E_REDTEAM_KH_STUDENT_PASSWORD = 'redteam-kh-enrolments-2026!'
// Dashboard course cookie + selectDashboardCourse spec (Vectors KS, KT, #1638).
export const E2E_REDTEAM_KS_RT_ONLY_EMAIL = 'redteam-ks-chips-rt-only@lmsplus.local'
export const E2E_REDTEAM_KS_FULL_EMAIL = 'redteam-ks-chips-full@lmsplus.local'
export const E2E_REDTEAM_KS_PASSWORD = 'redteam-ks-chips-2026!'
// Admin dashboard KPI / weak-topics RPC spec (Vector KX, #1251): the dedicated, reused throwaway admin
// whose soft-delete proves the active-admin gate.
export const E2E_REDTEAM_KX_SOFTDEL_ADMIN_EMAIL =
  'redteam-softdel-dashboard-kpis-admin@lmsplus.local'
export const E2E_REDTEAM_KX_SOFTDEL_ADMIN_PASSWORD = 'redteam-softdel-dashboard-kpis-admin-2026!'
// get_admin_dashboard_students soft-deleted admin spec (Vector PN, #1778).
export const E2E_REDTEAM_PN_SOFTDEL_ADMIN_EMAIL =
  'redteam-softdel-dashboard-students-admin@lmsplus.local'
export const E2E_REDTEAM_PN_SOFTDEL_ADMIN_PASSWORD =
  'redteam-softdel-dashboard-students-admin-2026!'
// end_finished_attempt_misconduct soft-deleted admin spec (Vector PR, #1778).
export const E2E_REDTEAM_PR_SOFTDEL_ADMIN_EMAIL = 'redteam-softdel-endfin-admin@lmsplus.local'
export const E2E_REDTEAM_PR_SOFTDEL_ADMIN_PASSWORD = 'redteam-softdel-endfin-admin-2026!'
// admin dashboard RPC cross-org spec (Vector KY): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_KY_MARKER = '[E2E_REDTEAM_KY]'
// flagged_questions question-scope spec (Vector KZ, #1177): questions `question_text` prefix and
// quiz_drafts `session_config.e2e_marker`. Dedicated throwaway student for the not-enrolled arm.
export const E2E_REDTEAM_KZ_MARKER = '[E2E_REDTEAM_KZ]'
export const E2E_REDTEAM_KZ_RT_ONLY_EMAIL = 'redteam-kz-rt-only@lmsplus.local'
export const E2E_REDTEAM_KZ_RT_ONLY_PASSWORD = 'redteam-kz-rt-only-2026!'
// check_quiz_answer option-injection + dropped-RPC spec (Vectors LE, LD): fixture quiz_sessions
// `config.e2e_marker`.
export const E2E_REDTEAM_CQA_INJ_MARKER = '[E2E_REDTEAM_CQA_INJ]'
// Syllabus soft-delete spec (Vectors LN–LQ) and admin-action replay spec (Vector RR): easa_subjects.code prefix
// of their throwaway subjects. RR needs 6 characters: `UpsertSubjectSchema` caps `code` at 10.
export const E2E_REDTEAM_SYLLABUS_CODE_PREFIX = 'RTSYL-'
// finish-expired-device spec (Vectors LV, LW, #1753): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_ED_MARKER = '[E2E_REDTEAM_ED]'
// student groups scope + audit specs (Vectors LZ, MA, MB, #1776): student_groups.name prefix.
export const E2E_REDTEAM_SG_MARKER = '[E2E_REDTEAM_SG]'
// exam sitting specs (Vectors MH–ML, #1777): easa_subjects.code prefix of the throwaway subjects.
// Sittings carry EXAM_SITTING_E2E_PREFIX in permitted_materials (e2e/helpers/exam-sitting-markers.ts).
export const E2E_REDTEAM_SIT_SUBJECT_PREFIX = 'RTSIT-'
// sitting redeem gate spec (Vectors MO, MP, #1777): internal_exam_codes.code prefix of seeded legacy
// codes; written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_SIT_REDEEM_MARKER = 'RTMOP'
// internal-exam code-existence unified-message spec (Vector NL, #1777): internal_exam_codes.code
// prefix of the probe codes it seeds (8 chars total, product code alphabet, so the code-entry input's
// sanitizer keeps them intact). Dedicated throwaway students bound the fixtures.
export const E2E_REDTEAM_NL_CODE_PREFIX = 'RTNL'
export const E2E_REDTEAM_NL_PROBER_EMAIL = 'redteam-nl-prober@lmsplus.local'
export const E2E_REDTEAM_NL_PROBER_PASSWORD = 'redteam-nl-prober-2026!'
export const E2E_REDTEAM_NL_CROSSORG_EMAIL = 'redteam-nl-crossorg-owner@lmsplus.local'
export const E2E_REDTEAM_NL_CROSSORG_PASSWORD = 'redteam-nl-crossorg-owner-2026!'

/** Name prefix of student groups the Attempts-filter spec (NS) creates. */
export const E2E_REDTEAM_ATT_GROUP_PREFIX = 'RTATT-'
// extra_seconds forgery spec (Vector OR, #1778): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_XS_MARKER = '[E2E_REDTEAM_XS]'
// Notes + incidents writer scope spec (Vectors OT, OU, OV, #1778): prefix of note and incident text.
export const E2E_REDTEAM_NOTE_MARKER = '[E2E_REDTEAM_NOTE]'
// quiz_sessions.voided_at self-void spec (Vector PO, #1778): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_PO_MARKER = '[E2E_REDTEAM_PO]'
export const E2E_REDTEAM_PO_STUDENT_EMAIL = 'redteam-po-self-void-student@lmsplus.local'
export const E2E_REDTEAM_PO_STUDENT_PASSWORD = 'redteam-po-self-void-student-2026!'
// staff direct-reads admin-only spec (Vector QA, #1925): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_STAFF_READS_MARKER = '[E2E_REDTEAM_STAFF_READS]'
// settle overdue attempts spec (Vectors QM, QN, #1939): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_SETTLE_MARKER = '[E2E_REDTEAM_SETTLE]'
// settle scope spec (Vectors QO, QP, #1939): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_SETTLE_SCOPE_MARKER = '[E2E_REDTEAM_SETTLE_SCOPE]'
// get_session_reports paging clamp spec (Vector QS, #1974): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_QS_MARKER = '[E2E_REDTEAM_QS]'
export const E2E_REDTEAM_QS_STUDENT_EMAIL = 'redteam-qs-paging-student@lmsplus.local'
export const E2E_REDTEAM_QS_STUDENT_PASSWORD = 'redteam-qs-paging-student-2026!'
// live internal exam closure specs (#1397): written into fixture quiz_sessions and quiz_drafts as
// `config.e2e_marker` / `session_config.e2e_marker`, and as the fixture comment body.
export const E2E_REDTEAM_LIVE_EXAM_MARKER = '[E2E_REDTEAM_LIVE_EXAM]'
// sitting close guard spec (Vectors RI, RJ, RK, RL, RM, #1397): written into fixture quiz_sessions as `config.e2e_marker`.
export const E2E_REDTEAM_CLOSE_GUARD_MARKER = '[E2E_REDTEAM_CLOSE_GUARD]'
// audit-event-forgery spec (#2167): marks the attacker-owned audit_events rows (event_type
// `e2e.redteam_marker`, `metadata.marker`) that the UPDATE/DELETE immutability tests target.
export const E2E_REDTEAM_AUDIT_EVENT_TYPE = 'e2e.redteam_marker'
export const E2E_REDTEAM_AUDIT_UPDATE_MARKER = '[E2E_REDTEAM] audit-update-immutable'
export const E2E_REDTEAM_AUDIT_DELETE_MARKER = '[E2E_REDTEAM] audit-delete-immutable'
// GET /api/quiz/comments route spec (Vectors RS, RT, RU, RV, #1527): question_comments.body prefix.
export const E2E_REDTEAM_COMMENT_ROUTE_MARKER = '[E2E_REDTEAM] comment-route fixture'
// GET /api/quiz/session-answer route spec (Vectors SB, SC, SD, SE, #2198): fixture quiz_sessions
// `config.e2e_marker` and the marker-named students' email prefix.
export const E2E_REDTEAM_SESSION_ANSWER_MARKER = 'redteam-session-answer'
// report readers on a deleted session spec (Vector SJ): written into the fixture quiz_sessions as
// `config.e2e_marker`, and the question_number prefix of the fixture questions.
export const E2E_REDTEAM_SJ_MARKER = '[E2E_REDTEAM_SJ]'
// admin direct row rule writes spec (Vectors TJ, TK, U): question_comments.body.
export const E2E_REDTEAM_ADMIN_WRITES_MARKER = '[E2E_REDTEAM] admin-writes fixture'
// admin direct exam configuration and stored file writes spec (Vectors TL, TM, TN): object file-name prefix.
export const E2E_REDTEAM_TL_MARKER = 'e2e-redteam-tl-'
// consents-notes-other-transports.spec.ts (Vectors TO, TP)
export const E2E_REDTEAM_TRANSPORT_MARKER = '[E2E_REDTEAM_TRANSPORT]'
// The same spec: user_consents.document_version, which holds at most 20 characters.
export const E2E_REDTEAM_CONSENT_VERSION = 'redteam-transport'
// exam-sitting-housekeeping-concurrent-reads.spec.ts (Vector TS, #2306): fixture quiz_sessions, `config.e2e_marker`.
export const E2E_REDTEAM_HOUSEKEEPING_RACE_MARKER = '[E2E_REDTEAM_HOUSEKEEPING_RACE]'
// list-function-row-caps.spec.ts (Vectors TT, TU, #2292): easa_subjects.code prefix and questions.question_text prefix.
export const E2E_REDTEAM_ROW_CAP_PREFIX = 'RTCAP-'
// saved-quiz-list-foreign-draft.spec.ts (Vector TV, #2303): quiz_drafts `session_config.subjectName`.
export const E2E_REDTEAM_DRAFT_LIST_MARKER = '[E2E_REDTEAM_DRAFT_LIST]'
// overdue-rt-exam-page-read.spec.ts (Vectors UD, UE, UF, #1403): fixture quiz_sessions, `config.e2e_marker`.
export const E2E_REDTEAM_OVERDUE_RT_MARKER = '[E2E_REDTEAM_OVERDUE_RT]'

// server-action-discard-taken-over.spec.ts (Vectors UG, UH, UI, #1759): fixture quiz_sessions, `config.e2e_marker`.
export const E2E_REDTEAM_DISCARD_DEVICE_MARKER = '[E2E_REDTEAM_DISCARD_DEVICE]'

// question-picture-signed-upload.spec.ts (Vector UQ, #2397): file name prefix in `question-images`.
export const E2E_REDTEAM_UQ_MARKER = 'redteam-uq-'
