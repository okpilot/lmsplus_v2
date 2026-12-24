> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

---
date: 2026-03-23
status: active
project: lmsplusv2
---

# Database Reference — LMS Plus v2

> Binding rules for all database work. Covers ACID compliance, soft delete,
> immutability, idempotency, RPC conventions, and the full table schema.
> Read alongside `docs/security.md` — they are companion documents.

---

## 1. Core Principles

### ACID
Postgres is fully ACID-compliant at the engine level. Our job is to write code
that doesn't accidentally break those guarantees.

| Principle | What Postgres gives you | What you must enforce |
|-----------|------------------------|-----------------------|
| **Atomicity** | Transactions roll back on failure | R-FN-06, `.claude/skills/supabase-rls/SKILL.md` |
| **Consistency** | Constraint enforcement | R-MODEL-01, `.claude/skills/supabase-rls/SKILL.md` |
| **Isolation** | READ COMMITTED (default) | Sufficient for this workload. No changes needed. |
| **Durability** | WAL | Handled by PostgreSQL. No changes needed. Backups: R-OPS-02. |

### Immutability
Rule: R-REC-03, `.claude/skills/supabase-rls/record-rules.md`. These records are facts that happened. RLS blocks all client writes.

**Immutable tables:**
- `student_responses` — every answer a student ever gave
- `quiz_session_answers` — same, tied to a specific session
- `audit_events` — compliance log
- `user_consents` — consent log

Writes happen only via SECURITY DEFINER RPCs (e.g., `finish_quiz_session()`), which run as the owner `postgres` (BYPASSRLS), allowing controlled inserts with business logic enforced in the function. Direct client inserts are blocked.

**Column-level immutability (`users` and `quiz_sessions`):** Some tables allow UPDATE on certain columns but freeze others after row creation. Enforced by `BEFORE UPDATE OF` triggers with a `current_role = 'service_role'` exemption.

| Table | Frozen columns | Mutable columns | Trigger | Migration |
|-------|----------------|-----------------|---------|-----------|
| `users` | `role`, `organization_id`, `deleted_at` | **authenticated**: `full_name`, `date_of_birth` only (column GRANTs). `email` / `last_active_at` are written by service-role / SECURITY DEFINER RPCs, not by authenticated connections. Service-role bypasses both the column GRANT and the trigger entirely. | `trg_protect_users_sensitive_columns`, `trg_users_guard_identity`, `trg_users_confirm_date_of_birth`, `trg_users_record_identity_change` | `20260316000041`; column GRANTs `20260606000006`, `20261223000100` (see §2 users table) |
| `quiz_sessions` | `config`, `total_questions`, `mode`, `time_limit_seconds`, `started_at`, `organization_id`, `student_id`, `subject_id`, `topic_id`, `created_at` | `deleted_at` (the only column a student effectively writes — `discardQuiz`). `ended_at`, `correct_count`, `score_percentage`, `passed` are **postgres / SECURITY DEFINER-only**: mig `20260605000001` removed them from `authenticated`'s UPDATE grant (#611), so a student-direct write returns 42501. `voided_at` (mig `20261128000100`) is not in the `authenticated` column UPDATE grant. `declaration_version`, `declaration_accepted_at` (mig `20261129000400`; written only by `start_internal_exam_session`; NULL for legacy codes, and for a sitting session started before mig `20261129000420` that sent no version; the app sends it when a sitting code is started from its sitting row) carry no UPDATE grant: a student-direct write returns 42501. `extra_seconds` (mig `20261130000100`, CHECKs validated in `20261130000110`; written only by postgres / SECURITY DEFINER / `service_role`) carries no UPDATE or INSERT grant: a student-direct write returns 42501. | `trg_quiz_sessions_immutable_columns` | `079` / `20260502000001`; column GRANT `20260605000001`; `20261129000400`; `20261130000100` |

The `quiz_sessions` trigger closes the exam-question-swap vector where a student could inject question_ids into their own active session via direct PostgREST UPDATE (issue #554). Migration `20260605000001` closes the complementary score-forgery vector (#611): a student could otherwise directly UPDATE `correct_count` / `score_percentage` / `passed` / `ended_at` — columns the trigger does **not** freeze — to fake an exam result. Because Postgres can't revoke a single column from a table-level grant, the migration REVOKEs the blanket UPDATE and re-GRANTs every column **except** those four scoring columns: the config columns stay granted (so the immutability trigger still fires its `immutable` message — #554 unchanged), `deleted_at` stays granted (discard), and the scoring columns become postgres-only (42501 for a student). All scoring writes flow through the SECURITY DEFINER completion RPCs (postgres owner), which the column grant does not restrict.

**Soft-deletable tables:**
- The tables marked "Yes" in the matrix of §3. Append-only tables (R-REC-03), tables with a real delete and tables without a way to remove a row have no soft delete.

### Idempotency
**Rule:** R-FN-07, `.claude/skills/supabase-rls/SKILL.md`.

```sql
-- ✅ CORRECT — idempotent upsert
INSERT INTO fsrs_cards (student_id, question_id, due, state)
VALUES ($1, $2, now(), 'new')
ON CONFLICT (student_id, question_id)
DO UPDATE SET
  due       = EXCLUDED.due,
  stability = EXCLUDED.stability,
  updated_at = now();

-- ❌ WRONG — fails on retry
INSERT INTO fsrs_cards (student_id, question_id, due, state)
VALUES ($1, $2, now(), 'new');
```

---

## 2. Full Table Schema

### Standard Columns (every new table)
Rules: R-MODEL-01 and R-MODEL-02, `.claude/skills/supabase-rls/SKILL.md`.
```sql
id          UUID PRIMARY KEY DEFAULT gen_random_uuid()
created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
```

The two columns of R-REC-02, `.claude/skills/supabase-rls/record-rules.md`:
```sql
deleted_at  TIMESTAMPTZ NULL        -- NULL = active. NOT NULL = deleted.
deleted_by  UUID REFERENCES users(id) NULL  -- who triggered the delete
```

---

### organizations
```sql
CREATE TABLE organizations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  settings    JSONB NOT NULL DEFAULT '{}',
  deleted_at  TIMESTAMPTZ NULL,
  deleted_by  UUID REFERENCES users(id) NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### users
```sql
CREATE TABLE users (
  id                          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id             UUID NOT NULL REFERENCES organizations(id),
  email                       TEXT NOT NULL,
  full_name                   TEXT NULL,
  role                        TEXT NOT NULL CHECK (role IN ('admin', 'instructor', 'student')),
  deleted_at                  TIMESTAMPTZ NULL,
  deleted_by                  UUID REFERENCES users(id) NULL,
  last_active_at              TIMESTAMPTZ NULL,
  login_instructions_sent_at  TIMESTAMPTZ NULL,
  temp_password_expires_at    TIMESTAMPTZ NULL,
  date_of_birth               DATE NULL CHECK (date_of_birth >= '1900-01-01'),
  date_of_birth_confirmed_at  TIMESTAMPTZ NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

**Login-instructions columns (migration `20260925000100`, login-instructions-email feature):**
`login_instructions_sent_at` — last time an admin sent this user their login details; NULL = never sent. `temp_password_expires_at` — marker "login instructions sent, own password not yet set" (Decision 132, R-AUTH-10); NULL = none sent or own password set; non-NULL = sent, own password not yet set. The value (send time + 7 days) is not compared against `now()` anywhere and gates nothing. Writers: the SECURITY DEFINER RPC `record_login_instructions_sent(p_user_id)` (see RPC section below) stamps both on a send; `clearPasswordPendingMarker()` (`apps/web/lib/auth/password-pending-marker.ts`, service role, best-effort) sets it to NULL after any successful own-password write (`recordOwnPasswordSet`, `apps/web/lib/auth/finish-self-password-change.ts`: set-password link, forgot-password completion, Settings change). The admin Server Action `sendLoginInstructions` (`apps/web/app/app/admin/students/actions/send-login-instructions.ts`) emails a one-time set-password link; it sets no Auth password. `apps/web/app/app/admin/students/actions/create-student.ts` creates the Auth user with no password and does not set the column — it stays NULL until the first send. Readers: `git grep -n 'temp_password_expires_at' -- apps/web ':!*.test.*'`.

**Date of birth (migration `20261223000100`, #2319):** `date_of_birth` identifies a student in training and exam records; NULL = none stored. A student who becomes staff keeps it. `date_of_birth_confirmed_at` = when the person last typed it; NULL = not confirmed. Three triggers on `users`:
- `trg_users_guard_identity` (BEFORE UPDATE OF `full_name, date_of_birth`): with a signed-in caller, each check only for a value that changes. Own row while an own internal exam is not closed → `live_exam_in_progress`. Empty name, name over 200 characters, date removed, date after today, or date for a role other than student → `invalid_input`.
- `trg_users_confirm_date_of_birth` (BEFORE UPDATE OF `date_of_birth`): own row with a date → stamps `now()`, also for an equal date. Another signed-in person changes the date → stamp NULL.
- `trg_users_record_identity_change` (AFTER UPDATE OF `full_name, date_of_birth`): one `user_identity_changes` row per changed column.

Without `auth.uid()` (service role, migration) the three triggers do nothing.

**RLS policies (migration `20260311000004`, fixed in `20260312000012`; UPDATE added `20260326000056`):**
- SELECT: self-only — `id = (select auth.uid()) AND deleted_at IS NULL` (`users_select` policy). A caller reads only their own row; org-wide member listing goes through admin-gated RPCs, not a direct SELECT.
- UPDATE (R-ACCESS-07): `id = (select auth.uid()) AND deleted_at IS NULL` — users can edit their own profile. Protected by `trg_protect_users_sensitive_columns` trigger (migration 041) which blocks `role`, `organization_id`, and `deleted_at` changes for non-service-role connections.
- No DELETE policy — soft-delete only via service role

**Column UPDATE GRANT (mig 090, #773):** Defense-in-depth at the Postgres privilege layer on top of the RLS + trigger defenses. `authenticated` holds `UPDATE (full_name, date_of_birth)` only — every other column is denied because `authenticated` has no UPDATE grant on it (`REVOKE UPDATE ON users FROM authenticated` + `GRANT UPDATE (full_name) ON users TO authenticated`; `date_of_birth`: migration `20261223000100`). The other columns added after mig 090, including `date_of_birth_confirmed_at` and the two login-instructions columns (migration `20260925000100`), carry no UPDATE grant. A direct `UPDATE users SET role='admin'` now returns `42501` (permission denied for column) before the trigger or RLS even fires. Mirrors the `quiz_sessions` column-GRANT pattern (mig `20260605000001`).

### user_identity_changes
Changes of a name or a date of birth by a signed-in person (migration `20261223000100`, #2319). `trg_users_record_identity_change` is the only writer; `organization_id` comes from the `users` row.

| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| created_at | TIMESTAMPTZ | NOT NULL, default now() |
| organization_id | UUID | FK → organizations(id), NOT NULL |
| user_id | UUID | FK → users(id), NOT NULL |
| changed_by | UUID | FK → users(id), NOT NULL |
| field | TEXT | NOT NULL, CHECK value IN ('full_name', 'date_of_birth') |
| old_value | TEXT | nullable; a date is `YYYY-MM-DD` |
| new_value | TEXT | NOT NULL |
| deleted_at | TIMESTAMPTZ | nullable |
| deleted_by | UUID | FK → users(id), nullable |

**RLS (enabled and forced):** SELECT `user_read_own_identity_changes` (own live rows), `admin_read_org_identity_changes` (live rows of the admin's organisation), RESTRICTIVE `user_identity_changes_select_active_caller`. `authenticated` holds SELECT only.

**Indexes:** (user_id, created_at DESC, id DESC); (organization_id); (changed_by); (deleted_by).

### easa_subjects / easa_topics / easa_subtopics
```sql
-- Reference data — soft-deleted via soft_delete_syllabus_item (mig 20261107000100)
CREATE TABLE easa_subjects (
  id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code  TEXT NOT NULL UNIQUE,   -- '050'
  name  TEXT NOT NULL,           -- 'Meteorology'
  short TEXT NOT NULL,           -- 'MET'
  sort_order INT NOT NULL,
  course_id UUID NOT NULL REFERENCES courses(id)
    DEFAULT 'c0a5e000-0000-4000-8000-000000000001',     -- mig 20261027000100; 'RT' → VFR_RT
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id)
);
CREATE INDEX idx_easa_subjects_course_id ON easa_subjects(course_id);

CREATE TABLE easa_topics (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id  UUID NOT NULL REFERENCES easa_subjects(id),
  code        TEXT NOT NULL,    -- '050-03'
  name        TEXT NOT NULL,    -- 'Clouds'
  sort_order  INT NOT NULL,
  deleted_at  TIMESTAMPTZ,
  deleted_by  UUID REFERENCES users(id),
  UNIQUE (subject_id, code)
);

CREATE TABLE easa_subtopics (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id   UUID NOT NULL REFERENCES easa_topics(id),
  code       TEXT NOT NULL,    -- '050-03-02'
  name       TEXT NOT NULL,    -- 'Cloud classification'
  sort_order INT NOT NULL,
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id),
  UNIQUE (topic_id, code)
);
```

**Enrolment visibility (mig `20261028000100`, #1637):** RESTRICTIVE SELECT `TO authenticated` — `easa_subjects_select_enrolled` (`id IN (SELECT private.accessible_subject_ids())`, or the caller is an admin/instructor), `easa_topics_select_enrolled` and `questions_select_enrolled` (`subject_id IN (…)`), `easa_subtopics_select_enrolled` (`topic_id` of a visible topic). Same helper gates `questions`.

**Column grants:** `authenticated` has INSERT/UPDATE on `easa_subjects(code, name, short, sort_order)`, `easa_topics(subject_id, code, name, sort_order)` and `easa_subtopics` (INSERT `topic_id, code, name, sort_order`; UPDATE `code, name, sort_order` — `topic_id` UPDATE revoked by mig `20261113000100`, #1181) only; no DELETE privilege or policy. `deleted_at`/`deleted_by` are written by no `authenticated` path (`soft_delete_syllabus_item` writes them as definer); `course_id` by migrations (service role).

**Soft delete (mig `20261107000100`):** subject codes stay globally UNIQUE, topic and subtopic codes unique per parent; a deleted code is not reusable. Deleted rows stay readable (history embeds keep resolving names); a direct listing of syllabus rows must filter `deleted_at IS NULL`; a name lookup through a live referencing row, or a history embed, need not (`docs/security.md` §15 (d)).

**Syllabus triggers (mig `20261107000100`, SECURITY INVOKER, `search_path = public, pg_temp`, EXECUTE revoked from PUBLIC):** `syllabus_live_parent()` takes `(parent_table, column)` as trigger args; on INSERT or a changed column the referenced parent must be live (`FOR KEY SHARE`, serialises with `soft_delete_syllabus_item`'s `FOR UPDATE`), else `parent_not_found`; NULL skips. AFTER ROW triggers, so error precedence is privilege/RLS (42501), UNIQUE/CHECK, FK (23503 for a parent id that does not exist), then `parent_not_found`. Attached per column: `easa_topics.subject_id`, `easa_subtopics.topic_id`, `questions.subject_id`/`topic_id`/`subtopic_id`, `exam_configs.subject_id`, `exam_config_distributions.topic_id`/`subtopic_id`, `exam_sitting_entries.subject_id` (mig `20261116002800`); derive with `SELECT tgrelid::regclass, tgname FROM pg_trigger WHERE tgfoid = 'public.syllabus_live_parent()'::regprocedure`. On `easa_topics`, `easa_subtopics`, `questions`, `exam_configs` and `exam_sitting_entries` (mig `20261116002800`) the UPDATE trigger also fires when `deleted_at` goes from set to NULL (restore re-checks the parent). `trg_syllabus_deleted_row_frozen` (BEFORE UPDATE on all three syllabus tables): a row with `deleted_at` set cannot change any column except `deleted_at`/`deleted_by` (incl. `easa_subjects.course_id`), else `item_deleted`. A seed `ON CONFLICT ... DO NOTHING` on a soft-deleted code is a no-op; a plain INSERT raises `unique_violation` (23505); an UPDATE that changes a column of a deleted row raises `item_deleted`.

**Subtopic required (R-MODEL-03; mig `20261113000100`, #1181):** `questions_require_subtopic()` (SECURITY INVOKER, `search_path = public, pg_temp`, EXECUTE revoked from PUBLIC), BEFORE INSERT OR UPDATE OF `topic_id`, `subtopic_id`, `deleted_at` on `questions`: a row with `deleted_at IS NULL`, `subtopic_id IS NULL` and a topic that has a live subtopic raises `subtopic_required` (P0001); a live row whose subtopic belongs to another topic raises `subtopic_topic_mismatch` (P0001). BEFORE ROW, so it raises after column/table privilege checks and RLS USING, but before RLS WITH CHECK (42501), FK (23503) and `parent_not_found`; the INVOKER `EXISTS` read on `easa_subtopics` is subject to RLS. Deleted rows are exempt; an UPDATE touching none of the three columns is not checked. Adding or restoring the first live subtopic of a topic that already holds NULL-subtopic questions is not blocked; such a row fails on its next write of those columns. The migration aborts if a live row violates either rule, naming up to 10 question ids. A subtopic cannot be moved to another topic by `authenticated` (column UPDATE revoked).

### question_banks
```sql
CREATE TABLE question_banks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name            TEXT NOT NULL,
  description     TEXT NULL,
  created_by      UUID NOT NULL REFERENCES users(id),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID REFERENCES users(id) NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT question_banks_organization_id_key UNIQUE (organization_id)
);
```

**Constraints**: PK(id), FK(organization_id → organizations), FK(created_by → users). Unique constraint on `organization_id` (migration 062) — enforces 1:1 org:bank invariant at DB level (R-ORG-06), so `insertQuestion`'s `.maybeSingle()` bank lookup returns at most one row.

### questions
```sql
CREATE TABLE questions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  bank_id         UUID NOT NULL REFERENCES question_banks(id),
  subject_id      UUID NOT NULL REFERENCES easa_subjects(id),
  topic_id        UUID NOT NULL REFERENCES easa_topics(id),
  subtopic_id     UUID REFERENCES easa_subtopics(id) NULL,
  question_number TEXT NULL,                    -- external ID from source QDB (e.g. '688864')
  lo_reference    TEXT NULL,                   -- 'MET 3.2.1'
  question_text   TEXT NOT NULL,
  question_image_url TEXT NULL,
  correct_option_id TEXT NULL,                  -- MC answer key (option id a-d). NULL for non-MC. REVOKE-gated: read via get_question_authoring_fields() (mig 111, #823)
  options         JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{id,text}] — correct field stripped on write by trg_sanitize_question_options (mig 111). MC key moved to correct_option_id column.
  explanation_text TEXT NOT NULL,
  explanation_image_url TEXT NULL,
  difficulty      TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  status          TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'draft')),
  version         INT NOT NULL DEFAULT 1,
  has_calculations BOOLEAN NOT NULL DEFAULT false,  -- admin-tagged: question requires a calculation; drives the quiz-start calc filter (mig 107, #837)
  question_type   TEXT NOT NULL DEFAULT 'multiple_choice'
                    CHECK (question_type IN ('multiple_choice', 'short_answer', 'dialog_fill', 'ordering', 'diagram_label')),  -- ordering added mig 143 (#697 Phase 5); diagram_label added mig 150 (#697 Phase 6)
  canonical_answer TEXT NULL,                  -- short_answer grading key
  accepted_synonyms TEXT[] NOT NULL DEFAULT '{}',  -- short_answer synonyms
  dialog_template TEXT NULL,                   -- dialog_fill raw template with {{n|canonical; syn}} tokens
  blanks_config   JSONB NOT NULL DEFAULT '[]'::jsonb,  -- dialog_fill: [{index, canonical, synonyms}]
  ordering_items  JSONB NOT NULL DEFAULT '[]'::jsonb,  -- ordering: [{id, text}] in CANONICAL order (mig 143); answer key by array order — REVOKE-gated by omission from mig 094 grant (N6); delivered shuffled via get_quiz_questions
  diagram_config  JSONB NULL DEFAULT NULL,     -- diagram_label: {image_ref, zones:[{id,x,y,w,h}], labels:[{id,text}], answer:[{zone_id,label_id}]} (mig 150); answer is the zone->label key — REVOKE-gated by omission from mig 094 grant (N6, mirrors ordering_items); delivered as {image_ref,zones,labels(shuffled)} via get_quiz_questions, answer omitted
  created_by      UUID NOT NULL REFERENCES users(id),
  deleted_at      TIMESTAMPTZ NULL,            -- soft delete = question retired from bank
  deleted_by      UUID REFERENCES users(id) NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- 5-branch type<->column discriminator (mig 143 added the ordering branch, mig 150
  -- added the diagram_label branch; #998 CR made it TOTAL — exact
  -- `ordering_items = '[]'::jsonb` / `diagram_config IS NULL` on every branch that
  -- doesn't own that column + a CASE-wrapped length check on the ordering/diagram_label
  -- branches, so a non-array ordering_items/diagram_config fails cleanly with 23514
  -- instead of raising a raw 22023).
  CONSTRAINT questions_question_type_columns_check CHECK (
    (question_type = 'multiple_choice'
       AND canonical_answer IS NULL
       AND accepted_synonyms = '{}'::TEXT[]
       AND dialog_template IS NULL
       AND jsonb_array_length(blanks_config) = 0
       AND ordering_items = '[]'::jsonb
       AND diagram_config IS NULL)
    OR (question_type = 'short_answer'
       AND canonical_answer IS NOT NULL
       AND dialog_template IS NULL
       AND jsonb_array_length(blanks_config) = 0
       AND ordering_items = '[]'::jsonb
       AND diagram_config IS NULL)
    OR (question_type = 'dialog_fill'
       AND canonical_answer IS NULL
       AND accepted_synonyms = '{}'::TEXT[]
       AND dialog_template IS NOT NULL
       AND jsonb_array_length(blanks_config) > 0
       AND ordering_items = '[]'::jsonb
       AND diagram_config IS NULL)
    OR (question_type = 'ordering'
       AND canonical_answer IS NULL
       AND accepted_synonyms = '{}'::TEXT[]
       AND dialog_template IS NULL
       AND jsonb_array_length(blanks_config) = 0
       AND jsonb_array_length(
             CASE WHEN jsonb_typeof(ordering_items) = 'array' THEN ordering_items ELSE '[]'::jsonb END
           ) >= 2
       AND is_valid_ordering_items(ordering_items)
       AND diagram_config IS NULL)
    OR (question_type = 'diagram_label'
       AND canonical_answer IS NULL
       AND accepted_synonyms = '{}'::TEXT[]
       AND dialog_template IS NULL
       AND jsonb_array_length(blanks_config) = 0
       AND ordering_items = '[]'::jsonb
       AND diagram_config IS NOT NULL
       AND is_valid_diagram_config(diagram_config))
  ),
  CONSTRAINT questions_mc_correct_option_id_check CHECK (
    (question_type = 'multiple_choice')
      = (correct_option_id IS NOT NULL AND correct_option_id IN ('a', 'b', 'c', 'd'))
  )
);
```

RESTRICTIVE SELECT policy `questions_select_not_live_internal_exam` (`TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215001000`, #1397): no rows while the caller has a live internal exam; a live mock or VFR RT exam leaves the table readable. SECURITY DEFINER exam RPCs are unaffected.

**Column-level SELECT gate (mig 094, mig 111):** The answer-key columns are closed to the `authenticated` role (students and admins). The Derive of R-ASSESS-02 (`.claude/skills/security/exam-rules.md`) lists them:
- `canonical_answer`, `accepted_synonyms`, `dialog_template`, `blanks_config` (short-answer & dialog-fill keys, mig 094)
- `correct_option_id` (multiple-choice key, mig 111, #823)
- `ordering_items` (ordering key), `diagram_config` (diagram-label key)

The explanation columns `explanation_text` and `explanation_image_url` are closed to `authenticated` too (mig `20261219000300`). INSERT and UPDATE stay. Clients get them only through functions. Functions that name them: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prosrc ~ 'explanation_(text|image_url)'`.

All grading RPCs run as `postgres` (SECURITY DEFINER owner), which is unaffected. Admin authoring reads go through `get_question_authoring_fields()` RPC (mig 094b / 114, is_admin()-gated). The privilege layer defense mirrors the `quiz_sessions` column-GRANT pattern (mig 20260605000001). A direct `.select('*')` or `.select('correct_option_id, ...')` from an authenticated client returns 42501 (permission denied). Because the gate re-GRANTs an explicit column list, any column added after mig 094 must be granted to `authenticated` separately or SECURITY INVOKER readers fail with 42501 — `has_calculations` (mig 107) adds `GRANT SELECT (has_calculations) ON questions TO authenticated` so the SECURITY INVOKER `_filtered_question_pool` can read it (#837). Migration 109 does NOT add `correct_option_id` to the grant list, so it remains privileged.

**dialog_fill delimiter guard (mig 125, #951):** Two CHECK constraints reject `dialog_fill` rows whose answer values carry the token delimiters `{ } | ;` (the structural delimiters of the `{{n|canonical;syn1;syn2}}` grammar — a value cannot represent them):
- `questions_dialog_fill_template_wellformed` — after `regexp_replace` strips every well-formed `{{n|value}}` token from `dialog_template` (value region `[^{}|]*`), no stray brace may remain. This is the **student-leak guard**: a `}`/`|` inside a token value would otherwise break the server-side strip regex in `get_quiz_questions` / `get_vfr_rt_exam_questions` and leave a partial answer key in the student-facing template. It is a **superset of the hardened strip's residue** — any value the strip cannot fully clean is rejected at INSERT, so the CHECK and the strip are co-dependent (R-ASSESS-02).
- `questions_dialog_fill_blanks_delimiter_free` — every `blanks_config` canonical/synonym is delimiter-free, enforced via the `IMMUTABLE PARALLEL SAFE` helper `dialog_fill_blanks_delimiter_free(jsonb)`. This is an authoring-hygiene / consistency invariant (keeps template tokens and `blanks_config` delimiter-free in lockstep), NOT a direct leak path — `blanks_safe` is index-only, so `blanks_config` values never reach students.

**ordering shape guard (mig 143, #998; ids/whitespace hardened mig 20260928000100, #1045):** The `is_valid_ordering_items()` CHECK validates that `ordering_items` conforms to its structural contract (a JSONB array where each element is an object whose keys are **exactly** `{id, text}`, both JSON **strings**, with all `id`s distinct). The length-only check (`jsonb_array_length(ordering_items) >= 2`) alone was insufficient — a row with duplicate item ids, blank/whitespace id or text, or a non-string id/text (e.g. a numeric `id` that `->>` would coerce to text) would satisfy length but be un-renderable and un-gradable. It also rejects any item carrying **extra keys** beyond `{id, text}` (e.g. `correct`, `position`, `correct_order`) via `CASE WHEN jsonb_typeof(e) = 'object' THEN (e - 'id' - 'text') <> '{}'::jsonb ELSE false END` — the canonical array order IS the answer key, so an item must not smuggle answer-bearing metadata into the answer-key column (#998 CR). The CASE guard keeps the delete-key operator off scalar elements so the function stays TOTAL (clean 23514, never a 22023 abort). The string-type clauses use `jsonb_typeof(e->'id') IS DISTINCT FROM 'string'` (not `<> 'string'`) so a **missing** `id`/`text` key — whose `jsonb_typeof` is NULL — is also rejected. The `IMMUTABLE PARALLEL SAFE` helper function rejects malformed items at INSERT with a clean `23514 CHECK violation`, preventing render/grade failures downstream. CASE-wrapped like `dialog_fill_blanks_delimiter_free` to return `false` (not throw) on non-array input.

**Derived item ids (R-ASSESS-03, #1045):** `id` must equal `ordering_item_id(text)` — `'o1' || left(encode(sha256(convert_to(lower(btrim(regexp_replace(text, '[<ws>]+', ' ', 'g')) COLLATE "und-x-icu"), 'UTF8')), 'hex'), 8)`, where `<ws>` is JS's `\s` set spelled out (incl. NBSP, U+3000, U+2028/9, BOM U+FEFF), the same normalize-then-hash contract as `apps/web/scripts/content-ids.ts` `deriveContentId('o', [text])`. `ordering_item_id` is `IMMUTABLE` (required for CHECK use) and calls the STABLE `convert_to`; see the migration header. **Text must also be non-blank under `!~ '[^<ws>]'`** (rejects any string with no character outside `<ws>`, e.g. tab/newline-only).

**diagram_label shape guard (mig 150, #697 Phase 6):** The `is_valid_diagram_config()` CHECK (`IMMUTABLE PARALLEL SAFE`, same TOTAL/CASE-guarded-cast discipline as `is_valid_ordering_items`) validates `diagram_config = {image_ref, zones, labels, answer}`: `image_ref` a non-whitespace string; `zones`/`labels`/`answer` each arrays (CASE-wrapped to `'[]'` before `jsonb_array_elements` so a non-array degrades to 0 rows, never a 22023 abort); every zone `{id: non-blank string, x/y/w/h: number in [0,1]}` (each numeric cast CASE-guarded on `jsonb_typeof(...) = 'number'` first — Postgres does not guarantee OR-chain short-circuit, so the cast must be inside its own CASE, not after an `OR`), zone ids distinct, **at least one zone and at most 50 zones** (MAX_ZONES = 50, mirrors `apps/web/app/app/quiz/actions/diagram-validation.ts`); every label `{id: non-blank string, text: non-blank string}`, label ids distinct, **at least one label and at most 60 labels** (MAX_LABELS = 60, mirrors `apps/web/app/app/quiz/actions/diagram-validation.ts` for DB/client parity); every answer entry `{zone_id, label_id}` both non-blank strings referencing a real zone/label; **answer covers every zone EXACTLY once** (`answer` count = zone count AND distinct `answer.zone_id` count = zone count, which combined with the referential + distinctness guards forms a bijection zones → answer entries), and each `label_id` appears at most once (a one-to-one, *injective* zone→label assignment — NOT a full zone↔label bijection, since distractor labels may be unused; a repeated label would be unwinnable under consume-on-place). Labels MAY be unused (distractors are allowed by design — Decision 52); there is no requirement that every label appears in `answer`. **Reject unknown top-level keys:** the config shape is strictly `{image_ref, zones, labels, answer}` — any stray key (e.g., `answer_key`) is rejected by the CHECK (defence in depth, since `get_quiz_questions` re-projects on delivery). **Derived ids (R-ASSESS-03, mig 20261106000100, #1215):** label `id` must equal `'l1' || substr(ordering_item_id(text), 3)`; zone `id` must equal `'z1' || substr(ordering_item_id(image_ref || ' ' || j), 3)` for a canonical index `j` in 0..49, and zones must ascend in `j` (a subset is allowed). Byte-equal to `apps/web/scripts/diagram-content.ts` `deriveLabelId` / `deriveZoneId`. `image_ref` and label `text` must contain a non-whitespace character (the `ordering_item_id` whitespace set). Ids therefore carry no pairing information, so the answer-stripped delivery (mig 152) cannot leak the answer by sorting ids. The validator stays TOTAL (false, never an exception).

**Indexes:** Partial index on `(question_type, subject_id)` WHERE `deleted_at IS NULL AND status = 'active'` supports VFR RT part-based sampling (mig 094).

-- Note: status='archived' is replaced by deleted_at IS NOT NULL

### courses

Global reference table (mig `20261027000100`, #1635). Not org-scoped, no `deleted_at`. Seeded: `PPL_A` "PPL(A)", `VFR_RT` "VFR RT", `ATPL_A` "ATPL(A)" (fixed UUIDs).

```sql
CREATE TABLE courses (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code       TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_]+$'),
  name       TEXT NOT NULL,
  short      TEXT NOT NULL,
  sort_order INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

**RLS (ENABLED + FORCED):** `courses_select` `FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL)`. No INSERT/UPDATE/DELETE policy.
**GRANTs to `authenticated`:** `SELECT` only.
**Subjects:** `easa_subjects.course_id` (NOT NULL, default PPL_A) assigns each subject to one course (e.g. `RT` → `VFR_RT`; `100` (Knowledge, Skills and Attitudes, mig `20261028001200`, #1639) → `ATPL_A`); derive the full map: `SELECT s.code, c.code FROM easa_subjects s JOIN courses c ON c.id = s.course_id`.

### course_enrolments

Org-scoped user ↔ course enrolments (any role) (mig `20261027000100`, #1635). Written only by `set_user_enrolments`.

```sql
CREATE TABLE course_enrolments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id       UUID NOT NULL REFERENCES courses(id),
  enrolled_by     UUID NULL REFERENCES users(id) ON DELETE SET NULL,  -- NULL = backfill
  enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID NULL REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX course_enrolments_active_uniq
  ON course_enrolments(user_id, course_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_course_enrolments_course_id ON course_enrolments(course_id);
CREATE INDEX idx_course_enrolments_organization_id ON course_enrolments(organization_id);
```

`ON DELETE CASCADE` / `SET NULL` fire only on test-teardown hard deletes (R-REC-05).

**RLS (ENABLED + FORCED):**
- SELECT (own): policy `user_read_own_enrolments`, `user_id = (SELECT auth.uid()) AND deleted_at IS NULL`
- SELECT (admin): `(SELECT is_admin())` AND `organization_id` = caller's org (same shape as `admin_read_org_codes`) AND `deleted_at IS NULL`
- RESTRICTIVE SELECT: `(SELECT private.is_active_user())`
- No INSERT/UPDATE/DELETE policy.

**GRANTs to `authenticated`:** `SELECT` only.

**Helper:** `private.accessible_subject_ids() RETURNS SETOF uuid` (mig `20261028000100`, #1637) — `sql STABLE SECURITY DEFINER SET search_path = public, pg_temp`; EXECUTE `authenticated` only (revoked from PUBLIC, `anon`). Active admin/instructor: every subject. Active other caller: subjects whose `course_id` has a live enrolment. NULL uid or deactivated caller: empty. Soft-deleted subjects are included (no `deleted_at` predicate on `easa_subjects`; `docs/security.md` §15 (d)(iv)).

**Backfill:** every `users.role = 'student'` row (soft-deleted included) has one active enrolment in `PPL_A` and `VFR_RT`; `enrolled_by` NULL. Admins and instructors: none (enrolment is independent of role; an admin can enrol any active user of the org).

### student_groups

Org-scoped named groups of students (mig `20261115000100`, #1776). Written only by `create_student_group`, `update_student_group`, `delete_student_group`. `description` is not column-granted to `authenticated`; same-org admins read it via `get_student_groups_with_counts` and in `student_group.updated` audit metadata (`audit_read_admins`).

```sql
CREATE TABLE student_groups (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            TEXT NOT NULL CHECK (name !~ '^\s' AND name !~ '\s$' AND char_length(name) BETWEEN 1 AND 80),
  description     TEXT NULL CHECK (description IS NULL OR char_length(description) <= 500),
  created_by      UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX student_groups_active_name_uniq
  ON student_groups(organization_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX idx_student_groups_organization_id ON student_groups(organization_id);
```

`ON DELETE CASCADE` / `SET NULL` fire only on test-teardown hard deletes (R-REC-05).

**RLS (ENABLED + FORCED):**
- SELECT (admin): `admin_read_org_student_groups`, `(SELECT is_admin())` AND `organization_id` = caller's org AND `deleted_at IS NULL`
- SELECT (own): `user_read_own_student_groups`, active group with an active `student_group_members` row for `auth.uid()` (GDPR self-export)
- RESTRICTIVE SELECT: `student_groups_select_active_caller`, `(SELECT private.is_active_user())`
- No INSERT/UPDATE/DELETE policy. Instructors read nothing.

**GRANTs to `authenticated`:** `REVOKE ALL … FROM PUBLIC, anon, authenticated`, then `SELECT (id, organization_id, name, created_at, updated_at, deleted_at)` only. `description`, `created_by`, `deleted_by` are not selectable by `authenticated`.

### student_group_members

Group ↔ student memberships (mig `20261115000100`, #1776). Written only by `add_student_group_members`, `remove_student_group_members`, `delete_student_group`. Composite FK `(group_id, organization_id)` → `student_groups(id, organization_id)` ON DELETE CASCADE keeps a member's org equal to its group's org.

```sql
CREATE TABLE student_group_members (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  group_id        UUID NOT NULL,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by        UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (group_id, organization_id) REFERENCES student_groups(id, organization_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX student_group_members_active_uniq
  ON student_group_members(group_id, user_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_student_group_members_group_id ON student_group_members(group_id);
CREATE INDEX idx_student_group_members_user_id ON student_group_members(user_id);
CREATE INDEX idx_student_group_members_organization_id ON student_group_members(organization_id);
```

`ON DELETE CASCADE` / `SET NULL` fire only on test-teardown hard deletes (R-REC-05).

**RLS (ENABLED + FORCED):**
- SELECT (admin): `admin_read_org_student_group_members`, `(SELECT is_admin())` AND `organization_id` = caller's org AND `deleted_at IS NULL`
- SELECT (own): `user_read_own_student_group_members`, `user_id = (SELECT auth.uid()) AND deleted_at IS NULL`
- RESTRICTIVE SELECT: `student_group_members_select_active_caller`, `(SELECT private.is_active_user())`
- No INSERT/UPDATE/DELETE policy.

**GRANTs to `authenticated`:** `SELECT` only.

**GDPR export (R-PRIV-03):** key `student_group_memberships` (`collect-user-data-queries.ts` `fetchStudentGroupMemberships`): `group_id, group_name, added_at, added_by, deleted_at, deleted_by`; admin export includes removed rows.

### exam_sittings

Scheduled invigilated sittings (migs `20261116000100`, provisional; #1777). Product code writes only through the sitting RPCs (`create_exam_sitting`, `update_exam_sitting`, `start_exam_sitting`, `close_exam_sitting`, `cancel_exam_sitting` and the lazy-close core); the service-role e2e seed and marker helpers (test teardown note below) write directly. Cancel is a soft delete (`deleted_at`/`deleted_by`); product code never hard-deletes rows and they are kept at least 3 years after training completion (ORA.ATO.120; R-REC-04).

```sql
CREATE TABLE exam_sittings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      UUID NOT NULL REFERENCES organizations(id),
  scheduled_at         TIMESTAMPTZ NOT NULL,
  mode                 TEXT NOT NULL CHECK (mode IN ('remote', 'in_person')),
  invigilator_id       UUID NOT NULL REFERENCES users(id),
  permitted_materials  TEXT NULL CHECK (permitted_materials IS NULL OR char_length(permitted_materials) BETWEEN 1 AND 1000), -- no app code sends or reads it (Decision 260); e2e/red-team marker; `list_my_active_internal_exam_codes` returns it
  started_at           TIMESTAMPTZ NULL,
  started_by           UUID NULL REFERENCES users(id),
  closed_at            TIMESTAMPTZ NULL,
  closed_by            UUID NULL REFERENCES users(id),
  ended_automatically  BOOLEAN NOT NULL DEFAULT false,
  created_by           UUID NOT NULL REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at           TIMESTAMPTZ NULL,
  deleted_by           UUID NULL REFERENCES users(id),
  status               TEXT GENERATED ALWAYS AS (
    CASE WHEN deleted_at IS NOT NULL THEN 'cancelled' WHEN closed_at IS NOT NULL THEN 'closed'
         WHEN started_at IS NOT NULL THEN 'open' ELSE 'scheduled' END) STORED,
  UNIQUE (id, organization_id)
);
CREATE INDEX idx_exam_sittings_org_scheduled ON exam_sittings(organization_id, scheduled_at DESC);
CREATE INDEX idx_exam_sittings_invigilator ON exam_sittings(invigilator_id) WHERE deleted_at IS NULL;
```

Test teardown (R-REC-05; `apps/web/e2e/helpers/exam-sitting-cleanup.ts`) soft-deletes the unclosed marked `E2E-SIT-` sittings with no live entries or candidates, and hard-deletes the `E2E-SIT-SEED-` sittings — those `seedSitting` builds and any a spec stamps with `markE2eSitting(id, 'seeded')`, a sitting created through the admin UI included — with their codes, entries, candidates, incidents (`exam_sitting_incidents`), the notes (`exam_attempt_notes`) of the sessions and users involved, enrolments, the sessions those codes consumed together with the ones keyed to the seeded `student_id`, the codes consuming those sessions, and the users matching the seed email prefix (a fixture student's session is ended and soft-deleted instead), and the `E2E-GRP-SIT-` groups with their members; never in product code. `apps/web/e2e/helpers/exam-config-cleanup.ts` hard-deletes the `exam_configs` rows it created in the same run (tracked in process memory, no DB marker); never in product code. `apps/web/e2e/helpers/exam-sitting-flow-subject.ts` `cleanupFlowSubject` removes the sitting flow spec's marked subject (`E2E-` code, name `E2E Flow Subject`): config hard-deleted (distributions cascade), questions (`E2E-FLOW-` numbers), topic, subtopic and subject soft-deleted.

CHECKs: started, closed and deleted pairs (`*_at` NULL iff `*_by` NULL); `closed_at IS NOT NULL ⇒ started_at IS NOT NULL`; not both closed and deleted; `ended_automatically ⇒ closed_at IS NOT NULL OR deleted_at IS NOT NULL`. `status` is generated; transitions are one-way and Closed is final.

**RLS (ENABLED + FORCED):**
- SELECT (admin): `admin_read_org_exam_sittings`, `(SELECT is_admin())` AND `organization_id` = caller's org. No `deleted_at` filter: cancelled sittings are listable; every admin query states its scope.
- RESTRICTIVE SELECT: `exam_sittings_select_active_caller`, `(SELECT private.is_active_user())`
- No INSERT/UPDATE/DELETE policy.

**GRANTs to `authenticated`:** `REVOKE ALL … FROM PUBLIC, anon, authenticated`, then `SELECT (id, organization_id, scheduled_at, mode, invigilator_id, permitted_materials, status, started_at, closed_at, created_at, updated_at, deleted_at, ended_automatically)`. No `*_by` column is selectable.

### exam_sitting_candidates

Explicit candidate snapshot of a sitting (same migration, #1777). Written only by `add_exam_sitting_candidates`, `remove_exam_sitting_candidates`. Group expansion is server-side at add time. Removal is a soft delete; a candidate with an attempt cannot be removed. Product code never hard-deletes (test teardown exception: §2 `exam_sittings`); retention as `exam_sittings`.

```sql
CREATE TABLE exam_sitting_candidates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  sitting_id      UUID NOT NULL,
  user_id         UUID NOT NULL REFERENCES users(id),
  added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID NULL REFERENCES users(id),
  FOREIGN KEY (sitting_id, organization_id) REFERENCES exam_sittings(id, organization_id)
);
CREATE UNIQUE INDEX exam_sitting_candidates_live_uniq ON exam_sitting_candidates(sitting_id, user_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_candidates_user ON exam_sitting_candidates(user_id);
```

**RLS (ENABLED + FORCED):**
- SELECT (admin): `admin_read_org_exam_sitting_candidates`, admin AND org AND `deleted_at IS NULL`
- SELECT (own): `user_read_own_exam_sitting_candidates`, `user_id = (SELECT auth.uid()) AND deleted_at IS NULL`
- RESTRICTIVE SELECT: `exam_sitting_candidates_select_active_caller`, `(SELECT private.is_active_user())`
- No INSERT/UPDATE/DELETE policy.

**GRANTs to `authenticated`:** `SELECT (id, organization_id, sitting_id, user_id, added_at, deleted_at)` only.

**GDPR export (R-PRIV-03):** key `exam_sitting_candidacies` (`fetchExamSittingCandidacies`): `id, sitting_id, sitting_scheduled_at, sitting_mode, sitting_status, added_at, deleted_at`; `sitting_status` is the stored `exam_sittings.status` (`scheduled|open|closed|cancelled`); a day-ended sitting the lazy close has not reached still reads `scheduled`/`open`; date/mode/status are `null` in the student self-export (no student SELECT policy on `exam_sittings`) (#1845); self-export returns live rows only (own-row policies filter `deleted_at IS NULL`); admin export also returns removed rows and resolves date/mode/status regardless of the sitting's `deleted_at`.

### exam_sitting_entries

One row per (candidate, subject) in a sitting (same migration, #1777). Inserted only by `private.add_sitting_entries_core` (called by `add_exam_sitting_entries`, migs `20261117000300` / `20261117000400`); soft-deleted by `remove_exam_sitting_candidates`, `remove_exam_sitting_entries` and the prune helper. Soft delete; product code never hard-deletes (test teardown exception: §2 `exam_sittings`); retention as `exam_sittings`.

```sql
CREATE TABLE exam_sitting_entries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  sitting_id      UUID NOT NULL,
  user_id         UUID NOT NULL REFERENCES users(id),
  subject_id      UUID NOT NULL REFERENCES easa_subjects(id),
  added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ NULL,
  deleted_by      UUID NULL REFERENCES users(id),
  id_checked_at   TIMESTAMPTZ NULL,
  id_checked_by   UUID NULL,  -- CONSTRAINT exam_sitting_entries_id_checked_by_fkey REFERENCES users(id)
  admitted_at     TIMESTAMPTZ NULL,
  admitted_by     UUID NULL,  -- CONSTRAINT exam_sitting_entries_admitted_by_fkey REFERENCES users(id)
  FOREIGN KEY (sitting_id, organization_id) REFERENCES exam_sittings(id, organization_id),
  UNIQUE (id, organization_id, subject_id, user_id),
  CONSTRAINT exam_sitting_entries_id_checked_pair_chk CHECK ((id_checked_at IS NULL) = (id_checked_by IS NULL)),
  CONSTRAINT exam_sitting_entries_admitted_pair_chk CHECK ((admitted_at IS NULL) = (admitted_by IS NULL)),
  CONSTRAINT exam_sitting_entries_admitted_requires_id_check_chk CHECK (admitted_at IS NULL OR id_checked_at IS NOT NULL)
);
CREATE UNIQUE INDEX exam_sitting_entries_live_uniq ON exam_sitting_entries(sitting_id, user_id, subject_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_entries_sitting ON exam_sitting_entries(sitting_id);
CREATE INDEX idx_exam_sitting_entries_user ON exam_sitting_entries(user_id);
CREATE INDEX idx_exam_sitting_entries_org_subject ON exam_sitting_entries(organization_id, subject_id);
```

**RLS (ENABLED + FORCED):** same shape as `exam_sitting_candidates`: `admin_read_org_exam_sitting_entries` (admin + org + `deleted_at IS NULL`), `user_read_own_exam_sitting_entries`, RESTRICTIVE `exam_sitting_entries_select_active_caller`. No write policy.

**GRANTs to `authenticated`:** `SELECT (id, organization_id, sitting_id, user_id, subject_id, added_at, deleted_at, id_checked_at, admitted_at)` only (last two: mig `20261129000300`); `id_checked_by`/`admitted_by` have no SELECT grant and no RPC returns them (staff read the timestamps via `list_invigilation_roster`, students the flag via `list_my_active_internal_exam_codes.admitted`).

**GDPR export (R-PRIV-03):** key `exam_sitting_entries` (`fetchExamSittingEntries`): `id, sitting_id, subject_id, added_at, deleted_at, id_checked_at, admitted_at`; carries no sitting date/mode, join on `sitting_id` to `exam_sitting_candidacies`; self-export returns live rows only (own-row policies filter `deleted_at IS NULL`); admin export also returns removed rows; `id_checked_by`, `admitted_by` not exported (not selected by `fetchExamSittingEntries`).

### exam_attempt_notes

Invigilator note on an attempt (mig `20261130000300`, #1778). Editable in place by the author or an org admin: an edit overwrites `note` (old wording not kept) and sets `edited_at`/`edited_by`; delete sets `deleted_at`/`deleted_by`. INSERT/UPDATE only through `add_attempt_note`, `edit_attempt_note`, `delete_attempt_note`; ENABLE + FORCE RLS, no policy, no `authenticated`/`anon`/PUBLIC privilege. Soft-deleted rows kept (ORA.ATO.120; R-REC-04); live view = `deleted_at IS NULL`. Who reads it: R-PRIV-05, `.claude/skills/security/privacy-rules.md`.

Admin export only (R-PRIV-04; `exportStudentData`, org-scoped, soft-deleted rows included): key `exam_attempt_notes` (rows about the subject: `id, session_id, author_id, note, created_at, edited_at, deleted_at`), key `exam_attempt_notes_authored` (rows the subject wrote: `id, session_id, created_at, edited_at, deleted_at`, no text, no `student_id`; Art. 15(4)). Student self-export: none (Decision 283).

```sql
CREATE TABLE exam_attempt_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  session_id UUID NOT NULL REFERENCES quiz_sessions(id),
  student_id UUID NOT NULL REFERENCES users(id),
  author_id UUID NOT NULL REFERENCES users(id),
  note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 1000 AND note = btrim(note, E' \t\r\n\f\v')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_by UUID NULL REFERENCES users(id), edited_at TIMESTAMPTZ NULL,   -- pair CHECK exam_attempt_notes_edited_pair
  deleted_by UUID NULL REFERENCES users(id), deleted_at TIMESTAMPTZ NULL  -- pair CHECK exam_attempt_notes_deleted_pair
);
CREATE INDEX idx_exam_attempt_notes_session ON exam_attempt_notes(session_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_attempt_notes_student ON exam_attempt_notes(student_id);
```

### exam_sitting_incidents

Sitting incident log (mig `20261130000300`, #1778). RLS and retention as `exam_attempt_notes`. Editable in place by the author or an org admin: an edit overwrites `category` and `incident_text` (old wording not kept) and sets `edited_at`/`edited_by`; delete sets `deleted_at`/`deleted_by`. Writers: `add_sitting_incident` (mig `20261130000300`), `edit_sitting_incident`, `delete_sitting_incident` (mig `20261130000400`); reader: `list_sitting_incidents`. `category` in `disturbance`, `technical`, `suspected_misconduct`, `other`.

Admin export only (R-PRIV-04): key `exam_sitting_incidents` for the author (`id, sitting_id, category, created_at, edited_at, deleted_at`, no `incident_text`; Art. 15(4)), soft-deleted rows included. Not in any self-export.

```sql
CREATE TABLE exam_sitting_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  sitting_id UUID NOT NULL,  -- FOREIGN KEY (sitting_id, organization_id) REFERENCES exam_sittings(id, organization_id)
  category TEXT NOT NULL CHECK (category IN ('disturbance','technical','suspected_misconduct','other')),
  incident_text TEXT NOT NULL CHECK (char_length(incident_text) BETWEEN 1 AND 1000 AND incident_text = btrim(incident_text, E' \t\r\n\f\v')),
  author_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_by UUID NULL REFERENCES users(id), edited_at TIMESTAMPTZ NULL,
  deleted_by UUID NULL REFERENCES users(id), deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX idx_exam_sitting_incidents_sitting ON exam_sitting_incidents(sitting_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_incidents_author ON exam_sitting_incidents(author_id);
```

### quiz_sessions

Who changes an attempt: R-ASSESS-07; voids: R-ASSESS-08; deadline: R-ASSESS-09, `.claude/skills/security/exam-rules.md`.

**Guard triggers:** `trg_quiz_sessions_enforce_enrolment` BEFORE INSERT and `trg_quiz_sessions_enforce_enrolment_revive` BEFORE UPDATE OF `deleted_at` WHEN NOT NULL → NULL (`resume_saved_quiz` or a direct UPDATE) ON `quiz_sessions` (mig `20261028000200`; shared `quiz_sessions_enforce_enrolment()`, SECURITY INVOKER) raises `not_enrolled` when `subject_id` or any `config.question_ids` question is outside the helper's set; no-op when `auth.uid()` IS NULL. `start_exam_session`, `start_discovery`, `start_vfr_rt_exam_session`, `start_quiz_session` (on `p_subject_id`) and `start_internal_exam_session` (on the code's subject, after the code checks) raise `not_enrolled` before any subject-scoped read or side effect (migs `20261028000700`–`20261028001100`); a NULL subject falls through unless the caller has no accessible subject (`NULL NOT IN` an empty set is TRUE). `start_quiz_session` counts a question outside the caller's enrolment as missing (`invalid_question_ids`, mig `20261028001100`).

RESTRICTIVE SELECT policy `quiz_sessions_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

`config.question_ids` is read by `getActiveExamSession` (RLS-scoped Server Action, no SECURITY DEFINER)
to populate the handoff payload for cold-start exam resume. See Decision 36 in `docs/decisions.md`.

```sql
CREATE TABLE quiz_sessions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations(id),
  student_id       UUID NOT NULL REFERENCES users(id),
  mode             TEXT NOT NULL CHECK (mode IN ('smart_review', 'quick_quiz', 'mock_exam', 'internal_exam', 'vfr_rt_exam', 'discovery')),
  -- 'discovery' added in mig 136 (#1011) — Discovery/Study Mode is now a real ephemeral session row.
  -- Creation paths (enforced by the RPCs, not the table CHECK):
  --   start_quiz_session            → 'smart_review' | 'quick_quiz' (whitelist; mig 081 rejects exam modes)
  --   start_exam_session            → 'mock_exam'                   (mig 040)
  --   start_internal_exam_session   → 'internal_exam'               (mig 058)
  --   start_vfr_rt_exam_session     → 'vfr_rt_exam'                 (mig 099)
  --   start_discovery               → 'discovery'                   (mig `20261020000100`, #1548; ephemeral, non-resumable, nothing-scored)
  subject_id       UUID REFERENCES easa_subjects(id) NULL,  -- NULL for smart_review
  topic_id         UUID REFERENCES easa_topics(id) NULL,
  config           JSONB NOT NULL DEFAULT '{}',             -- question IDs locked at start; may carry parts {p1_end,p2_end,p3_end} for vfr_rt_exam
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at         TIMESTAMPTZ NULL,
  total_questions  INT NOT NULL DEFAULT 0,
  correct_count    INT NOT NULL DEFAULT 0,
  score_percentage NUMERIC(5,2) NULL,
  time_limit_seconds INT NULL,          -- exam countdown duration (NULL for study mode)
  passed           BOOLEAN NULL,        -- score >= pass_mark (NULL for study/incomplete)
  voided_at        TIMESTAMPTZ NULL,    -- admin void of a live internal_exam attempt (mig 20261128000100), end_internal_attempt, or end_finished_attempt_misconduct (mig 20261130000900); CHECK quiz_sessions_voided_internal_exam: mode = 'internal_exam' AND ended_at IS NOT NULL AND score_percentage IS NULL AND passed IS NULL; no authenticated UPDATE grant
  end_reason       TEXT NULL,           -- misconduct | technical (mig 20261130000600); CHECK quiz_sessions_end_reason_chk, quiz_sessions_end_reason_voided_chk (requires voided_at), validated by mig `20261130000610`; no UPDATE grant, written only by end_internal_attempt and end_finished_attempt_misconduct
  end_actor        TEXT NULL,           -- admin | invigilator, by the caller's role (mig 20261130000890); CHECKs quiz_sessions_end_actor_chk, quiz_sessions_end_actor_reason_chk (NULL iff end_reason NULL); no UPDATE grant
  end_reason_text  TEXT NULL,           -- 1..500, btrim'd, NULL iff end_reason NULL (quiz_sessions_end_reason_text_chk); readable by the owning student (own row, RLS), admins (RLS; list_exam_sitting_roster definer RPC) and the sitting's invigilator (definer RPCs)
  declaration_version      TEXT NULL,  -- CONSTRAINT quiz_sessions_declaration_version_len: NULL or char_length BETWEEN 1 AND 40, validated in mig 20261129000415  -- mig 20261129000400, #1778
  declaration_accepted_at  TIMESTAMPTZ NULL,  -- mig 20261129000400, #1778
  extra_seconds    INT NOT NULL DEFAULT 0,  -- mig 20261130000100, #1778; written by `extend_internal_attempt`; CONSTRAINT quiz_sessions_extra_seconds_range: BETWEEN 0 AND 1800; CONSTRAINT quiz_sessions_extra_seconds_internal_chk: extra_seconds = 0 OR mode = 'internal_exam'; both validated in mig 20261130000110
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at       TIMESTAMPTZ NULL,    -- added in migration 023 for discarded sessions
  -- Cross-device resume (#1026, mig 20261002000200):
  current_index       INT NOT NULL DEFAULT 0 CHECK (current_index >= 0),
  pinned_question_ids UUID[] NOT NULL DEFAULT '{}',
  active_device_id    UUID NULL,        -- device that owns writes; NULL = unclaimed
  -- Saved for later (#1026 PR 1b, mig 20261003000100):
  saved_at            TIMESTAMPTZ NULL  -- set together with deleted_at by save_quiz_for_later; NULL = not saved
  -- No updated_at: only ended_at is set once, on completion
);
```

`current_index`, `pinned_question_ids`, `active_device_id`: no column UPDATE grant on `quiz_sessions` covers them (20260605000001) — written only by `save_quiz_position` / `claim_quiz_session`.

**Saved for later (migration `20261003000100`, #1026 PR 1b):** a saved quiz is the same `quiz_sessions` row, soft-deleted (`deleted_at` set) with `saved_at` set. `saved_at` has no column UPDATE grant — written only by `save_quiz_for_later` / `resume_saved_quiz` / `discard_saved_quiz`. Constraints:
- `CHECK (saved_at IS NULL OR deleted_at IS NOT NULL)` — keeps a saved row soft-deleted for every writer.
- `CHECK (saved_at IS NULL OR (mode IN ('quick_quiz','smart_review') AND ended_at IS NULL))` — practice modes, unended rows only.
- Partial index `idx_quiz_sessions_saved ON quiz_sessions(student_id) WHERE saved_at IS NOT NULL`.

Cap: 20 saved sessions per student, enforced in `save_quiz_for_later`. Separate from the 20-draft `quiz_drafts` cap (trigger `check_draft_limit`). Since #1026 PR 3 the app writes no new `quiz_drafts` rows; existing ones resume into a new session and are deleted. Since #1463 (mig `20261004000500`) `authenticated` holds no INSERT/UPDATE grant on `quiz_drafts`.

**No student INSERT (migration `20261002000900`, red-team GK/GL, #1026):** policy `students_insert_sessions` is dropped and `INSERT` is revoked from `authenticated`. Rows are created only by the SECURITY DEFINER start RPCs. Student policies left: `students_select_sessions`, `students_update_sessions`. `students_update_sessions` reaches live rows only: `USING (student_id = (select auth.uid()) AND ended_at IS NULL AND deleted_at IS NULL)` (migration `20261003000400`, red-team GP) — a student cannot revive a discarded or saved session. Since mig `20261015000100` its `USING` also requires `mode NOT IN ('internal_exam', 'vfr_rt_exam')` (the `NON_DISCARDABLE_MODES` set in `_discard-guard.ts`; red-team IE) and `EXISTS (SELECT 1 FROM users u WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL)`.

**Single-active-session invariant (mig 136, #1011 — Decision 49):** R-ASSESS-06, enforced by a global partial unique index:

```sql
CREATE UNIQUE INDEX uq_one_active_session_per_student
  ON quiz_sessions (student_id)
  WHERE ended_at IS NULL AND deleted_at IS NULL;
```

This subsumes the three per-mode partial indexes (`uq_active_exam_session` mig 088, `uq_internal_exam_session_active` mig 069, `uq_vfr_rt_exam_session_active` mig 096), which are **retained** so the per-RPC `unique_violation` handlers keep their mode-specific friendly messages. Each start RPC (`start_exam_session` mig 138, `start_internal_exam_session` mig 139, `start_vfr_rt_exam_session` mig 140, `start_quiz_session` mig 141, `start_discovery` mig `20261020000100`, after a non-empty draw) additionally pre-checks and raises `another_session_active` when an other-mode active session exists (the index is the race backstop). Rationale: an answer-revealing Discovery/practice session cannot coexist with a graded exam on the shared MC pool (answer-key oracle, #1011). Mig 136 also widened the mode CHECK to add `'discovery'` and ran a one-time dedup of pre-existing multi-active rows so the index could build.

### exam_configs

Rule: R-ASSESS-12, `.claude/skills/security/exam-rules.md`.

```sql
-- Per-subject exam configuration. One config per org+subject.
CREATE TABLE exam_configs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES organizations(id),
  subject_id        UUID NOT NULL REFERENCES easa_subjects(id),
  enabled           BOOLEAN NOT NULL DEFAULT false,
  total_questions   INT NOT NULL CHECK (total_questions > 0),
  time_limit_seconds INT NOT NULL CHECK (time_limit_seconds > 0),
  pass_mark         INT NOT NULL CHECK (pass_mark > 0 AND pass_mark <= 100),
  parts_config      JSONB NOT NULL DEFAULT '{}'::jsonb,  -- VFR RT: {part1: {topic_code, count}, part2: {topic_code, count}, part3: {topic_code}}
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ NULL
);
-- Partial unique index (replaces full UNIQUE constraint; soft-deleted rows excluded):
CREATE UNIQUE INDEX uq_exam_configs_org_subject_active
  ON exam_configs (organization_id, subject_id) WHERE deleted_at IS NULL;
-- RLS: admin full CRUD, students read-only (enabled + non-deleted only)
```

**Enrolment visibility (mig `20261028000600`, #1637):** RESTRICTIVE SELECT `exam_configs_select_enrolled` `TO authenticated` — `subject_id IN (SELECT private.accessible_subject_ids())`; students read configs of enrolled-course subjects only, admin/instructor all (Decision 167).

**`parts_config` column (mig 098):** Optional per-part composition object for VFR RT exams. Structure: `{ "part1": { "topic_code": "P1_ACRONYMS", "count": 8 }, "part2": { "topic_code": "P2_DIALOG", "count": 9 }, "part3": { "topic_code": "P3_MC" } }`. Empty object `{}` = RPC defaults (8 / 9 / P3_MC). Part 3 size is 2 × the subtopics under its topic; `part3.count` is not read (migration `20260929000200`). Post-deploy seed step only — no auto-migration.seed (see mig 098 comments).

**Reactivation-block trigger (mig 089, #755):** A `BEFORE UPDATE` trigger `trg_block_exam_config_reactivation` raises `'exam_config reactivation must go through upsert_exam_config'` when `OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL` (unconditional — no role exemption). This blocks any direct `UPDATE exam_configs SET deleted_at = NULL` outside of `upsert_exam_config`, the only sanctioned reactivation path. The trigger never fires during `upsert_exam_config` because that RPC's UPDATE branch does not write `deleted_at` at all (it touches only `enabled/total_questions/time_limit_seconds/pass_mark/updated_at`, or inserts a fresh row) — not because of any role exemption; a future reactivation RPC would need an explicit exemption added here. The data-integrity invariant (≤1 active config per org+subject) was always enforced by `uq_exam_configs_org_subject_active`; this trigger additionally enforces that reactivation flows through the RPC's controlled path. Closes security.md §11 AJ (was GAP/LOW, now ENFORCED).

### exam_config_distributions
```sql
-- Question count per topic/subtopic for exam random selection.
-- Ephemeral: hard DELETE is intentional (same precedent as quiz_drafts).
-- Distributions are replaced atomically on each config save.
CREATE TABLE exam_config_distributions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_config_id    UUID NOT NULL REFERENCES exam_configs(id) ON DELETE CASCADE,
  topic_id          UUID NOT NULL REFERENCES easa_topics(id),
  subtopic_id       UUID REFERENCES easa_subtopics(id) NULL,
  question_count    INT NOT NULL CHECK (question_count > 0),
  UNIQUE (exam_config_id, topic_id, subtopic_id)
);
-- RLS: admin-only (students cannot read distributions)
```

### quiz_session_answers

RESTRICTIVE SELECT policy `quiz_session_answers_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `quiz_session_answers_select_not_live_internal_exam` (`TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215000600`, #1397): no rows while the caller has a live internal exam.

RESTRICTIVE SELECT policy `quiz_session_answers_select_not_voided` (`TO authenticated USING (NOT EXISTS (SELECT 1 FROM quiz_sessions v WHERE v.id = quiz_session_answers.session_id AND v.student_id = (SELECT auth.uid()) AND v.voided_at IS NOT NULL))`, migration `20261219000400`): the student reads no answer row of an own voided attempt. The own data export reads these rows through `get_own_voided_answers()`.

```sql
-- Immutable. No UPDATE, no DELETE, no soft delete.
CREATE TABLE quiz_session_answers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id            UUID NOT NULL REFERENCES quiz_sessions(id),
  question_id           UUID NOT NULL REFERENCES questions(id),
  selected_option_id    TEXT NULL CHECK (selected_option_id IS NULL OR selected_option_id IN ('a','b','c','d')),  -- multiple_choice only
  response_text         TEXT NULL,                                    -- short_answer or dialog_fill
  blank_index           INT NULL,                                     -- dialog_fill only
  is_correct            BOOLEAN NOT NULL,
  response_time_ms      INT NOT NULL,
  answered_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT quiz_session_answers_answer_shape_check CHECK (
    (selected_option_id IS NOT NULL AND response_text IS NULL AND blank_index IS NULL)
    OR (selected_option_id IS NULL AND response_text IS NOT NULL
        AND (blank_index IS NULL OR blank_index >= 0))
  ),
  CONSTRAINT quiz_session_answers_session_question_blank_uniq
    UNIQUE NULLS NOT DISTINCT (session_id, question_id, blank_index)
);
```

**Answer shape discriminator (mig 095):** Exactly one of `(selected_option_id, response_text)` must be set per row. `blank_index` is non-null only for `dialog_fill` (multiple rows per question). `UNIQUE NULLS NOT DISTINCT` allows multiple rows per `(session_id, question_id)` when `blank_index` differs (blank_index NULL for MC/short_answer, int for dialog_fill). Supports both old one-row-per-question and new per-blank-per-question semantics.

**`blank_index` ⇔ multi-row-answer-type write-time trigger (mig 131, #828; widened mig 144 for `ordering`, mig 151 for `diagram_label`):** A `BEFORE INSERT` trigger `trg_enforce_blank_index_shape_qsa` (mirrored on `student_responses` as `trg_enforce_blank_index_shape_sr`) enforces the biconditional `question_type IN ('dialog_fill', 'ordering', 'diagram_label') ⇔ blank_index IS NOT NULL` by reading the answered question's type — something the single-row `*_answer_shape_check` CHECK structurally cannot do (a CHECK cannot read another table). It rejects a non-multi-row-type row carrying a `blank_index`, and a `dialog_fill`/`ordering`/`diagram_label` row missing one (`ordering`'s `blank_index` = slot; `diagram_label`'s `blank_index` = the zone's derived ordinal position, mig 154). Shared trigger function `enforce_answer_blank_index_shape()` is **SECURITY INVOKER** (repo trigger convention — every answer insert originates inside a postgres-owned SECURITY DEFINER grading RPC, so the `questions` read runs as postgres and bypasses RLS) with **no `deleted_at` filter** (the question is reached via the session's frozen write-once `config.question_ids`; soft-deleted questions are still scored — §15 carve-out, see §3). Closes the gap where a future inserter or admin-form/import bug could persist a malformed `blank_index`.

### quiz_session_progress

Saved answers: R-ASSESS-15, `.claude/skills/security/exam-rules.md`.

RESTRICTIVE SELECT policy `quiz_session_progress_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `quiz_session_progress_select_not_live_internal_exam` (`TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215000600`, #1397): no rows while the caller has a live internal exam.

```sql
-- One row per (session, question). Holds the student's own answer only — no correctness, no answer key.
CREATE TABLE quiz_session_progress (
  session_id    uuid        NOT NULL REFERENCES quiz_sessions(id) ON DELETE CASCADE,
  question_id   uuid        NOT NULL REFERENCES questions(id),
  student_id    uuid        NOT NULL REFERENCES users(id),
  answer        jsonb       NULL,          -- NULL = viewed, unanswered
  time_spent_ms int         NOT NULL DEFAULT 0 CHECK (time_spent_ms >= 0 AND time_spent_ms <= 86400000),
  answered_at   timestamptz NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  answer_seq       int  NULL,          -- sequence of the last save_quiz_answer that passed p_seq (migration 20261217000100, #2210)
  answer_device_id uuid NULL,          -- its device id
  CONSTRAINT quiz_session_progress_answer_seq_positive CHECK (answer_seq > 0),
  CONSTRAINT quiz_session_progress_answer_seq_pair CHECK ((answer_seq IS NULL) = (answer_device_id IS NULL)),
  PRIMARY KEY (session_id, question_id)
);
CREATE INDEX idx_quiz_session_progress_student ON quiz_session_progress(student_id);
-- RLS: ENABLE + FORCE. One policy: quiz_session_progress_select_own FOR SELECT TO authenticated USING (student_id = (select auth.uid())).
-- REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT SELECT TO authenticated. No DML grant, no INSERT/UPDATE/DELETE policy.
-- Writes: save_quiz_answer (via _save_progress_row when p_seq IS NULL; its own upsert otherwise) / save_quiz_position (its own upsert, answer NULL) / check_quiz_answer / check_non_mc_answer (via _save_progress_row) only.
```

### student_responses

RESTRICTIVE SELECT policy `student_responses_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `student_responses_select_not_live_internal_exam` (`TO authenticated USING (student_id <> (select auth.uid()) OR (select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215000600`, #1397): the caller's own rows are closed while it has a live internal exam; admin reads of other students (`instructors_read_students`) stay open.

RESTRICTIVE SELECT policy `student_responses_select_not_voided` (`TO authenticated USING (NOT EXISTS (SELECT 1 FROM quiz_sessions v WHERE v.id = student_responses.session_id AND v.student_id = (SELECT auth.uid()) AND v.voided_at IS NOT NULL))`, migration `20261219000400`): the caller's own rows of a voided attempt are closed. A row with `session_id` NULL stays readable. Admin reads of other students stay open.

Voided sessions excluded from progress via the view `counted_student_responses` (#1778). Readers: `git grep -nF counted_student_responses -- supabase/migrations apps/web ':!*.test.*'`. A reader of the base table with owner or service-role rights, and an admin who reads other students, still gets the rows of voided sessions.

```sql
-- Immutable. Every answer ever given, across all contexts.
CREATE TABLE student_responses (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    UUID NOT NULL REFERENCES organizations(id),
  student_id         UUID NOT NULL REFERENCES users(id),
  question_id        UUID NOT NULL REFERENCES questions(id),
  session_id         UUID REFERENCES quiz_sessions(id) NULL,
  selected_option_id TEXT NULL CHECK (selected_option_id IS NULL OR selected_option_id IN ('a','b','c','d')),
  response_text      TEXT NULL,                                    -- short_answer or dialog_fill
  blank_index        INT NULL,                                     -- dialog_fill only
  is_correct         BOOLEAN NOT NULL,
  response_time_ms   INT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT student_responses_answer_shape_check CHECK (
    (selected_option_id IS NOT NULL AND response_text IS NULL AND blank_index IS NULL)
    OR (selected_option_id IS NULL AND response_text IS NOT NULL
        AND (blank_index IS NULL OR blank_index >= 0))
  ),
  CONSTRAINT student_responses_session_question_blank_uniq
    UNIQUE NULLS NOT DISTINCT (session_id, question_id, blank_index)
  -- No updated_at: this record is immutable by design
);
```

**Answer shape discriminator (mig 095):** Mirrors `quiz_session_answers` constraint. Legacy callers omit `blank_index` (lands as NULL); rows conflict on the old `(session_id, question_id)` constraint semantics unchanged. New dialog_fill/ordering/diagram_label paths supply per-blank/per-slot/per-zone rows. The `blank_index` ⇔ multi-row-answer-type write-time trigger (mig 131, #828; widened mig 144/151) applies here too via `trg_enforce_blank_index_shape_sr` — see the `quiz_session_answers` note above.

#### View: `counted_student_responses`

```sql
CREATE VIEW public.counted_student_responses WITH (security_invoker = true) AS
  SELECT sr.* FROM public.student_responses sr
  WHERE NOT EXISTS (SELECT 1 FROM public.quiz_sessions v
                    WHERE v.id = sr.session_id AND v.voided_at IS NOT NULL);
```

Mig `20261130000850` (#1778, 3.16f-1). Voided sessions excluded from progress via the view. `security_invoker`: RLS of `student_responses` (incl. `student_responses_select_active_caller`) and `quiz_sessions` applies to the caller (R-ACCESS-04). Grants: `authenticated` SELECT only, `anon` none; never add DML (the view is auto-updatable). Reader rule: R-ASSESS-08, `.claude/skills/security/exam-rules.md`. Progress readers read the view (`git grep -nF counted_student_responses -- supabase/migrations apps/web ':!*.test.*'`); the GDPR export reads the table. Limit: an RLS-bound admin caller reading other students' rows would not see a voided session that is also soft-deleted (`instructors_read_sessions` requires `deleted_at IS NULL`); no such reader exists. Columns frozen at creation (R-ACCESS-04). Index: `CREATE INDEX idx_quiz_sessions_voided ON quiz_sessions(id) WHERE voided_at IS NOT NULL;`.

### fsrs_cards

RESTRICTIVE SELECT policy `fsrs_cards_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `fsrs_cards_select_not_live_internal_exam` (`TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215000600`, #1397): no rows while the caller has a live internal exam.

Only `last_was_correct` / `updated_at` are written; the scheduling columns are unused. `end_finished_attempt_misconduct` recomputes `last_was_correct` from the latest counted response outside `vfr_rt_exam` sessions when it voids a graded attempt (NULL when none is left; the row is kept).

```sql
CREATE TABLE fsrs_cards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID NOT NULL REFERENCES users(id),
  question_id     UUID NOT NULL REFERENCES questions(id),
  due             TIMESTAMPTZ NOT NULL DEFAULT now(),
  stability       FLOAT NOT NULL DEFAULT 0,
  difficulty      FLOAT NOT NULL DEFAULT 0,
  elapsed_days    INT NOT NULL DEFAULT 0,
  scheduled_days  INT NOT NULL DEFAULT 0,
  reps            INT NOT NULL DEFAULT 0,
  lapses          INT NOT NULL DEFAULT 0,
  state           TEXT NOT NULL DEFAULT 'new'
                    CHECK (state IN ('new', 'learning', 'review', 'relearning')),
  last_review     TIMESTAMPTZ NULL,
  last_was_correct BOOLEAN DEFAULT NULL,              -- NULL = unknown, true/false = last answer result
  consecutive_correct_count INT NOT NULL DEFAULT 0,  -- used by incorrectly-answered question filter
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, question_id)  -- one card per student per question
);
-- RLS: SELECT own (students_read_cards). No INSERT/UPDATE/DELETE grant for authenticated
-- since 20261015000100; writes come from SECURITY DEFINER RPCs and service-role scripts.
```

### audit_events

RESTRICTIVE SELECT policy `audit_events_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `audit_events_select_not_voided` (`TO authenticated USING (NOT (metadata ?| ARRAY['score','correct_count','passed'] AND EXISTS (SELECT 1 FROM quiz_sessions v WHERE v.id = audit_events.resource_id AND v.student_id = (SELECT auth.uid()) AND v.voided_at IS NOT NULL)))`, migration `20261219000500`): the student does not read the event with the result of an own voided attempt. The whole row closes. Events of the same attempt without a result stay readable. Admin reads of other actors' events stay open.

Who reads the log: R-LOG-02, `.claude/skills/security/SKILL.md`. Permissive SELECT policies: `audit_read_admins` (`is_admin()` and `organization_id` is the caller's own org; mig `20261115000400`, #1776, Decision 235) and `audit_read_own` (`actor_id = auth.uid()`). Instructors read no other actor's events. Exception: `list_invigilation_report_extensions` (SECURITY DEFINER, mig `20261205000100`, #1951) returns one finished attempt's `internal_exam.time_extended` rows to that sitting's staff; no policy change.

```sql
-- Immutable append-only compliance log.
CREATE TABLE audit_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  actor_id        UUID NOT NULL REFERENCES users(id),
  actor_role      TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  resource_type   TEXT NOT NULL,
  resource_id     UUID NULL,
  metadata        JSONB NOT NULL DEFAULT '{}',
  ip_address      INET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### quiz_drafts

Real delete: R-REC-01, `.claude/skills/supabase-rls/record-rules.md`.

RESTRICTIVE SELECT policy `quiz_drafts_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

RESTRICTIVE SELECT policy `quiz_drafts_select_not_live_internal_exam` (`TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`, migration `20261215000600`, #1397): no rows while the caller has a live internal exam.

```sql
-- Temporary storage for interrupted practice sessions (quick_quiz, smart_review). Up to 20 per student.
-- APPROVED EXCEPTION: uses real DELETE (not soft delete) — drafts are disposable temp storage.
-- Session lifecycle: save → soft-delete the practice quiz_sessions row (Decision 49, #1085);
--   resume → mint FRESH quiz_sessions row from the draft's exact questions.
CREATE TABLE quiz_drafts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID NOT NULL REFERENCES users(id),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  session_config  JSONB NOT NULL DEFAULT '{}',  -- { sessionId, subjectName?, subjectCode? } — resume seeds a fresh session from the draft, then deletes the draft
  question_ids    UUID[] NOT NULL,
  answers         JSONB NOT NULL DEFAULT '{}',   -- Record<questionId, { selectedOptionId, responseTimeMs }>
  feedback        JSONB NULL,                    -- Record<questionId, { isCorrect, correctOptionId, explanationText, explanationImageUrl }>
  current_index   INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- RLS: SELECT own (student_id = (select auth.uid())) + DELETE own (also requires the caller's users row live, mig 20261015000100). No INSERT/UPDATE grant for authenticated
-- since 20261004000500 (#1463); inserts are service-role only.
```

### flagged_questions

RESTRICTIVE SELECT policy `flagged_questions_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

```sql
-- Per-student persistent question flags for later review filtering.
-- Students flag questions during quiz sessions; flags persist across sessions.
-- Used in quiz setup to filter "Flagged" questions.
CREATE TABLE flagged_questions (
  student_id   UUID NOT NULL REFERENCES users(id),
  question_id  UUID NOT NULL REFERENCES questions(id),
  flagged_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  PRIMARY KEY (student_id, question_id)
);

-- Index for quiz setup filter queries (student lookup)
CREATE INDEX idx_flagged_questions_student ON flagged_questions (student_id)
  WHERE deleted_at IS NULL;
```

RLS policies:
- SELECT: `student_id = (select auth.uid())` (reads use active_flagged_questions view)
- INSERT: `student_id = (select auth.uid()) AND EXISTS (SELECT 1 FROM users u WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL)` (active check: mig `20261015000100`)
- UPDATE: `USING` same predicate, `WITH CHECK (student_id = (select auth.uid()))` (soft-delete via `deleted_at = now()` in app code)
- INSERT, RESTRICTIVE `flagged_questions_insert_visible_question`: `WITH CHECK (EXISTS (SELECT 1 FROM questions q WHERE q.id = flagged_questions.question_id))` runs under the caller's `questions` RLS (mig `20261105000100`, #1177)
- UPDATE, RESTRICTIVE `flagged_questions_update_visible_question`: `USING (true)`, `WITH CHECK (deleted_at IS NOT NULL OR EXISTS (SELECT 1 FROM questions q WHERE q.id = flagged_questions.question_id))`; the `deleted_at IS NOT NULL` arm allows unflag on an invisible question; `question_id` changes are blocked by the trigger (mig `20261105000100`, #1177)
- TRIGGER `trg_flagged_questions_protect_question_id`: BEFORE UPDATE OF question_id, raises 42501 on any change (mig `20261105000100`, #1177)

**Why the ownership and SELECT policies do not filter `deleted_at IS NULL`:** For a client role, PostgreSQL checks SELECT visibility of the NEW row after UPDATE. Filtering `deleted_at IS NULL` there would prevent soft-deletes from succeeding. Instead, read queries use the `active_flagged_questions` view (which includes `WHERE deleted_at IS NULL`). RLS enforces ownership, and on INSERT/UPDATE an active caller; RESTRICTIVE policies add question visibility on INSERT and undelete, and a trigger pins `question_id`.

#### View: `active_flagged_questions`

```sql
CREATE OR REPLACE VIEW active_flagged_questions
WITH (security_invoker = true) AS
  SELECT * FROM flagged_questions WHERE deleted_at IS NULL;
```

Created in migration 051 to centralize the soft-delete filter and provide RLS enforcement via `security_invoker`, removing the per-callsite `.is('deleted_at', null)` requirement. **All read-path callsites now query this view** (migrated in issue #467):

- `apps/web/app/app/quiz/actions/flag.ts` — ID list in `getFlaggedIds`
- `apps/web/app/app/quiz/actions/_flag-guard.ts` — existing-flag lookup in `lookupActiveFlag`; `applyFlagState` decides flag vs unflag
- `apps/web/lib/queries/flagged-questions.ts` — quiz setup flagged filter
- `apps/web/lib/gdpr/collect-user-data-queries.ts` — GDPR data export

The list is an OPEN set; derive it rather than trusting it:
`grep -rn "active_flagged_questions" apps/web --include='*.ts' --include='*.tsx' | grep -v '\.test\.'`

Write operations (`flagQuestion`, `unflagQuestion`) continue to use the `flagged_questions` base table directly.

**Why `security_invoker`?** By default, views run with owner-context permission checks, bypassing caller RLS. Setting `security_invoker = true` switches to invoker-context, so RLS on `flagged_questions` is evaluated as the calling user — ensuring `student_id = (select auth.uid())` is enforced when querying through the view.

### question_comments
Per-question discussion threads. Students and admins can post comments on any question they can read. Hard-delete table (low audit value) until the change of Decision 371.

| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| question_id | UUID | FK → questions(id), NOT NULL |
| user_id | UUID | FK → users(id), NOT NULL |
| body | TEXT | NOT NULL, CHECK 1–2000 chars |
| created_at | TIMESTAMPTZ | NOT NULL, default now() |
| deleted_at | TIMESTAMPTZ | nullable |

**RLS policies:**
- SELECT: non-deleted only, caller's users row live (mig `20261021000100`)
- INSERT: own user_id only, deleted_at must be NULL, caller's users row live (mig `20261015000100`)
- DELETE (own): user_id = (select auth.uid()) AND caller's users row live (mig `20261015000100`)
- DELETE (admin): public.is_admin()
- RESTRICTIVE SELECT `question_comments_select_visible_question`: own row, or the question is visible to the caller under `questions` RLS (org + enrolment) (mig `20261028000400`). An admin cannot delete a comment on a soft-deleted question through the RLS client.
- RESTRICTIVE SELECT `question_comments_select_not_live_internal_exam`: `TO authenticated USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam')`; no comments while the caller has a live internal exam (mig `20261215000600`, #1397)
- RESTRICTIVE INSERT `question_comments_insert_visible_question`: the question is visible to the caller (mig `20261028000400`)
- No UPDATE policy (comments not editable)

**Indexes:** (question_id, created_at) WHERE deleted_at IS NULL

**Note:** This is a hard-delete table — the primary delete path is DELETE, not soft-delete. The deleted_at column exists as a safety net but is not used by application code.

### user_consents

RESTRICTIVE SELECT policy `user_consents_select_active_caller` (`TO authenticated USING ((select private.is_active_user()))`, migration `20261025000100`, #1607): a deactivated caller reads no rows. ANDs with the table's permissive SELECT policies.

Rules: R-PRIV-01, `.claude/skills/security/privacy-rules.md`; the rows: R-REC-03. Tracks user acceptance of Terms of Service and Privacy Policy documents across versions. Accessed via two SECURITY DEFINER RPCs: `record_consent()` and `check_consent_status()`.

| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| user_id | UUID | FK → users(id), NOT NULL |
| document_type | TEXT | NOT NULL, CHECK value IN ('terms_of_service', 'privacy_policy') |
| document_version | TEXT | NOT NULL, CHECK length 1–20 chars (e.g. 'v1.0') |
| accepted | BOOLEAN | NOT NULL |
| ip_address | TEXT | nullable, optional request source |
| user_agent | TEXT | nullable, optional user agent string |
| created_at | TIMESTAMPTZ | NOT NULL, default now() |

**RLS policies:**
- SELECT: `user_id = (select auth.uid())` (users read their own consent records)
- INSERT: denied (all writes via `record_consent()` RPC only)
- UPDATE: denied (append-only)
- DELETE: denied (append-only)

**Index:** (user_id, document_type, document_version) WHERE accepted = true (supports consent status checks)

**Pattern:** Identical to `audit_events` — immutable, no direct client writes, controlled via SECURITY DEFINER RPCs.

### internal_exam_codes

Rule: R-ASSESS-10, `.claude/skills/security/exam-rules.md`.

Single-use 8-character codes for starting `internal_exam` mode sessions. Admins issue a code targeting a specific student + subject; the student consumes the code once to start a session. Codes expire after 24 hours; a sitting code (`sitting_entry_id` set) expires at 23:59:59.999999 UTC of its sitting day (`private.sitting_code_expiry`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | UUID | PK, default gen_random_uuid() |
| code | TEXT | NOT NULL, 8 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (Crockford-style; excludes `0/O/I/1`), drawn from `extensions.gen_random_bytes` by `private.draw_exam_code()`, UNIQUE |
| subject_id | UUID | FK → easa_subjects(id), NOT NULL |
| student_id | UUID | FK → users(id), NOT NULL (target student) |
| issued_by | UUID | FK → users(id), NOT NULL (admin who issued) |
| issued_at | TIMESTAMPTZ | NOT NULL, default now() |
| expires_at | TIMESTAMPTZ | NOT NULL (issued_at + 24h; sitting code: `private.sitting_code_expiry(scheduled_at)`) |
| consumed_at | TIMESTAMPTZ | NULL — set when student starts a session |
| consumed_session_id | UUID | FK → quiz_sessions(id), NULL — paired with `consumed_at` via CHECK |
| voided_at | TIMESTAMPTZ | NULL — set when admin voids the code |
| voided_by | UUID | FK → users(id), NULL — paired with `voided_at` via CHECK |
| void_reason | TEXT | NULL — admin-supplied reason on void |
| organization_id | UUID | FK → organizations(id), NOT NULL |
| deleted_at | TIMESTAMPTZ | NULL |
| emailed_at | TIMESTAMPTZ | NULL — When an admin last emailed this code to the student (stamped by `record_internal_exam_code_emailed`); drives the codes-table 'sent' indicator (#905) |
| sitting_entry_id | UUID | NULL — links the code to an `exam_sitting_entries` row (#1777). NULL = legacy code (issued outside a sitting) |

**Constraints:**
- `consumed_pair_consistency` CHECK — `(consumed_at IS NULL) = (consumed_session_id IS NULL)`
- `voided_pair_consistency` CHECK — `(voided_at IS NULL) = (voided_by IS NULL)`
- `internal_exam_codes_sitting_entry_fkey` FK `(sitting_entry_id, organization_id, subject_id, student_id)` → `exam_sitting_entries(id, organization_id, subject_id, user_id)`, NO ACTION (code subject, student and org must equal the entry's)

**Indexes:**
- `idx_internal_exam_codes_active` on `(student_id, expires_at)` WHERE active (not consumed/voided/expired/deleted)
- `idx_internal_exam_codes_org` on `(organization_id)` WHERE `deleted_at IS NULL`
- `uq_internal_exam_codes_live_entry` UNIQUE on `(sitting_entry_id)` WHERE `sitting_entry_id IS NOT NULL AND deleted_at IS NULL AND (voided_at IS NULL OR consumed_at IS NOT NULL)` (one live code per entry)
- `idx_internal_exam_codes_sitting_entry` on `(sitting_entry_id)` (plain; per-entry lookups need voided and unused rows)
- `idx_internal_exam_codes_consumed_session` on `(consumed_session_id)` WHERE `consumed_session_id IS NOT NULL`

**RLS policies (FORCE RLS, migration `20260429000009`; tightened in `20260521000004`):**
- SELECT (student): none — direct PostgREST reads return 0 rows; students read via `list_my_active_internal_exam_codes()` RPC (closes #577). The earlier `student_read_active_codes` policy was dropped because it exposed the plaintext `code` column to any caller who knew an `id`.
- SELECT (admin): `is_admin()` AND org-scoped
- UPDATE (admin): none — all write paths run only inside SECURITY DEFINER RPCs (`void_internal_exam_code`, `start_internal_exam_session` (student-initiated), `record_internal_exam_code_emailed`). The earlier `admin_update_org_codes` policy was dropped (closes #578) and `REVOKE UPDATE ON internal_exam_codes FROM authenticated` was executed for defense-in-depth.
- No INSERT or DELETE policies — issuance/consumption/void happen via SECURITY DEFINER RPCs only.
- GRANTs to `authenticated`: `SELECT` only (UPDATE revoked in mig `20260521000004`).

**Pattern:** Student reads and all writes are RPC-mediated; admin direct SELECT remains RLS-scoped (`admin_read_org_codes`). Three writer RPCs (`start_internal_exam_session()` student, `void_internal_exam_code()` admin (refuses a sitting code with `sitting_code` unless its attempt is running (Decision 264), mig `20261119000200`), `record_internal_exam_code_emailed()` admin — stamps `emailed_at` + writes the send audit event) plus sitting writers `update_exam_sitting()` and `start_exam_sitting()` (re-stamp `expires_at`), `issue_sitting_exam_codes()` (INSERT via `private.insert_internal_exam_code()`, which gets each code from `private.draw_exam_code()`) and `private.void_unused_sitting_codes()` (void; also called by `void_sitting_code` and the cancel, close, prune and remove paths), and two student readers (`list_my_active_internal_exam_codes()` for unconsumed/unvoided codes that are unexpired or belong to a scheduled sitting whose day has not ended, `list_my_internal_exam_history()` for session history). The `start_internal_exam_session` RPC additionally guards against duplicate active sessions via the `WHERE consumed_at IS NULL` race-clause on the consumption UPDATE (migration `20260429000010`). The `list_my_active_internal_exam_codes` reader omits the plaintext `code` column from its return signature so that even a leaked PostgREST request cannot harvest active codes.

---

## 3. Soft Delete

**Rule:** R-REC-01, `.claude/skills/supabase-rls/record-rules.md`. The permitted real deletes are the rows marked "Hard DELETE" in the matrix below, the just-created account in the row `users`, and the service-role E2E teardown described with them.

The matrix below says which tables have `deleted_at TIMESTAMPTZ NULL` (new tables: R-REC-02). When a record of such a table is "deleted":

```sql
-- The form of a soft delete
UPDATE questions
SET
  deleted_at = now(),
  deleted_by = auth.uid()
WHERE id = $1
  AND organization_id = (SELECT organization_id FROM users WHERE id = auth.uid());
```

**Who may run that statement on `questions`:** admins only. Since
`20260809000100_questions_tenant_isolation_select_only.sql`, `tenant_isolation` on
`questions` is `FOR SELECT`, so the sole UPDATE policy is `admin_update_questions`
(`is_admin()` AND caller-org, `20260324000054`). The org-scoped `WHERE` above is necessary
but no longer sufficient — for a non-admin the statement matches zero rows and silently
succeeds as a no-op. The shipped path,
`apps/web/app/app/admin/questions/actions/soft-delete-question.ts`, runs behind
`requireAdmin()` and uses the **service-role** client (which bypasses RLS) for an unrelated
reason: `tenant_isolation`'s `USING` requires `deleted_at IS NULL`, so the just-soft-deleted
row would not satisfy the SELECT policy that the statement's `RETURNING` needs. It re-applies
the org scope and a `deleted_at IS NULL` filter in application code (#815, #1166).

### Filtering Soft-Deleted Records

Rule: R-ACCESS-09, `.claude/skills/supabase-rls/access-rules.md`.

Most RLS `USING` policies on soft-deletable tables include the active filter — but **not all of
them, and the set of exceptions is not fixed**, so derive it rather than trusting a list here.
Any migration that adds or replaces a SELECT policy can change it. To get the current answer,
enumerate the policies whose predicate omits the conjunct:

```sql
SELECT tablename, policyname, cmd, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND cmd IN ('SELECT', 'ALL')
  AND COALESCE(qual, '') NOT LIKE '%(deleted_at IS NULL)%'
ORDER BY tablename, policyname;
```

The `COALESCE` is load-bearing too: `pg_policies.qual` is NULL when a policy omits
`USING`, and `NULL NOT LIKE …` evaluates to NULL, not TRUE — so the row would be
silently EXCLUDED from a query whose whole purpose is to surface policies that lack
the filter, the unsafe direction. No `SELECT`/`ALL` policy has a NULL `qual` today
(measured 2026-08-20: all 11 NULL-`qual` policies on production are `INSERT`, which
the `cmd` filter already excludes), so this guards the future case — a `FOR ALL`
policy carrying only `WITH CHECK`, which is maximally permissive on reads and is
exactly what must not vanish from this list.

The parentheses are load-bearing. PostgreSQL renders a top-level own-column conjunct bare, as
`(deleted_at IS NULL)`, and any other table's as an aliased `u.deleted_at IS NULL`. Matching the
bare form is what stops a policy from being excluded merely because it mentions
`deleted_at IS NULL` somewhere inside a subquery over another table — the unsafe direction, since
a missing row reads as "this table is filtered" when it is not. `internal_exam_codes` is exactly
that case and is returned only by the parenthesised form. Still cross-check each hit against the
table actually having a `deleted_at` column (§3's matrix below): the query over-returns tables
that have none, which is the harmless direction. Known members as of 2026-08-20, as illustrations of the shapes rather
than a closed set: `organizations` (predicate keys on `id`, never carried the conjunct — a
reader must filter explicitly, as the `getProfile` org lookup in `lib/queries/profile.ts` does); `flagged_questions` (no
policy carries it: SELECT is `student_id = (select auth.uid())`, INSERT and UPDATE add the active-user `EXISTS` check — filtered in application code and via the
`active_flagged_questions` view instead, see the callout below); `internal_exam_codes`
(`admin_read_org_codes`, `20260429000002:59-69` — its `deleted_at IS NULL` constrains `users`,
not the code row, and the policy that did carry the table's own filter was dropped by
`20260521000004:11`); and two tables where one SELECT policy omits the conjunct while a sibling
carries it, so permissive OR-ing means the looser one wins for callers it matches —
`quiz_sessions` (`students_select_sessions`, `20260313000023:14-16`) and `exam_configs`
(`admin_select_exam_configs`, `20260411000001:45-47`).

The query also returns the `<table>_select_active_caller` RESTRICTIVE policies (`20261025000100`): they gate on `users.deleted_at` through `private.is_active_user()`, not on the row's own `deleted_at`, and they AND with the permissive policies above. They never hide a row on its own `deleted_at`; callers still filter explicitly.

The example below is a policy that DOES carry the filter:

```sql
-- Representative example (question_banks, 20260311000001_initial_schema.sql:318-326,
-- re-emitted FOR SELECT by 20260820000100). The policy is FOR SELECT, so it takes USING only: there is no
-- WITH CHECK, because this table has no permissive write policy at all.
-- A new policy also names its role (R-ACCESS-02) and wraps auth.uid() (R-ACCESS-03).
CREATE POLICY tenant_isolation ON public.question_banks
  FOR SELECT
  USING (
    organization_id = (SELECT organization_id FROM users WHERE id = auth.uid())
    AND deleted_at IS NULL          -- ← soft delete filter
  );
```

Note the dropped `WITH CHECK` was **not** inert while it existed: its `AND deleted_at IS NULL`
is what prevented a user-scoped `UPDATE … SET deleted_at = now()`. It retired together with the
whole user-scoped write path, which is what makes its removal safe — any future write policy on
these tables must re-carry that conjunct itself.

RLS makes deleted records invisible **only where the effective policy carries the table's own
active-row predicate** — as `question_banks` above does. It is not
automatic: where the policy omits that conjunct (the query at the top of this section derives
the current set), a soft-deleted row is still returned and application code must filter it.
`organizations` is exactly that case, which is why the `getProfile` org lookup in `lib/queries/profile.ts` applies
`.is('deleted_at', null)` itself. Check the policy before omitting the filter.

**Every `tenant_isolation` policy is `FOR SELECT` (R-ORG-04) — the filter is unchanged in all cases.**
No table in `public` carries an unqualified (`FOR ALL`) tenant policy any more. Two independent
grounds got them there, and the second is not a special case of the first:

- **`questions`** was narrowed by `20260809000100_questions_tenant_isolation_select_only.sql` so
  that the `is_admin()` write policies (`admin_insert_questions` / `admin_update_questions`,
  `20260324000054`) are the only write path — a `FOR ALL` tenant policy ORs with them and
  dissolves the role gate.
- **`organizations`, `question_banks`** were narrowed by
  `20260820000100_tenant_isolation_select_only_four_tables.sql`. These have no role gate to
  dissolve: `tenant_isolation` was their *only* policy, so `FOR ALL` was their entire access
  control. They now have no permissive INSERT/UPDATE/DELETE policy at all, so every write goes
  service-role — an authenticated **admin** is denied too, since `requireAdmin()` returns an
  RLS-bound client.

In every case a `FOR SELECT` policy takes no `WITH CHECK`, so each table has the `USING` half
and nothing else, with the org predicate and (where present) the `deleted_at IS NULL` filter
byte-identical to what mig 001 declared — so soft-delete filtering on reads is unchanged.
See `docs/security.md` §3.

**Exception:** `flagged_questions` filters `deleted_at IS NULL` outside RLS — via the `active_flagged_questions` view (`20260323000050:34-35`) and an explicit `.is('deleted_at', null)` in `unflagQuestion` (`_flag-guard.ts`); note `flag.ts` itself contains no `deleted_at` — to avoid row-level security violations when soft-deleting rows. See the `flagged_questions` table docs (§2) for details.

### Scoring Soft-Deleted Questions

Rule: R-ASSESS-13, `.claude/skills/security/exam-rules.md`.

`finish_quiz_session` may need to grade, score or replay a question that was soft-deleted *after* the quiz session started. This is safe because:

1. **Membership was validated at session start** — `quiz_sessions.config.question_ids` was locked when the session began, before the question could be deleted. Enforced by trigger `trg_quiz_sessions_immutable_columns` (migration 079).
2. **Explanations are preserved** — the question record still exists (soft-deleted, not hard-deleted), so we can still retrieve explanation text and images.
3. **Historical integrity** — we score the response as it was when the student answered, not based on the question's current (deleted) state.

**Implementation:** `_grade_session_progress` and `_score_graded_session` read `questions` via the frozen `config.question_ids` with no `deleted_at` filter, and `finish_quiz_session` builds `results` by joining `quiz_session_answers` to `questions` on the write-once `question_id` FK, also without it. This is safe because:
- The accessible question set is bounded by the session's immutable `config.question_ids` and its append-only `quiz_session_answers` record.
- A question soft-deleted *after* the student answered it must still appear in `results`, else the result set diverges from `answered_count` (distinct `quiz_session_answers.question_id`).

See security.md §15 for the full list of carve-outs and their immutable-column justifications. Which reads may show deleted rows: R-REC-07.

**Other functions sharing this carve-out** (see security.md §15 for the full list, as of 2026-11-08 — re-derive from that section rather than trusting this enumeration to stay current): `check_quiz_answer` (mig 117), `get_restored_feedback` (migration 20261020000500 / #1549 — via `config.question_ids`, caller's answered progress rows only), `save_quiz_answer` (mig 20261002000400 / #1026 — reads `questions.question_type` via the frozen `config.question_ids`, after the membership check), `check_non_mc_answer` (migs 119/146/153 — widened for `ordering`/`diagram_label`), `finish_quiz_session` / `_grade_session_progress` / `_score_graded_session` (migs `20261004000100` / `20261004000200` / `20261004000300` — described above), and `get_vfr_rt_exam_questions` / `get_vfr_rt_exam_results` read `questions` via the same frozen `config.question_ids`. `get_report_correct_options`, `get_admin_report_correct_options` (mig 114), `get_report_answer_keys` (migs 133/149/156), `get_admin_report_answer_keys` (migration 20260824000100), and `get_report_explanations` (mig `20261215000300`, #1397: explanation columns only) instead read `questions` via `quiz_session_answers.question_id` — a write-once FK on the immutable, append-only `quiz_session_answers` table — so a completed-session report still reveals the key (correct-option ID for MC; canonical answers for non-MC short_answer/dialog_fill per-blank; per-slot canonical item text for ordering, mig 149; per-zone canonical label text for diagram_label via a 2-hop resolve, mig 156) for a question soft-deleted after it was answered.

```sql
-- ✅ CORRECT — SECURITY DEFINER RPC can score questions soft-deleted mid-quiz
SELECT q.explanation_text, q.explanation_image_url
FROM questions q
WHERE q.id = v_question_id;  -- No `deleted_at IS NULL` filter
```

### Viewing Deleted Records (admin/compliance only)

```sql
-- Via service role client only (bypasses RLS). A person runs it by hand, with the approval of the product owner (R-REC-07)
-- Used for: CAA audit requests, data recovery
SELECT * FROM questions
WHERE organization_id = $1
  AND deleted_at IS NOT NULL
ORDER BY deleted_at DESC;
```

### Tables With Soft Delete

| Table | Soft delete? | Reason |
|-------|-------------|--------|
| `organizations` | Yes | Org closure must be recoverable |
| `users` | Yes | An admin can reactivate a deactivated account at any time. Never hard-deleted in product code, except a just-created account whose profile could not be saved (R-REC-01; test teardown exception: §2 `exam_sittings`) |
| `user_identity_changes` | Yes | A wrong entry gets `deleted_at`/`deleted_by`; never hard-deleted in product code (test teardown exception: R-REC-05) |
| `question_banks` | Yes | Bank retirement, not destruction |
| `questions` | Yes | Retired questions still referenced in historical responses |
| `course_enrolments` | Yes | Removed enrolments kept as history; `set_user_enrolments` sets `deleted_at`/`deleted_by`, re-adding inserts a new active row; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`) |
| `student_groups` | Yes | Retired groups kept as history; `delete_student_group` sets `deleted_at`/`deleted_by`; the name becomes reusable (test teardown exception: §2 `exam_sittings`) |
| `student_group_members` | Yes | Removed memberships kept as history; `remove_student_group_members` / `delete_student_group` set `deleted_at`/`deleted_by`, re-adding inserts a new active row (test teardown exception: §2 `exam_sittings`) |
| `exam_sittings` | Yes | Cancel sets `deleted_at`/`deleted_by`; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`); kept at least 3 years after training completion (ORA.ATO.120; R-REC-04) |
| `exam_sitting_candidates` | Yes | Removal sets `deleted_at`/`deleted_by`; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`); kept at least 3 years after training completion (ORA.ATO.120; R-REC-04) |
| `exam_sitting_entries` | Yes | Removal sets `deleted_at`/`deleted_by`; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`); kept at least 3 years after training completion (ORA.ATO.120; R-REC-04) |
| `exam_attempt_notes` | Yes | Delete sets `deleted_at`/`deleted_by` via `delete_attempt_note`; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`); kept at least 3 years after training completion (ORA.ATO.120; R-REC-04) |
| `exam_sitting_incidents` | Yes | Delete sets `deleted_at`/`deleted_by` via `delete_sitting_incident`; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`); kept at least 3 years after training completion (ORA.ATO.120; R-REC-04) |
| `quiz_sessions` | Yes | Sessions can be discarded (soft-deleted via `deleted_at`). A saved-for-later quiz is a soft-deleted row with `saved_at` set; `resume_saved_quiz` clears both, `discard_saved_quiz` clears `saved_at`; `set_user_enrolments` soft-deletes a student's open sessions and clears `saved_at` of their saved quizzes outside the final enrolment set. Never hard-deleted in product code (test teardown exception: §2 `exam_sittings`) |
| `quiz_session_answers` | No | Immutable |
| `quiz_session_progress` | No | Rows are never deleted; lifecycle follows `quiz_sessions` (soft delete). `ON DELETE CASCADE` on `session_id` serves test-teardown hard-deletes only |
| `student_responses` | No | Immutable |
| `fsrs_cards` | No | Updated in place; stores `last_was_correct` for incorrect-filter queries. `cleanupTestData` hard-deletes test rows under the integration-teardown exception below |
| `audit_events` | No | Immutable compliance log |
| `user_consents` | No | Append-only GDPR consent audit log (mig `20260327000057_user_consents.sql` — same pattern as `audit_events`): no `deleted_at` column, RLS blocks all UPDATE/DELETE, inserts only via `record_consent()` SECURITY DEFINER RPC |
| `easa_subjects/topics/subtopics` | Yes (soft) | `soft_delete_syllabus_item` only (audited `syllabus.item_deleted`, refused while in use); no DELETE for `authenticated` |
| `courses` | No | Global reference data, never deleted |
| `quiz_drafts` | Hard DELETE (approved exception) | Disposable temp storage; no recovery value |
| `flagged_questions` | Yes (soft) | Unflag = set deleted_at; flags referenced in quiz filter queries |
| `exam_configs` | Yes | Per-subject exam configuration; soft-deleted when org removes exam mode; never hard-deleted in product code (test teardown exception: §2 `exam_sittings`) |
| `exam_config_distributions` | Hard DELETE (approved exception) | No `deleted_at`; replaced atomically by `upsert_exam_config` RPC. Also cascades from parent `exam_configs` via `ON DELETE CASCADE`. RLS policies (admin SELECT/INSERT/DELETE) filter `ec.deleted_at IS NULL` on the parent join (mig 083), so direct PostgREST access to distributions of a soft-deleted exam config is blocked at the policy layer; `upsert_exam_config` runs as owner `postgres` (BYPASSRLS), so the replace-on-save flow is unaffected |
| `question_comments` | Hard DELETE (explicit exception — low audit value) | deleted_at exists as safety net but not used by application code; own and admin DELETE policies: mig `20260320000049`. Until the change of Decision 371 |
| `internal_exam_codes` | Yes | Issued codes form an audit trail; admin void uses `voided_at`/`void_reason`, soft-delete reserved for compliance archival; test teardown exception: §2 `exam_sittings` |

**Service-role test teardown — sanctioned hard-delete exception (R-REC-05).** The `packages/db/src/__integration__/**` cleanup helpers (`cleanupTestData` / `cleanupReferenceData`) hard-DELETE ephemeral per-suite fixtures — including the immutable tables above (`audit_events`, `student_responses`, `quiz_session_answers`, `user_consents`) — and the e2e helpers under `apps/web/e2e/helpers/` (teardown and arming) hard-DELETE their fixtures, including the immutable `user_consents` rows (no `deleted_at`) of the throwaway test users they create or reuse (derive the set: `grep -rn -B2 '\.delete()' apps/web/e2e/helpers/*.ts | grep "from('"`), both via the service-role client, to reset the disposable local integration DB between runs (a soft-delete can't reset accumulating fixtures). Rule: R-REC-05, `.claude/skills/supabase-rls/record-rules.md`. The local `.claude/hooks/check-soft-delete-guard.mjs` excludes `__integration__` and `e2e/`. The e2e helper `apps/web/e2e/helpers/exam-sitting-cleanup.ts` applies the same test-only exception to the `E2E-SIT-SEED-` sittings `seedSitting` builds and those a spec marks with `markE2eSitting(id, 'seeded')`, whose users and auth users a soft-delete cannot reset; scope in §2 `exam_sittings`.

> **Admin write access (migration 039):** `easa_subjects`, `easa_topics`, and `easa_subtopics` have RLS policies granting INSERT/UPDATE to users where `is_admin()` returns `true` (the DELETE policies were dropped by mig `20261107000100`; delete is `soft_delete_syllabus_item`). All other users have SELECT-only access. These policies exist to support the Admin Syllabus Manager feature. Column grants: see **Column grants** in §2 (`easa_subjects` / `easa_topics` / `easa_subtopics`). SELECT is enrolment-scoped for students.

> **Admin question management (migrations 052–055):** The `questions` table has admin INSERT and UPDATE policies with org scoping — `(select is_admin()) AND organization_id = (SELECT organization_id FROM users WHERE id = (select auth.uid()))`. No admin DELETE policy exists; questions use soft-delete via UPDATE to `deleted_at`. Students access questions only through the `get_quiz_questions()` RPC, which strips the `correct` field from options.

> **Storage (R-ORG-03 and its time-bound exception, `docs/security.md` §13): `question-images` bucket (policy migrations 053, 055; bucket-ensure 20260410000009 — fresh environments only):** Admin INSERT/UPDATE/DELETE policies check that the first path segment (`(storage.foldername(name))[1]`) matches the admin's org. Not every writer produces that shape — derive them before relying on it: `grep -rl "question-images" apps/web`. Authenticated SELECT (`question_images_public_read`) is **intentionally unscoped**: the bucket is `public = true` (verified on prod 2026-09-15 by probe — `20260410000009` is `ON CONFLICT DO NOTHING`, so it sets the flag only where the bucket did not already exist), so GET-by-path bypasses RLS and scoping that policy alone would change nothing. Cross-org image visibility is an accepted risk for the single-org deployment (`docs/decisions.md` Decision 69). **Org-private images are a P1 gate (#814) before a second org is onboarded** — it must migrate every non-org-prefixed path, not just add policies.

> **Admin cross-row reads on `users` (binding pattern):** When an admin Server Action reads or *embeds* the `users` table to fetch peer rows (not just the calling admin's own row), never use the user-scoped supabase client. A new file calls a database function (R-ORG-02, `.claude/skills/security/organisation-rules.md`); a file from before that rule (#2305) uses `adminClient` from `@repo/db/admin`. `users` has no `tenant_isolation` policy — it was created in mig 001 and dropped TWICE (`20260311000004:6`, `20260312000012:11`) because its self-referential subquery raised `infinite recursion detected in policy for relation users`. The live SELECT policy is `users_select` (`id = (select auth.uid()) AND deleted_at IS NULL`, `20260312000012:14`, wrapped by `20261017000100`); the only other is `users_update_own` (`20260326000056`). So the mechanism is stricter and more deterministic than a planner quirk: the policy matches ONLY the caller's own row, so a cross-row read returns no rows every time, not intermittently. Self-row reads work; cross-row reads come back `null` / empty (the exact shape depends on whether the query is a top-level select or an embedded resource). PostgREST applies RLS to embedded resources too, so even joining `users(...)` from another table triggers the same failure mode. Defense in depth: gate the path with `requireAdmin()` first, then apply `.eq('organization_id', organizationId)` on every adminClient query. Files from before R-ORG-02 (#2305): the Derive command of R-ORG-02, without the sign-in account files.

---

## 4. RPC Conventions

Use Postgres functions (RPCs) for:
1. A write across tables: R-FN-06, `.claude/skills/supabase-rls/SKILL.md`
2. Stripping sensitive fields before returning to clients
3. Logic that all clients share: R-FN-06
4. Idempotent upserts with complex conflict resolution

### Naming Convention

```
verb_noun pattern:
  get_quiz_questions         ← read, strips correct answers; widened in mig 118 to 15 RETURNS TABLE columns (+ question_type, dialog_template [tokens stripped to {{n}}], blanks_safe [index-only]; mig 145 adds the 16th column ordering_items_shuffled — canonical order hidden via shuffle, {id,text}-projected, NULL for non-ordering; mig 152 adds the 17th column diagram_config_public — {image_ref,zones,labels(shuffled)}, `answer` OMITTED, NULL for non-diagram_label) + active-user gate (security.md rule 12); `explanation_text` / `explanation_image_url` NULL while `private.live_exam_mode()` is not NULL, any exam mode (mig `20261215000200`, #1397); while it is `internal_exam`, only the questions of the running attempt (mig `20261219000300`); supports multiple_choice, short_answer, dialog_fill, ordering, diagram_label; dialog_fill strip delimiter-hardened (mig 126) behind the mig-125 delimiter CHECK (#951)
  get_report_correct_options       ← read, returns correct option IDs for completed-session reports (student-scoped); active-user gate (mig 114, #856); reads from questions.correct_option_id (mig 114, #823); raises `live_exam_in_progress` while the caller has a live internal exam, after the ownership and ended guard (mig `20261215000300`, #1397); no rows for a voided attempt (mig `20261219000100`)
  get_report_explanations          ← read, `(p_session_id uuid)` → `(question_id, explanation_text, explanation_image_url)` for the caller's own ended session; guard set of get_report_correct_options incl. `live_exam_in_progress`; no rows for a voided attempt (mig `20261219000100`); EXECUTE authenticated only (mig `20261215000300`, #1397)
  get_own_voided_answers           ← read, no args → the caller's own answer rows of voided attempts from `quiz_session_answers` and `student_responses`, without `is_correct`; raises `live_exam_in_progress` while the caller has a live internal exam; SECURITY INVOKER wrapper of the definer function `private.get_own_voided_answers`; EXECUTE authenticated only (mig `20261219000400`)
  get_live_internal_exam           ← read, no args → `(session_id uuid)`: the student caller's live internal exam, no row otherwise or for staff; EXECUTE authenticated only (mig `20261215000100`, #1397); returns the row until the attempt is closed, deadline or not, for a student in the organisation of the attempt; otherwise until the deadline (mig `20261218000100`, #2207)
  private.live_exam_mode           ← read, no args → text: the mode of the caller's live exam-mode session (not ended, not deleted; student `internal_exam` in the session's organisation: whatever the deadline, until the attempt is closed; a student in another organisation: the deadline; staff `internal_exam` and other exam modes: not past `private.session_deadline`, NULL limit never expires), else NULL; STABLE SECURITY DEFINER; read by the `*_not_live_internal_exam` policies and the RPCs above (mig `20261215000100`, #1397; internal-exam deadline dropped, mig `20261218000100`, #2207)
  get_report_answer_keys           ← read, type-aware non-MC answer-key delivery for completed-session reports (student-scoped; sibling of get_report_correct_options); raises `live_exam_in_progress` while the caller has a live internal exam (mig `20261215000300`, #1397); no rows for a voided attempt (mig `20261219000100`): short_answer per-question canonical, dialog_fill per-blank canonical, ordering per-slot canonical item text, diagram_label per-zone canonical label text (2-hop resolve: zone → answer entry → label text); §15 carve-out on the questions read; active-user + ended_at gate; SECURITY DEFINER (migs 133/149/156, #697 Phases 4/5/6)
  get_admin_report_correct_options ← read, same as above but org-scoped for admin (requires is_admin()); reads from questions.correct_option_id (mig 114, #823)
  get_admin_report_answer_keys     ← read, org-scoped admin sibling of get_report_answer_keys — type-aware non-MC answer-key delivery for the admin session report: short_answer per-question canonical, dialog_fill per-blank canonical, ordering per-slot canonical item text, diagram_label per-zone canonical label text; requires is_admin() + org membership; §15 carve-out on the questions read; session completion + soft-delete gate; SECURITY DEFINER (mig `20260824000100`)
  check_quiz_answer                ← read, verify MC answer + return explanation (immediate feedback); reads from questions.correct_option_id (mig 117, #823); practice-mode only (smart_review/quick_quiz); also saves the answer to quiz_session_progress AFTER grading (trailing `p_device_id uuid DEFAULT NULL, p_time_spent_ms int DEFAULT NULL`, signature 5-arg via DROP+CREATE, migration 20261002000700 / #1026) — answer shape validated via `_validate_progress_answer` (raises `invalid_answer`), NULL selection writes nothing; grading delegated to `_answer_feedback` (mig 20261020000600 / #1549)
  check_non_mc_answer              ← read, verify short_answer, dialog_fill, ordering, or diagram_label answer (immediate feedback); returns canonical + per-blank results / revealed canonical order / revealed canonical zone->label mapping; §15 carve-out; practice-mode only (smart_review/quick_quiz); SECURITY DEFINER; widened for ordering in mig 146 (+p_order param); widened for diagram_label in mig 153 (+p_mapping param, 6-arg signature, DROP+CREATE — CREATE OR REPLACE cannot change the arg list); sibling of check_quiz_answer (mig 119, #697 Phases 2/5/6); also saves the answer to quiz_session_progress AFTER grading (trailing `p_device_id uuid DEFAULT NULL, p_time_spent_ms int DEFAULT NULL`, 8-arg signature via DROP+CREATE, migration 20261002000800 / #1026) — answer shape validated via `_validate_progress_answer` (raises `invalid_answer`); grading delegated to `_answer_feedback` (mig 20261020000400 / #1549)
  start_quiz_session         ← write, atomic: session + locked question set; validates p_question_ids (raises 'no_questions_provided' / 'invalid_question_ids' / 'too_many_questions' when array length > 500); single-active-session guard raises 'another_session_active' if any other-mode active session exists (mig 141, #1011); raises 'not_enrolled' for a subject outside the caller's enrolment and counts a hidden question as invalid (mig `20261028001100`, #1637)
  start_practice_quiz        ← write, student: draw + start in one call — `get_random_question_ids` draw (same pool, 500 cap) then `start_quiz_session('quick_quiz', …)`; returns `{session_id, question_ids}`; empty draw → `session_id` null, no row; guards live in `start_quiz_session`; raises 'user not found or inactive' for a soft-deleted caller on the empty path; SECURITY INVOKER, EXECUTE TO authenticated (mig `20261020000100`, #1548); `get_random_question_ids` + `start_quiz_session` stay (it calls them)
  start_discovery            ← write, student: Discovery start in one call — MC-only own-org draw, discovery `quiz_sessions` row, `discovery.started` audit, answer-key payload (`correct_option_id`, explanation, subject/topic/subtopic names) and `flagged_ids`; returns `{session_id, questions, flagged_ids}`; empty draw → `session_id` null, no row, no side effect; DELIBERATE answer-key exposure; raises 'not_authenticated' / 'user_not_found_or_inactive' / 'another_session_active' (any live non-discovery session, exam included); no replay branch; ephemeral + non-resumable; torn down by the endDiscovery Server Action (soft-delete) on Exit or auto-soft-deleted by the next start RPC that creates a session; SECURITY DEFINER, EXECUTE TO authenticated (mig `20261020000100`, #1548); called by the `startStudy` Server Action; successor to `start_discovery_session` + `get_study_questions`, both dropped in #1548 PR3 (mig `20261020000200`); raises 'not_enrolled' before any subject-scoped read (mig `20261028000800`, #1637)
  start_exam_session         ← write, atomic: read exam config + random question selection + session creation (mock_exam mode); auto-completes overdue same-subject session before duplicate-active guard; single-active-session guard raises 'another_session_active' if a non-mock-exam active session exists (mig 138, #1011); maps unique_violation to friendly domain error (mig 088, #754); returns started_at; raises 'not_enrolled' before any subject-scoped read (mig `20261028000700`, #1637)
  upsert_exam_config         ← write, atomic: upsert exam_configs + replace exam_config_distributions (admin-only, SECURITY DEFINER)
  complete_overdue_exam_session ← write, atomic: close past-deadline mock_exam OR internal_exam OR vfr_rt_exam session, grades saved `quiz_session_progress` answers via `_grade_session_progress` then scores via `_score_graded_session`; never raises on an unusable config.question_ids (the start RPCs PERFORM it): such a session completes with score 0 and audit reason `overdue_config_unusable` (migration 20261004000400, #1026), audit exam.expired / internal_exam.expired / vfr_rt_exam.expired (idempotent; widened in mig 063 / 20260429000008, extended for vfr_rt_exam in mig 102; last_active_at stamped by trigger on quiz_sessions.ended_at update; mig 092)
  start_internal_exam_session(p_code, p_declaration_version DEFAULT NULL) ← write, student: sitting code requires `exam_sitting_entries.admitted_at` (`not_admitted`) and a mode-matched version (`declaration_required` when omitted, `invalid_declaration_version` when wrong), migs `20261129000410`, `20261129000420`, #1778; validate & consume code, auto-complete overdue prior session, build question set from exam config, atomic code consumption via WHERE-clause race guard; soft-deletes the caller's active discovery sessions, then raises 'another_session_active' if any other active session remains outside same-subject internal_exam (mig 139, #1011); raises 'not_enrolled' before any subject-scoped read (mig `20261028001000`, #1637); active-user gate precedes the code lookup (mig `20261109000200`, #1024)
  end_internal_attempt       ← write, staff (admin or the sitting's invigilator): ends a running `internal_exam` attempt as a void (`ended_at` + `voided_at`, `correct_count` 0, no score, no grading) with `end_reason` misconduct|technical + required `end_reason_text` 1..500; technical also voids the consumed code (`void_reason` `attempt_ended_technical`); misconduct leaves the code consumed, unvoided; audit `internal_exam.attempt_ended` (ids + reason, no text); tokens `not_authenticated`, `not_staff`, `invalid_input`, `sitting_not_found`, `sitting_not_open`, `attempt_not_running` (also any end past the deadline, `private.session_deadline`, except a misconduct end by an admin: past the deadline only an admin may end as misconduct)
  end_finished_attempt_misconduct ← write, admin-only: voids a FINISHED internal_exam attempt started from a sitting entry as misconduct (a legacy code with sitting_entry_id NULL raises sitting_not_found: a finished legacy attempt cannot be ended as misconduct; an UNFINISHED attempt on it can be voided via void_internal_exam_code, which raises cannot_void_finished_attempt on an ended session) (voided_at, score/passed NULL, correct_count 0, end_reason misconduct + required text; ended_at kept; code stays consumed, not voided; `student_responses` rows kept and excluded from progress by `counted_student_responses`; fsrs_cards.last_was_correct recomputed outside vfr_rt_exam sessions); sets `end_actor` 'admin'; audit internal_exam.attempt_ended {sitting_id, student_id, reason, was_finished:true} (mig 20261130000900)
  void_internal_exam_code    ← write, admin-only: void unconsumed code or active session (sets session.ended_at and voided_at, score_percentage/passed NULL; mig 20261128000100), audit internal_exam.code_voided; refuses the reserved token `attempt_ended_technical` with `invalid_input` (mig 20261130000500)
  record_internal_exam_code_emailed ← write, admin-only: stamp `emailed_at = now()` on the code row + audit an admin emailing an internal exam code to a student (SECURITY DEFINER, mig 110; `emailed_at` column + stamp added in mig 20260629000900 / #905); guard set mirrors void_internal_exam_code per security.md rule 11b; no direct client call — callers: Server Actions `sendInternalExamCodeEmail` (one code, legacy or sitting) and `emailSittingCodes` (every sent code of a sitting, chunks of 50, sequential; RPCs in parallel within each chunk), both best-effort after the send
  soft_delete_syllabus_item  ← write, admin-only: soft-delete an easa_subjects/topics/subtopics row, refused while in use, audit syllabus.item_deleted (mig 20261107000100)
  record_login_instructions_sent   ← write, admin-only: stamp `users.login_instructions_sent_at = now()` + `temp_password_expires_at = now() + 7 days` (marker, see `users` columns) on a student/instructor row in the admin's org + audit `user.login_instructions_sent` (SECURITY DEFINER, mig 20260925000100, login-instructions-email feature); guard set mirrors record_internal_exam_code_emailed per security.md rule 11c
  set_user_identity          ← write, admin-only: name and date of birth, each when given, of one live same-org user; the triggers on `users` check and record the change (caller-rights wrapper of `private.set_user_identity`, migs 20261223000100, 20261223000300 #2319)
  get_identity_step          ← read, any signed-in user: 'step' | 'exam' | 'done' | NULL for the identity step (SECURITY INVOKER, mig 20261223000100 #2319)
  set_user_enrolments        ← write, admin-only: replace one same-org user's active course enrolments with `p_course_ids` (soft-deletes the rest, inserts missing; `NULL` keeps the current set), audit `user.enrolments_changed`; for a non-admin/instructor target, on every call soft-deletes (`deleted_at`, `active_device_id` NULL) its open `quiz_sessions` and clears `saved_at` of its saved quizzes whose `subject_id` or `config.question_ids` fall outside the final enrolment set (SECURITY DEFINER, mig 20261027000100 #1635, mig 20261028000500 #1637)
  create_student_group       ← write, admin-only: insert an org-scoped group (trimmed name 1-80, description ≤500), audit `student_group.created`; `group_name_taken` on a case-insensitive active-name clash (SECURITY DEFINER, mig 20261115000200 #1776)
  update_student_group       ← write, admin-only: rename/redescribe an active same-org group under a row lock, audit `student_group.updated` only when something changed (SECURITY DEFINER, mig 20261115000200 #1776)
  delete_student_group       ← write, admin-only: soft-delete a group and all its active memberships in one transaction, audit `student_group.deleted` (SECURITY DEFINER, mig 20261115000200 #1776)
  add_student_group_members  ← write, admin-only: add 1..500 distinct active same-org students to a group (all-or-nothing, already-active skipped), returns rows added, audit `student_group.members_added` (SECURITY DEFINER, mig 20261115000300 #1776)
  remove_student_group_members ← write, admin-only: soft-delete the active memberships of 1..500 distinct ids (deactivated users allowed), returns rows removed, audit `student_group.members_removed` (SECURITY DEFINER, mig 20261115000300 #1776)
  get_student_groups_with_counts ← read, admin-only: active same-org groups with `description`, `active_count` / `deactivated_count` of active-membership students (deactivated students keep memberships; `users.deleted_at` read per §15 (e)), ordered by `lower(name)`, then `id`; no audit row (SECURITY DEFINER, mig 20261115000500 #1776)
  create_exam_sitting        ← write, admin-only: create a scheduled sitting (details only; UTC day not in the past, same-org active admin/instructor invigilator), audit `exam_sitting.created` (SECURITY DEFINER, mig 20261116001200 #1777)
  update_exam_sitting        ← write, admin-only: change time, mode, materials (scheduled only; materials not sent by product code, Decision 260) or invigilator (scheduled or open); re-stamps unused codes on a time change, returns `notify_code_ids`, `old_scheduled_at` and `old_mode` (from the locked row) and `new_scheduled_at` and `new_mode` (the committed values; mig `20261119000600`); audit `exam_sitting.updated` / `exam_sitting.invigilator_reassigned` (SECURITY DEFINER, mig 20261116001300 #1777)
  start_exam_sitting         ← write, staff: admin or the sitting's invigilator (`sitting_staff_guard` + `sitting_invigilator_check`), mig 20261129000200 #1778: scheduled to open; `sitting_not_due` before the sitting's UTC day; lazy-closes expired sittings, prunes, re-stamps codes; audit `exam_sitting.started` (SECURITY DEFINER, mig 20261116001400 #1777)
  close_exam_sitting         ← write, staff: admin or the sitting's invigilator (`sitting_staff_guard` + `sitting_invigilator_check`), mig 20261129000200 #1778: open to closed, settles overdue attempts first (up to 25 per settle call) (mig 20261204000200 #1939), raises `attempts_running` while `private.sitting_running_count` > 0 (mig 20261215001200 #1397; the automatic close never raises), voids unused codes (`sitting_closed`); audit `exam_sitting.closed` (SECURITY DEFINER, mig 20261116001500 #1777)
  cancel_exam_sitting        ← write, admin-only: soft-delete a scheduled or open sitting with no attempts, voids unused codes (`sitting_cancelled`), returns `notify_code_ids`; audit `exam_sitting.cancelled` (SECURITY DEFINER, mig 20261116001600 #1777)
  add_exam_sitting_candidates ← write, admin-only: add up to 500 users and up to 50 groups, at least one in total (server-side expansion, deactivated members skipped), at most 500 live candidates; audit `exam_sitting.candidates_added` (SECURITY DEFINER, mig 20261116001700 #1777)
  remove_exam_sitting_candidates ← write, admin-only: soft-delete 1..500 candidates, their entries, void unused codes (`entry_removed`); `candidate_has_attempt` when a code was consumed; audit `exam_sitting.candidates_removed` (SECURITY DEFINER, mig 20261116001800 #1777)
  remove_exam_sitting_entries ← write, admin-only: soft-delete 1..2000 entries, void unused codes (`entry_removed`); `entry_has_attempt` when a code was consumed; audit `exam_sitting.entries_removed` (SECURITY DEFINER, mig 20261116001900 #1777)
  list_exam_sittings         ← read with lazy close, admin-only: sittings by scope upcoming (scheduled) / open / past (closed) / cancelled with counts and invigilator name (reads `users` without `deleted_at`, §15 (f)), using the effective status (a day-ended scheduled sitting reads as cancelled, a day-ended open one as closed, `closed_at` = day end − 1 µs for a day-ended open sitting (stored `closed_at` otherwise), NULL for cancelled; `ended_automatically` true) for the returned status, scope filter, `total_count` and `entries_absent`; `entries_finished` excludes voided/ended-by-invigilator sessions and consumed voided codes; `entries_ended` (after `entries_absent`) counts entries with a consumed live code whose code or live session is voided (roster status `voided_attempt`; misconduct, technical and admin void), disjoint from finished; entries running or discarded (session soft-deleted, code unvoided) count in no bucket (migs 20261130000700, 20261130000910); counts converge as the lazy close (cap 3) catches up; write-on-read (SECURITY DEFINER, migs 20261116002000, 20261118000100, 20261118000200 #1777, 20261130000700, 20261130000910 #1778)
  get_exam_sitting_summary   ← read with lazy close, settle of overdue attempts (up to 25 per settle call) (mig 20261204000200) and prune, admin-only: counts and `pending_removal_notices` for one sitting, any status; write-on-read. `pending_removal_notices` = emails waiting over `private.pending_notice_rows`: one per student for a cancellation, one per entry for a removal; all waiting, one Send delivers whole students up to 200 rows (one student above 200 is sent whole) (SECURITY DEFINER, mig 20261116002100, redefined mig 20261117001200, 20261119000500 #1777)
  get_pending_removal_notices ← read, admin-only: auto-removed entries and emailed unconsumed codes of a cancelled sitting (`kind` `entry_auto_removed` | `sitting_cancelled`, `code_id`) without a `notice_emailed` record, for deliverable students only (`private.pending_notice_rows`); whole students up to 200 rows, ordered by user (the first student is always returned whole) (SECURITY DEFINER, mig 20261116002200, redefined mig 20261117001000, 20261119000400 #1777); callers: `git grep -nF 'get_pending_removal_notices' -- apps/web ':!*.test.*'`
  private.pending_notice_rows ← helper `(p_org, p_sitting_id, p_cancelled)`: deliverable pending notices (active user in the org, `email <> ''`); SECURITY INVOKER; EXECUTE revoked from PUBLIC, anon, authenticated; callers: `git grep -nF 'private.pending_notice_rows(' -- supabase/migrations` (mig 20261119000300 #1777)
  list_exam_sitting_people   ← read, admin-only: addable students (not live candidates) filterable by name/email, group, course, status; paged (SECURITY DEFINER, mig 20261116002300 #1777)
  get_exam_sitting_group_add_counts ← read, admin-only: active and deactivated members of a group not yet candidates (SECURITY DEFINER, mig 20261116002400 #1777)
  get_exam_sitting_same_day_people ← read, admin-only: candidates with a live entry in another scheduled or open sitting on the same UTC day (SECURITY DEFINER, mig 20261116002500 #1777)
  record_exam_sitting_notice ← write, admin-only: one `exam_sitting.notice_emailed` audit row per emailed code or entry; kinds `changed` (unvoided codes), `cancelled` (cancelled sitting), `sitting_cancelled` (emailed, unconsumed codes voided `sitting_cancelled`), `entry_auto_removed` (SECURITY DEFINER, mig 20261116002600, kind `sitting_cancelled` mig 20261117001100 #1777); callers: `git grep -nF 'record_exam_sitting_notice' -- apps/web ':!*.test.*'`
  add_exam_sitting_entries   ← write, admin-only: explicit student x subject pairs (<=1000 distinct per call, <=2000 live per sitting) into a scheduled or open sitting; returns counts per skip reason and `skipped` (<=50, `detail_at`); audit `exam_sitting.entries_added` (SECURITY DEFINER, mig 20261117000400 #1777)
  issue_sitting_exam_codes   ← write, admin-only: one code per entry from the issue plan, prunes passed entries first, voids and replaces expired unused codes (`reissued_after_expiry`); returns counts only; audit `internal_exam.code_issued` (SECURITY DEFINER, mig 20261117000500 #1777)
  void_sitting_code          ← write, admin-only: voids ONE unused code of an editable sitting (sitting lock `true`); reason btrim 1..500, and not a system token (`sitting_closed`, `sitting_cancelled`, `entry_removed`, `reissued_after_expiry`, `passed_elsewhere`, `attempt_ended_technical`), else `invalid_input`; `code_not_found` (unknown, foreign sitting, removed entry), `code_voided`, `code_in_use` (consumed); returns `code_id`; audit `internal_exam.code_voided` via `private.void_unused_sitting_codes` (SECURITY DEFINER, mig 20261118000300 #1777)
  get_exam_sitting_issue_preview ← read, admin-only: what issue would do (`count`, `students_to_issue`, <=200 `detail` rows); no prune, no write (SECURITY DEFINER, mig 20261117000600 #1777)
  get_exam_sitting_subject_eligibility ← read, admin-only: one row per subject with a live enabled exam config, counts per pair state over the picked people, detail columns for one person (SECURITY DEFINER, mig 20261117000700 #1777)
  list_exam_sitting_roster   ← read, admin-only: live candidates with entries, codes and attempts as jsonb; `p_show` all, needs_code, not_emailed (unused, unexpired code never emailed), has_attempts; paged; any sitting status; entry `status` `voided_attempt` also when the session `voided_at` is set, `end_reason` per entry, `end_reason_text` and `end_actor` (SECURITY DEFINER, migs 20261117000800 #1777, 20261130000700, 20261130000894, 20261204000100 #1778)
  list_my_invigilation_sittings ← read, staff (admin: org; instructor: own sittings): `p_scope` today|upcoming|past (UTC day), `p_limit` 1..100, `p_offset`; effective status; live counts; lazy close; tokens: not_authenticated, not_staff, invalid_input (SECURITY DEFINER, mig 20261129000100 #1778)
  get_invigilation_sitting   ← read, staff: one sitting with live counts, `day_ended`, `not_due`; lazy close; settles its overdue attempts, up to 25 per settle call (write-on-read, mig 20261204000200); tokens: not_authenticated, not_staff, sitting_not_found (SECURITY DEFINER, mig 20261129000100 #1778)
  admit_sitting_entry        ← write, staff: admin or the sitting's invigilator (`sitting_staff_guard` + `sitting_invigilator_check`, locked invigilator re-check); sitting must be open; records ID check + admission in one call; returns void; idempotent (no second audit row); audit `exam_sitting.entry_admitted` (metadata `remote` = sitting mode); tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_closed, sitting_day_ended, sitting_not_open, entry_has_attempt (refused when a consumed code's attempt exists; voided and discarded (soft-deleted) attempts do not count) (SECURITY DEFINER, mig 20261129000300 #1778)
  add_attempt_note           ← write, staff: note on a session of an invigilated internal exam; `private.invigilated_attempt` then `private.lock_open_sitting` (sitting `FOR SHARE`, locked invigilator re-check, then `sitting_not_open`; sitting open or closed); text trimmed of space/tab/CR/LF/FF/VT, 1-1000; audit `exam_attempt.note_added` (ids only); tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open (SECURITY DEFINER, mig 20261130000300 #1778)
  extend_internal_attempt    ← write, staff: `p_seconds` 300/600/900, `p_reason` trimmed 1-500; same guards as `add_attempt_note` (sitting open or closed); `quiz_sessions` `FOR UPDATE` after the sitting `FOR SHARE`; refused for an ended, voided, no-limit or past `started_at` + limit + extra (no grace) attempt; `extra_seconds` + `p_seconds` > 1800 refused; returns the new `extra_seconds`; `time_limit_seconds` unchanged; audit `internal_exam.time_extended` (reason text stored there only); tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, attempt_not_running, extension_limit. mig `20261203000400`, #1778
  add_sitting_incident       ← write, staff: incident on an open or closed sitting; category allow-list, text trimmed of space/tab/CR/LF/FF/VT, 1-1000; audit `exam_sitting.incident_added` (id + category); same tokens (SECURITY DEFINER, mig 20261130000300 #1778)
  edit_attempt_note          ← write, staff: author or org admin; in place, sets `edited_at`/`edited_by`; text trimmed of space/tab/CR/LF/FF/VT, 1-1000; unchanged text writes nothing; audit `exam_attempt.note_edited`; tokens as add + note_not_found, not_author (author check before the deleted check) (SECURITY DEFINER, mig 20261130000300 #1778)
  delete_attempt_note        ← write, staff: author or org admin; soft delete; audit `exam_attempt.note_deleted`; same tokens, no invalid_input on text (SECURITY DEFINER, mig 20261130000300 #1778)
  list_attempt_notes         ← read, staff: live notes of one session, oldest first, `LIMIT 500`; `private.invigilated_attempt`, no lock; author and editor names (`Unknown` if missing), `edited_at`, `total_count`; tokens: not_authenticated, not_staff, invalid_input, sitting_not_found (SECURITY DEFINER, mig 20261130000400 #1778)
  list_sitting_incidents     ← read, staff: live incidents of one sitting, newest first, `LIMIT 500`; `private.sitting_invigilator_check`, no lock; `category`, `incident_text`, author and editor names, `edited_at`, `total_count`; tokens: not_authenticated, not_staff, invalid_input, sitting_not_found (SECURITY DEFINER, mig 20261130000400 #1778)
  edit_sitting_incident      ← write, staff: author or org admin; in place, sets `edited_at`/`edited_by`; category allow-list, text trimmed of space/tab/CR/LF/FF/VT, 1-1000; unchanged category and text write nothing; audit `exam_sitting.incident_edited` (incident id + category); tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, not_author, incident_not_found (author check before the deleted check) (SECURITY DEFINER, mig 20261130000400 #1778)
  delete_sitting_incident    ← write, staff: author or org admin; soft delete; audit `exam_sitting.incident_deleted` (incident id); tokens as edit, no category or text validation (SECURITY DEFINER, mig 20261130000400 #1778)
  list_invigilation_roster   ← read, staff: (trailing `end_reason`, `end_reason_text`, mig `20261130000600`, `end_actor`, mig `20261130000892`, `ended_at`, `email`, `code`, `code_expires_at`, `code_emailed_at`, mig `20261203000200`, trailing `extra_seconds` = `COALESCE(q.extra_seconds, 0)`, mig `20261203000400`; `time_limit_seconds` stays the base limit) entries with status, progress counts, score; no answers; `email` is admin only (NULL for instructors); `code` goes to an admin or the sitting's assigned invigilator, mig `20261215001100`, Decision 337 (only while unvoided and consumed or unexpired, Decision 255); `ended_at`, `code_expires_at`, `code_emailed_at` for all staff (Decision 299); `p_limit` 1..500; `session_id`, `started_at`, `total_questions`, `answered_count`, `time_limit_seconds`, `last_activity`, `score`, `passed` are NULL for an entry with no session; `answered_count` is 0 for a session with no saved answers; `id_checked_at`, `admitted_at` (NULL until admitted); `note_count` (live notes of the entry's session, 0 without a session); tokens: not_authenticated, not_staff, sitting_not_found, invalid_input (SECURITY DEFINER, mig 20261129000100 #1778)
  get_sitting_birth_dates    ← read, staff: role, date of birth and time of confirmation of each candidate of one sitting (caller-rights wrapper of `private.get_sitting_birth_dates`, mig `20261223000200`, #2319, Decision 399)
  get_invigilation_report_session ← read, staff: one ended attempt of an invigilated internal_exam sitting (admin: any org sitting): subject, student name, counts; `correct_count`, `score_percentage`, `passed` NULL when voided (SECURITY DEFINER, mig `20261203000300`, #1924)
  list_invigilation_report_answers ← read, staff: the attempt's answer rows by `answered_at, id`; page with `fetchAllRpcRows` (mig `20261203000300`)
  list_invigilation_report_questions ← read, staff: question text and options (no key) for the session's answered ids among at most 500 given ids (others omitted; empty, NULL or more than 500: `invalid_input`) (mig `20261203000300`)
  get_invigilation_report_answer_keys ← read, staff: MC `correct_option_id` plus non-MC keys (short_answer, dialog_fill, ordering, diagram_label) in one set; §15 carve-out (mig `20261203000300`)
  list_invigilation_report_extensions ← read, staff, SECURITY DEFINER: the attempt's `internal_exam.time_extended` audit rows by `created_at, id` as `(id, added_seconds, reason, granted_by_name, created_at)`; granter name per §15 (f), org-scoped; a granter outside the org shows `Unknown`; partial index `idx_audit_events_time_extended` (mig `20261205000100`, #1951)
  list_exam_sitting_removed_entries ← read, admin-only: auto-removed entries, newest first, <=200, `total_count`; any sitting status (SECURITY DEFINER, mig 20261117000900, redefined mig 20261119000800 #1777)
  list_my_active_internal_exam_codes ← read, student: own unconsumed/unvoided internal-exam codes, unexpired or of a scheduled sitting whose day has not ended, WITHOUT the plaintext `code` column (closes #577; replaces direct SELECT after student policy was dropped in mig 20260521000004); active-user gate added mig 20260824000200; `admitted` (`sitting_entry_id IS NULL OR admitted_at IS NOT NULL`) added mig 20261129000300 #1778
  list_my_internal_exam_history ← read, student (returns `voided_at`, mig 20261128000100; `end_reason`, mig 20261130000800): own internal_exam quiz_sessions history; computes per-subject `attempt_number` via row_number() in SQL over sessions whose consumed code is not voided, NULL otherwise (closes #579; mig `20261130000910`); `answered_count` counts DISTINCT questions and active-user gate added, both mig 20260824000200; `end_actor`, mig 20261130000893 (kept, mig `20261130000910`)
  start_vfr_rt_exam_session  ← write, student: VFR Radiotelephony mock exam start; samples 3 parts (short_answer, dialog_fill, and Part 3 = 2 random questions per Part 3 subtopic of type multiple_choice / ordering / diagram_label, grouped by subtopic sort_order — migration 20260929000200), reads exam_configs.parts_config (mig 099); idempotent resume for in-flight sessions (mig 099); single-active-session guard raises 'another_session_active' if a non-vfr_rt_exam active session exists (mig 140, #1011); raises 'not_enrolled' before any subject-scoped read (mig `20261028000900`, #1637)
  get_vfr_rt_exam_questions  ← read, student: type-aware, answer-key-stripped question reads for a caller-owned vfr_rt_exam session (p_session_id); derives question IDs server-side from the session's frozen config.question_ids, callable in-flight AND post-exam; strips canonicals/synonyms/dialog_template details + explanation fields, shuffles MC options (mig 099b; session-derived signature + explanation strip in mig 105, #833/#840); dialog_fill strip delimiter-hardened (mig 127) behind the mig-125 delimiter CHECK (#951); ordering items shuffled `{id,text}` and diagram_label zones + shuffled labels without `answer`, plus subtopic_code (migration 20260929000300); raises `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'` (mig `20261219000300`)
  get_vfr_rt_exam_results    ← read, student: fetch answer key + per-question explanations + grading breakdown per part (mig 103; explanations added in mig 106, #840); gated to owner + ended session only, and refused with `live_exam_in_progress` while the caller has a live internal exam (mig `20261215000400`, #1397) — the single post-completion reveal point for answer keys (reads from questions.correct_option_id, mig 115, #823); ordering key {correct_order, items}, diagram_label key {answer, zones, labels} (migration 20260929000500)
  get_question_authoring_fields ← read, admin-only: fetch answer-key columns (canonical_answer, accepted_synonyms, dialog_template, blanks_config, correct_option_id) and both explanation columns (explanation_text, explanation_image_url; mig `20261215000700`, #1397) for the question authoring UI; privilege-layer complement to column REVOKE (mig 094b / 114, #823); returns correct_option_id for MC questions
  _vfr_rt_exam_part_scores   ← read (STABLE SQL helper, EXECUTE revoked from PUBLIC/anon/authenticated): per-part percentages of a vfr_rt_exam session from stored quiz_session_answers; per-question credit = LEAST(correct rows ÷ blanks / items / zones, 1); a question with broken bank data (`_question_is_broken`) is left out of its part; a part whose every drawn question is broken, or with none drawn, is NULL = not counted, while an all-wrong or unanswered part is a real 0 (#1450) (migrations 20261004000060, 20261110000100); callers: `git grep -nF '_vfr_rt_exam_part_scores' -- supabase/migrations`, read against each caller's latest definition (migration 20260929000100)
  normalize_answer           ← read (IMMUTABLE SQL helper): normalize free-text answer for grading (trim, lowercase, collapse hyphens/underscores, strip punctuation, trim again to remove stray edge spaces, preserve diacritics); callers: `git grep -n 'normalize_answer(' -- supabase/migrations` (mig 101, final trim added mig 128 / #921)
  answer_matches             ← read (IMMUTABLE, PARALLEL SAFE plpgsql helper): typo-tolerant comparison of a student answer against a candidate (canonical or synonym) — exact after normalization, plus Levenshtein ≤ 1 for CANDIDATE words of 5+ characters (the floor reads the candidate, so a shorter student token can still match a longer candidate — `answer_matches('limb','climb')` is true; single adjacent transposition counted as 1 edit, whole-answer budget 2), and **any token containing a digit must match exactly**; normalizes BOTH arguments itself (normalize_answer is idempotent); reads no table, so it is not an answer oracle; EXECUTE REVOKEd from PUBLIC, anon, authenticated — reachable only as the postgres owner from the SECURITY DEFINER text graders, directly or through the SECURITY INVOKER `_answer_feedback` helper (migration 20261020000300), plus service_role (mig 158)
  save_quiz_answer           ← write, student: store one in-progress answer in quiz_session_progress (time = GREATEST); `(p_session_id, p_question_id, p_answer jsonb, p_time_spent_ms int, p_device_id uuid, p_seq int DEFAULT NULL)`, returns text `applied` / `duplicate` / `stale`; guards via `_lock_session_for_progress`; `p_question_id = ANY(config.question_ids)` membership check before the `questions` read (§15 carve-out); raises `question_not_in_session` / `invalid_time_spent` / `invalid_answer` / `session_config_malformed`; with `p_seq` (`invalid_device` when `p_device_id` is NULL, `invalid_sequence` when < 1) the save applies only when the stored `answer_device_id` differs from `p_device_id` or the stored `answer_seq` is lower, equal = `duplicate`, lower = `stale` (nothing written); `p_seq` NULL = legacy unordered write, columns untouched (migration 20261002000400, 20261217000100, #1026, #2210)
  save_quiz_position         ← write, student: set `quiz_sessions.current_index` + `pinned_question_ids`, optional time for the question being left (answer untouched); `(p_session_id, p_current_index, p_pinned_question_ids uuid[], p_device_id, p_question_id DEFAULT NULL, p_time_spent_ms DEFAULT NULL)`; raises `invalid_position` / `question_not_in_session` / `invalid_time_spent` / `session_config_malformed` (migration 20261002000500, #1026)
  claim_quiz_session         ← write, student: set `quiz_sessions.active_device_id` (takeover — every `_lock_session_for_progress` guard except the device check); `(p_session_id, p_device_id)`, returns void; raises `invalid_device` on NULL device (migration 20261002000600, #1026)
  save_quiz_for_later        ← write, student: park an open practice quiz — `UPDATE quiz_sessions SET deleted_at = now(), saved_at = now(), active_device_id = NULL`; `(p_session_id, p_device_id)`, returns void; guards via `_lock_session_for_progress`; practice modes only; max 20 saved per student under `pg_advisory_xact_lock(hashtext(student_id::text))`; idempotent when the caller's row already has `saved_at` set; raises `unsupported_session_mode` / `saved_quiz_limit_reached`; writes `quiz_session.saved` (none on the idempotent re-save) (migrations 20261003000200, 20261008000100, #1026, #1486)
  resume_saved_quiz          ← write, student: revive a saved quiz on the same session id — `UPDATE … SET deleted_at = NULL, saved_at = NULL, active_device_id = p_device_id`; `(p_session_id, p_device_id)`, returns void; arbiter is `uq_one_active_session_per_student` (`unique_violation` → `another_session_active`); also soft-deletes the caller's abandoned `discovery` rows; raises `invalid_device` (NULL device) / `not_authenticated` / `user_not_found_or_inactive` / `session_not_found` / `session_not_saved`; the caller's own open (`saved_at` NULL, `deleted_at` NULL, `ended_at` NULL) `quick_quiz` / `smart_review` row resumes idempotently (claims `active_device_id`), while an ended, discarded or non-practice row still raises `session_not_saved`; writes `quiz_session.resumed` with metadata `already_active` (migrations 20261003000200, 20261008000100, #1026, #1486)
  discard_saved_quiz         ← write, student: `UPDATE quiz_sessions SET saved_at = NULL` on the caller's saved row (row stays soft-deleted); `(p_session_id)`, returns void; raises `not_authenticated` / `user_not_found_or_inactive` / `session_not_found` (also when the row is not saved); writes `quiz_session.saved_discarded` (migrations 20261003000200, 20261008000100, #1026, #1486)
  get_restored_feedback      ← read, student, STABLE, SECURITY DEFINER: `{feedback:[{...check_* feedback keys, question_id, question_type}]}` for every answered row (`quiz_session_progress.answer IS NOT NULL`) of the caller's own open (`ended_at`/`deleted_at` null) practice session (smart_review/quick_quiz); unanswered questions get nothing; graded through `_answer_feedback`; a row whose stored shape no longer matches the question type, or that cannot be graded, is skipped with a WARNING; no device check (same as `get_quiz_progress`); §15 carve-out (questions via frozen `config.question_ids`); writes nothing; raises `not_authenticated` / `user_not_found_or_inactive` / `session_not_found` / `unsupported_session_mode` / `session_config_malformed` (migrations 20261020000300–20261020000500, #1549)
  get_quiz_progress          ← read, student, STABLE: `{status: open|ended|saved|discarded, mode, current_index, pinned_question_ids, active_device_id, answers[{question_id, answer, time_spent_ms, answered_at}]}`; own sessions only (`student_id = auth.uid()`), works for ended/saved/discarded; no answer key, no correctness; raises `not_authenticated` / `user_not_found_or_inactive` / `session_not_found`; `answers` is `[]` for an ended, saved or discarded session while `private.live_exam_mode() = 'internal_exam'` (migrations 20261002000600, 20261003000300, #1026; 20261215000800, #1397)
  _answer_feedback ← internal helper, SECURITY INVOKER, STABLE, (p_q questions, p_answer jsonb) → immediate-feedback jsonb for every question type; raises the per-type grading tokens of `check_quiz_answer` / `check_non_mc_answer`; reads no table; EXECUTE revoked from PUBLIC/anon/authenticated; called by `check_quiz_answer`, `check_non_mc_answer`, `get_restored_feedback` (migrations 20261020000300/0400/0500/0600, #1549)
  _lock_session_for_progress / _validate_progress_answer / _save_progress_row ← internal helpers, EXECUTE revoked from PUBLIC/anon/authenticated (migration 20261002000300, #1026): `_lock_session_for_progress` = shared guard set + `FOR UPDATE` session lock (raises `not_authenticated`, `user_not_found_or_inactive`, `session_not_found`, `session_saved` (migration 20261003000300, checked before `session_discarded`), `session_discarded`, `session_ended`, `unsupported_session_mode`, `session_expired` past `private.session_deadline`, mig `20261130000200`, `session_taken_over`); `_validate_progress_answer` = per-question-type answer-shape check; `_save_progress_row` = validated upsert for callers that already checked membership (the check RPCs)
  finish_quiz_session        ← write, student: end a quiz from its saved progress, every mode except discovery; `(p_session_id, p_device_id)`, returns `{results, total_questions, answered_count, correct_count, score_percentage, passed}` (+ `expired:true` past deadline + `extra_seconds` + 30 s grace via `private.session_deadline(started_at, time_limit_seconds, extra_seconds)` (mig `20261130000100`, SECURITY INVOKER, `search_path = public, pg_temp`, EXECUTE revoked from PUBLIC, anon, authenticated; returns `started_at + (time_limit_seconds + COALESCE(extra_seconds, 0) + 30 s)`, NULL start or limit gives NULL); vfr_rt_exam adds `session_id, part1_pct, part2_pct, part3_pct, passed_overall`); lock `student_id = auth.uid() FOR UPDATE` without a `deleted_at` filter; raises `not_authenticated`, `user_not_found_or_inactive`, `session_not_found`, `session_saved`, `session_discarded`, `unsupported_session_mode`, `session_taken_over` (live session only: past deadline + `extra_seconds` + 30 s the device check is skipped, #1753), `session_config_malformed` (config.question_ids not an array); an ended session replays its stored result (no device check, `answered_count` = distinct questions) and raises `live_exam_in_progress` instead while the caller has a live internal exam (mig `20261215000500`, #1397); for a voided attempt `results` is `[]` and `score_percentage` is NULL (mig `20261219000150`); audit `exam.completed` / `internal_exam.completed` / `vfr_rt_exam.completed` / `quiz_session.batch_submitted` by mode, `*.expired` with reason `submission past grace period`; a vfr_rt_exam replay takes its part scores from the latest `vfr_rt_exam.completed` / `.expired` event carrying all three part keys, else `_vfr_rt_exam_part_scores` (migrations 20261004000300, 20261110000300, 20261110000400, 20261130000100, #1026, #1450, #1753, #1778)
  _grade_session_progress / _score_graded_session ← internal helpers, EXECUTE revoked from PUBLIC/anon/authenticated (#1026): `_grade_session_progress` grades the caller's answered progress rows for `config.question_ids` through the five `_grade_record_*` graders (vfr_rt_exam MC inline, no fsrs write); an ordering that is not a full permutation, a diagram with a repeated zone/label, or a grader `RAISE`, data exception or constraint violation (SQLSTATE P0001, class 22, class 23) skips that question with a `RAISE WARNING` and it counts unanswered; a question with broken bank data is not graded (migration 20261004000100). `_score_graded_session` = DISTINCT-question partial credit (exams ÷ total_questions minus broken questions, practice ÷ answered; mock_exam incomplete fails; all questions broken → score 0, not passed) or vfr part scores: pass = every counted (non-NULL) part >= 75, score = mean of counted parts, no counted part → score 0, not passed (migrations 20261004000200, 20261110000100). `complete_overdue_exam_session` `overdue_config_unusable` still stores real 0/0/0 and passed false. `results` lists graded rows only.
  _question_is_broken        ← read (IMMUTABLE SQL helper, EXECUTE revoked from PUBLIC/anon/authenticated): true when a question's own columns make it ungradable or unwinnable for every answer — MC key not among `options`; short_answer canonical and every synonym normalize to ''; dialog_fill blank not an object, `index` missing or not `^\d{1,4}$`, duplicate `index`, `canonical` NULL, `synonyms` present and not an array, or canonical and every synonym normalize to ''; ordering / diagram_label never (CHECK-enforced). Reads no answer (migration 20261004000050, #1026)
  soft_delete_question       ← write, sets deleted_at
  get_student_progress       ← read, aggregated progress view
  get_daily_activity         ← read, analytics: daily answer counts (zero-filled); active-user gate added mig 20260824000300 (reads counted_student_responses — voided sessions excluded, mig 20261130000850)
  get_subject_scores         ← read, analytics: avg scores by subject; active-user gate + `deleted_at IS NULL` on quiz_sessions added mig 20260824000300
  get_question_counts        ← read, per-(subject, topic, subtopic) question counts; used by admin/exam-config, admin/syllabus, and the student quiz builder (quiz-subject-queries.ts); replaces client-side counting that truncated at the PostgREST 1000-row cap (#614, #668)
  get_random_question_ids    ← read, student: up to N random IDs from the filtered question pool (subject + topic/subtopic OR + unseen/incorrect/flagged UNION, AND-restricted by p_calc_mode {all|only|exclude} on has_calculations, p_has_image {all|only|exclude} on question_image_url presence, and optional p_question_type [NULL = unrestricted; no app caller passes it since #1548]); called by start_practice_quiz (mig `20261020000100`); replaces client-side fetch-shuffle-slice that biased sampling past row 1000 (#679, umbrella #668; calc-mode #837; has-image #864) (reads counted_student_responses — voided sessions excluded, mig 20261130000860)
  get_filtered_question_counts ← read, student: per-(topic, subtopic) counts over the same filtered pool as get_random_question_ids (incl. p_calc_mode, p_has_image, and p_question_type); shares the _filtered_question_pool helper with get_random_question_ids; replaces client-side counting that truncated at 1000 rows (#678, umbrella #668; calc-mode #837; has-image #864; question-type #1003/#1008) (reads counted_student_responses — voided sessions excluded, mig 20261130000860)
  get_discovery_counts       ← read, student: per-(subject, topic, subtopic) multiple-choice counts under each preloaded Discovery filter set — one call while the result is under the 1000-row cap, paged past it; feeds the /app/quiz setup preload (`getDiscoveryCounts`) (#1602) (reads counted_student_responses — voided sessions excluded, mig 20261130000860)
  get_student_mastery_stats  ← read, student: per-(subject) and per-(subject,topic) mastery counts (total=active questions, correct=distinct correct to non-deleted any-status questions); replaces client-side aggregation that truncated at the PostgREST 1000-row cap (#540, umbrella #668) (reads counted_student_responses — voided sessions excluded, mig 20261130000850)
  get_student_streak         ← read, student: current + best daily-practice streak (all-time), computed in Postgres via gaps-and-islands over DISTINCT UTC response dates; replaces client-side computeStreaks over a .limit(10000) read that truncated at the 1000-row cap (#668) (reads counted_student_responses — voided sessions excluded, mig 20261130000850)
  get_student_last_practiced ← read, student: most recent response timestamp per subject (counted responses, any correctness); retires the client-side questionSubjectMap + truncated questions read (#668) (reads counted_student_responses — voided sessions excluded, mig 20261130000850)
  get_daily_subjects         ← read, student: distinct (day, subject_id) pairs the caller answered in the last p_days days (1-365); dashboard day tooltip; active-user gate (reads counted_student_responses — voided sessions excluded, mig 20261130000850)
  record_auth_event          ← write, audit: records auth-related events (user.password_changed, user.password_reset, user.deactivated, user.created) after Server Action mutations. Self-defending: whitelist + role/org checks + best-effort (audit failure does not surface to caller). EXECUTE granted to authenticated, invoked through the acting user's client (not service role) so auth.uid() is the real actor.
  record_consent             ← write, GDPR: inserts one consent row for the caller; idempotent for accepted=true via an EXISTS pre-check on (user_id, document_type, document_version) (mig 085, #386)
  check_consent_status       ← read, GDPR: returns (has_tos, has_privacy) boolean flags for specified document versions
```

### Security Model

```sql
-- SECURITY INVOKER (default): RPC runs as the calling user, RLS applies
-- When to use which: R-FN-01
-- A deactivated caller (users.deleted_at set) with a live JWT reads no student-owned rows: RESTRICTIVE SELECT policies on private.is_active_user() (Decision 151)
CREATE FUNCTION get_student_progress(...)
LANGUAGE plpgsql
AS $$ ... $$;

-- SECURITY DEFINER: RPC runs as owner postgres (BYPASSRLS)
-- get_quiz_questions and finish_quiz_session are both SECURITY DEFINER
-- This function is from before R-FN-02. A new definer function: R-FN-02. Caller check and search_path: R-FN-03.
CREATE FUNCTION finish_quiz_session(...)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Re-implement auth check manually (owner postgres has BYPASSRLS)
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  -- ... rest of function
END;
$$;
```

Migration `20261026000100_definer_search_path_pg_temp.sql` sets `public, pg_temp` on every public and private SECURITY DEFINER function (extension-owned functions excluded).

Rule: R-ACCESS-05, `.claude/skills/supabase-rls/access-rules.md`. `anon` holds no privilege on any public table; `authenticated` holds only the table commands a permitting RLS policy allows (migrations `20260925000200`, `20260925000300`, default privileges too). A new postgres-owned table defaults to `anon` nothing and `authenticated` SELECT only. `anon` and PUBLIC hold EXECUTE on no public function (migration `20260925000400`); a new postgres-owned function defaults to `authenticated` EXECUTE and nothing for `anon`.

### The Core RPCs

#### `get_quiz_questions` — strips correct answers

Widened in **mig 118** (supabase `20260621000100`) to support non-MC question types (`short_answer`, `dialog_fill`) for the VFR RT training practice quiz. The previous body used `CROSS JOIN LATERAL jsonb_array_elements(q.options)`, which silently dropped every row whose `options` is `'[]'` (i.e. all non-MC rows). The correlated-subquery `CASE` form from mig 105 replaces it. Widened again in **mig 145** (VFR RT Phase 5) to add a 16th column `ordering_items_shuffled` for the `ordering` question type. Widened again in **mig 152** (VFR RT Phase 6) to add a 17th column `diagram_config_public` for the `diagram_label` question type.

**Signature change:** `DROP FUNCTION IF EXISTS` required before `CREATE FUNCTION` (RETURNS TABLE widened — same precedent as mig 059, mig 105, and mig 118).

**Active-user gate added (mig 118):** Soft-deleted callers are rejected (`user_not_found_or_inactive`) before the question SELECT — closes the rule-12 gap identified in #883. Mirrors `get_vfr_rt_exam_questions` (mig 105) and `check_quiz_answer` (mig 117). Also note: mig 145 uses the `SELECT … INTO v_org_id FROM users u WHERE u.id = auth.uid()` tenant-scope form (org-scoped read with alias) rather than the `PERFORM 1` active-user-only form; both forms satisfy the same guard.

**Enrolment filter (mig `20261028000300`, #1637):** the questions WHERE adds `AND q.subject_id IN (SELECT private.accessible_subject_ids())`; ids outside the caller's enrolled courses return no rows.

**Live-exam filter (mig `20261219000300`):** while `private.live_exam_mode() = 'internal_exam'`, only ids in `config.question_ids` of the caller's own open `internal_exam` attempt return rows. Other ids return no rows and no error.

**Answer-key stripping guarantees (security.md rule 1):**
- `multiple_choice` — options projected to `{id, text}` only (correct flag dropped), shuffled `ORDER BY random()` inside a correlated subquery.
- `short_answer` — `options` column returns NULL; `canonical_answer` and `accepted_synonyms` are never selected.
- `dialog_fill` — `dialog_template` has every `{{n|canonical; syn...}}` token rewritten to `{{n}}` via `regexp_replace`; `blanks_safe` is `[{index}]` only (`blanks_config` canonicals/synonyms stripped). The strip regex was **delimiter-hardened in mig 126/127 (#951)** — the value class `(?:[^}]|\}(?!\}))*` anchors on `}}` so a stray `}` in a value cannot terminate the strip early; paired with the mig-125 `questions_dialog_fill_template_wellformed` CHECK that forbids such values at INSERT.
- `ordering` — `ordering_items_shuffled` delivers `[{id, text}]` in randomised order (`ORDER BY random()`). The canonical sequence IS the stored array order of `questions.ordering_items`; shuffling destroys it. `ordering_items` itself is REVOKE-gated from `authenticated` (mig 094 omission), so SECURITY DEFINER is the only path. Item `id` values are CHECK-enforced text-derived hashes (`id = ordering_item_id(text)`, mig 20260928000100, #1045). Delivery is never re-sampled away from the canonical order (Decision 106). NULL for non-ordering types.
- `diagram_label` — `diagram_config_public` delivers `{image_ref, zones, labels}`; `answer` (the zone_id→label_id mapping) is **OMITTED entirely** and `labels` are shuffled (`ORDER BY random()`, same primitive as MC/ordering) so label array position cannot correlate back to a zone. `diagram_config` itself is REVOKE-gated from `authenticated` by omission from mig 094's grant (mirrors `ordering_items`, N6). NULL for non-diagram_label types.

```sql
-- Migration 152 — DROP + CREATE (RETURNS TABLE widened, 17th column added)
DROP FUNCTION IF EXISTS get_quiz_questions(uuid[]);

CREATE FUNCTION get_quiz_questions(p_question_ids uuid[])
RETURNS TABLE (
  id                      uuid,
  question_text           text,
  question_image_url      text,
  options                 jsonb,    -- MC only: [{id, text}] shuffled; NULL for non-MC
  subject_code            text,
  topic_name              text,
  subtopic_name           text,
  lo_reference            text,
  difficulty              text,
  explanation_text        text,
  explanation_image_url   text,
  question_number         text,
  question_type           text,     -- 'multiple_choice' | 'short_answer' | 'dialog_fill' | 'ordering' | 'diagram_label'
  dialog_template         text,     -- dialog_fill only: {{n}} markers (canonicals stripped); NULL otherwise
  blanks_safe             jsonb,    -- dialog_fill only: [{index}] (canonicals stripped); NULL otherwise
  ordering_items_shuffled jsonb,    -- ordering only: [{id, text}] shuffled (canonical order hidden); NULL otherwise
  diagram_config_public   jsonb     -- diagram_label only: {image_ref, zones, labels(shuffled)} (`answer` omitted); NULL otherwise
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Active-user + tenant-scope gate (security.md rules 11/12 / #883, #831):
  -- resolve the caller's org in one deleted_at-filtered read — rejects a
  -- soft-deleted caller AND scopes the questions read below.
  SELECT u.organization_id INTO v_org_id
  FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  RETURN QUERY
  SELECT
    q.id,
    q.question_text,
    q.question_image_url,
    -- MC only: strip to {id, text}, shuffle (correlated-subquery, not LATERAL/GROUP BY
    -- which would silently drop non-MC rows whose options is '[]').
    CASE WHEN q.question_type = 'multiple_choice' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', opt->>'id', 'text', opt->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.options) AS opt)
    ELSE NULL END AS options,
    s.code    AS subject_code,
    t.name    AS topic_name,
    st.name   AS subtopic_name,
    q.lo_reference,
    q.difficulty,
    q.explanation_text,
    q.explanation_image_url,
    q.question_number,
    q.question_type,
    -- dialog_fill only: rewrite {{n|...}} tokens to {{n}} markers.
    -- Value class hardened in mig 126 (#951): (?:[^}]|\}(?!\})) anchors on '}}'
    -- so a stray '}' in a value cannot end the strip early and leak a key.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      regexp_replace(q.dialog_template, '\{\{(\d+)\|(?:[^}]|\}(?!\}))*\}\}', '{{\1}}', 'g')
    ELSE NULL END AS dialog_template,
    -- dialog_fill only: blank positions, canonicals/synonyms stripped.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      (SELECT jsonb_agg(jsonb_build_object('index', (b->>'index')::int) ORDER BY (b->>'index')::int)
       FROM jsonb_array_elements(q.blanks_config) AS b)
    ELSE NULL END AS blanks_safe,
    -- ordering only: {id, text} items SHUFFLED (canonical order is the stored
    -- array order — shuffling hides it). No answer key projected. NULL for non-ordering.
    CASE WHEN q.question_type = 'ordering' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', e->>'id', 'text', e->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.ordering_items) AS e)
    ELSE NULL END AS ordering_items_shuffled,
    -- diagram_label only: {image_ref, zones, labels(shuffled)}. `answer` is
    -- OMITTED entirely — it is the answer key. NULL for non-diagram_label.
    CASE WHEN q.question_type = 'diagram_label' THEN
      jsonb_build_object(
        'image_ref', q.diagram_config->'image_ref',
        'zones',     (
          SELECT jsonb_agg(
            jsonb_build_object('id', z.elem->>'id', 'x', z.elem->'x', 'y', z.elem->'y', 'w', z.elem->'w', 'h', z.elem->'h')
            ORDER BY z.ord
          )
          FROM jsonb_array_elements(q.diagram_config->'zones') WITH ORDINALITY AS z(elem, ord)
        ),
        'labels',    (
          SELECT jsonb_agg(
            jsonb_build_object('id', lbl->>'id', 'text', lbl->>'text')
            ORDER BY random()
          )
          FROM jsonb_array_elements(q.diagram_config->'labels') AS lbl
        )
      )
    ELSE NULL END AS diagram_config_public
  FROM questions q
  JOIN easa_subjects  s  ON s.id = q.subject_id
  JOIN easa_topics    t  ON t.id = q.topic_id
  LEFT JOIN easa_subtopics st ON st.id = q.subtopic_id
  WHERE q.id = ANY(p_question_ids)
    AND q.organization_id = v_org_id
    AND q.deleted_at IS NULL
    AND q.status = 'active'
    AND q.subject_id IN (SELECT private.accessible_subject_ids());
END;
$$;

GRANT EXECUTE ON FUNCTION get_quiz_questions(uuid[]) TO authenticated;
```

**Randomization:** MC options, ordering items, and diagram_label labels are all returned in random order via `ORDER BY random()`. Types that don't own a given array return NULL for that column.

#### Completion audit events

**Audit metadata keys (migration 082):** The completion audit event records `answered_count` and `correct_count`, the `*_count` form shared with `complete_overdue_exam_session` and `finish_quiz_session`. (`start_exam_session` emits `exam.started` with pre-answer metadata only.) Migrations before 082 wrote the bare keys `answered` / `correct`; historical `audit_events` rows retain them (append-only, security.md rule 5).

**Event types by mode:** `finish_quiz_session` emits `exam.completed` (`mock_exam`), `internal_exam.completed`, `vfr_rt_exam.completed` or `quiz_session.batch_submitted` (practice modes). Past the +30s grace (+ `extra_seconds` for `internal_exam`) it emits `exam.expired` / `internal_exam.expired` / `vfr_rt_exam.expired` with `reason = 'submission past grace period'`. `complete_overdue_exam_session` emits only the `*.expired` form, with `reason` `overdue_with_answers`, `overdue_zero_answers` or `overdue_config_unusable`. `vfr_rt_exam` events add `part1_pct` / `part2_pct` / `part3_pct`. Derive: `grep -n "event_type\|reason" supabase/migrations/20261130000100_quiz_sessions_extra_seconds.sql supabase/migrations/20261130000200_extra_seconds_deadline_sites.sql`.

#### `start_exam_session` — initiate a `mock_exam` session for a subject

Atomically reads the subject's `exam_configs` row, randomly selects questions per `exam_config_distributions`, creates a `quiz_sessions` row with `mode = 'mock_exam'`, and writes an `exam.started` audit event. Returns the new session id together with the question id list, timing, pass mark, and `started_at` so the caller can compute remaining time from the server clock.

**Purpose:** Called by the `startExamSession` Server Action (`apps/web/app/app/quiz/actions/start-exam.ts`) when a student opens an exam for a subject. Single round-trip — no separate "create then fetch questions" sequence.

**Auto-complete-then-guard sequence (migrations 050 / 052 / 054):** Before checking the duplicate-active-session guard, looks up any same-subject `mock_exam` session for this student past `started_at + (time_limit_seconds + 30 seconds)` and calls `complete_overdue_exam_session` on it. The +30s grace window is the same in `finish_quiz_session` and `complete_overdue_exam_session`, so they agree on whether a session is overdue. A browser-crash exit during a previous attempt cannot indefinitely block the next one — the prior session is closed (with any buffered answers scored) before the duplicate guard runs.

**Org-scope filter (CR 3152802436, migration 054):** Both the overdue-lookup SELECT and the duplicate-active-session EXISTS check filter on `organization_id = v_org_id`. Without this filter, a session created while the student belonged to a previous organization could match here after a transfer, blocking the user from starting an exam in their current org.

**Question selection:** Iterates `exam_config_distributions` rows for the matching `exam_configs` row, ordered by `(topic_id, subtopic_id NULLS LAST)` (migration 046). `NULLS LAST` is load-bearing: subtopic-specific distribution rows are processed before the topic-level catch-all (`subtopic_id IS NULL`) for the same topic, and the running `id != ALL(v_selected_ids)` filter prevents the catch-all from exhausting the subtopic pool. For each distribution row, selects `question_count` ids from `questions` filtered by `subject_id`, `topic_id`, optional `subtopic_id`, `status = 'active'`, `deleted_at IS NULL`, `organization_id = v_org_id`, and `id != ALL(v_selected_ids)` (no cross-distribution duplicates), then `ORDER BY random() LIMIT v_dist.question_count`. RAISEs `not enough active questions for topic ... (subtopic ...)` if any distribution row under-delivers, and RAISEs `distribution total ... does not match configured total_questions ...` if the cumulative selection disagrees with `exam_configs.total_questions`.

**Defense-in-depth invariants:**
- `auth.uid()` check — rejects unauthenticated callers.
- Org-scope guard reads `organization_id` from `users` with `deleted_at IS NULL`; raises `user not found or inactive` otherwise.
- Mode is set as the literal `'mock_exam'` in the `INSERT INTO quiz_sessions` — not derived from a parameter.
- Audit `actor_role` subquery enforces `deleted_at IS NULL` per security.md rule #10 (audit-event subqueries are independent SELECTs and must validate soft-delete unconditionally).
- `SECURITY DEFINER SET search_path = public, pg_temp`.

**Audit event:** `exam.started` on `audit_events`, metadata `{ subject_id, total_questions, time_limit_seconds, pass_mark }`.

**Return shape:** `{ session_id, question_ids, time_limit_seconds, total_questions, pass_mark, started_at }`. `started_at` (added in migration 050) lets the client compute remaining time from the server clock instead of trusting its own local clock at start. The `quiz_sessions.config` JSONB persists `{ question_ids, exam_config_id, pass_mark }`; the row-level `started_at` and `time_limit_seconds` columns are the canonical timing source. The caller validates the payload with `StartExamRpcResultSchema.safeParse()` (`z.object()` default strips unknown keys), so additive return-shape changes do not break existing callers — only renames or removals do.

**Duplicate-active-session hardening (mig 088, #754):** The `uq_active_exam_session` partial unique index on `quiz_sessions` was widened from `(student_id, subject_id)` to `(student_id, organization_id, subject_id)` to align with `uq_internal_exam_session_active` and prevent a cross-org transfer edge case. The RPC now catches the `unique_violation` error (`23505`) raised by a concurrent racer that slips past the `IF EXISTS` guard and maps it to the friendly domain error `'an exam session is already in progress for this subject'`. Previously, a racer received a raw `23505` — the data-integrity invariant was always DB-enforced, but the error message was unmapped (was the residual in security.md §11 AL; now ENFORCED). The RPC also caches `actor_role` via a top-level `SELECT role FROM users` gate (mirrors mig 087 for the internal-exam RPCs), closing the TOCTOU window in the audit INSERT.

---

#### `complete_overdue_exam_session` — close a past-deadline exam (Layer 1)

Completes a `mock_exam`, `internal_exam`, or `vfr_rt_exam` session whose deadline has passed. Grades the student's saved `quiz_session_progress` answers (`_grade_session_progress`, migration `20261004000400`), then scores every `quiz_session_answers` row with `_score_graded_session` — partial answers are honoured, NOT zeroed. Sets `ended_at`, `correct_count`, `score_percentage`, `passed` and writes an `exam.expired` (or `internal_exam.expired` / `vfr_rt_exam.expired`) audit event.

**Grace window (migration 052):** The overdue threshold is `now() > private.session_deadline(started_at, time_limit_seconds, extra_seconds)` = `started_at + time_limit_seconds + extra_seconds + 30 seconds` (mig `20261130000200`, docs/security.md § 11 item 5); for an `internal_exam`, `finish_quiz_session`, `_lock_session_for_progress`, `complete_overdue_exam_session` and `private.overdue_internal_session` use it; the app overdue check (`isExamOverdue`) and countdown use it via `apps/web/lib/session-deadline.ts`. `complete_overdue_exam_session`: `SET search_path = public, pg_temp`; EXECUTE: PUBLIC and anon revoked, `authenticated` granted.

**Purpose (Layer 1, migration 050 / supabase 20260427000003):** Server-authoritative deadline enforcement. Called by:
1. `start_exam_session`, `start_internal_exam_session` and `start_vfr_rt_exam_session`, each for an overdue session of the same subject and mode, before the active-session guard — guarantees a browser-crash exit during an exam cannot block the next attempt indefinitely AND records the score from saved answers.
2. The page reads `getActiveExamSession` (`apps/web/app/app/quiz/actions/get-active-exam-session.ts`; quiz page and VFR RT page; `mock_exam` sessions) and `getActiveInternalExamSession` (`apps/web/app/app/internal-exam/actions/get-active-internal-exam-session.ts`; internal exam page; `internal_exam` sessions), for each overdue session of the caller (R-ENTRY-03).
3. The Server Action `settleOverdueInternalExam` (`/app/exam-running`), for the caller's own overdue attempt.

**Layer 2 (periodic sweeper)** is tracked under issue #558. Layer 1 alone enforces the deadline on every entry/access path; Layer 2 closes the residual window for sessions never re-entered.

**Score computation:**
- `_score_graded_session`: per-question credit = LEAST(correct rows ÷ blanks / items / zones, 1); `v_score = round(credit / (total_questions − broken questions) * 100, 2)` — unanswered count as wrong (migration `20261004000400`; before it, correct rows ÷ total_questions); a question with broken bank data (`_question_is_broken`) is left out (migration `20261004000200`). An unusable `config.question_ids` completes the session with score 0 and reason `overdue_config_unusable` instead of raising.
- `v_passed := (pass_mark IS NOT NULL AND v_score >= pass_mark)`. Mode-specific incompleteness rule (migration 063): an incomplete `mock_exam` (`answered < total`, broken questions excluded from `total` since migration `20261004000200`) auto-fails regardless of score; `internal_exam` allows partial submissions and is judged solely on the score-vs-pass-mark check.
- `vfr_rt_exam` sessions take a separate per-part grading branch that bypasses the `pass_mark`-based check entirely — see "VFR RT extension" below.

**Idempotency:** If `ended_at IS NOT NULL`, the function returns the stored `score_percentage`, `passed`, and a fresh `answered_count` = distinct questions in `quiz_session_answers` (migration `20261004000400`). For a voided attempt `score_percentage` and `passed` are NULL (migration `20261219000600`). The `FOR UPDATE` lock holds the row, so the re-read is safe.

**Defense-in-depth invariants:**
- `auth.uid()` check.
- Org-scope guard reads `organization_id` from `users` with `deleted_at IS NULL`.
- Ownership + org check — `FOR UPDATE` filter requires `student_id = v_student_id AND organization_id = v_org_id AND deleted_at IS NULL`.
- Mode guard — RAISE if mode is not `mock_exam`, `internal_exam`, or `vfr_rt_exam` (widened in migration `20260429000008`, then again in migration `20260610001200` — see the extension notes below).
- Overdue invariant — RAISE if `now() <= private.session_deadline(started_at, time_limit_seconds, extra_seconds)`. Callers must not invoke for sessions within the grace window.
- Audit `actor_role` subquery enforces `deleted_at IS NULL` per security.md rule #10 (audit-event subqueries are independent SELECTs and must validate soft-delete unconditionally).
- `SECURITY DEFINER SET search_path = public, pg_temp`.

**Return shape:** `{ session_id, score_percentage, passed, total_questions, answered_count }`.

**`start_exam_session` interaction:** Before raising the duplicate-active-session guard, `start_exam_session` looks up any same-subject `mock_exam` session past `started_at + (time_limit_seconds + 30 seconds)` and calls `complete_overdue_exam_session` on it. See the `start_exam_session` subsection above for the full sequence and the org-scope filter on the lookup.

**Internal-exam extension (migration `20260429000008`):** `complete_overdue_exam_session` was widened from `mode = 'mock_exam'` to `mode IN ('mock_exam', 'internal_exam')`. The audit `event_type` is branched: `internal_exam.expired` for internal-exam sessions, the existing `exam.*` events for mock-exam sessions.

**VFR RT extension (migration `20260610001200` / mig 102):** The mode guard was widened again to `mode IN ('mock_exam', 'internal_exam', 'vfr_rt_exam')`, and the audit `event_type` branching gained `vfr_rt_exam.expired`. For a `vfr_rt_exam` session, `complete_overdue_exam_session` replaces the `pass_mark`-based score computation with the per-part grading branch: parts come from `_vfr_rt_exam_part_scores` (migration `20260929000600`; Part 1 = short_answer, Part 2 = dialog_fill, Part 3 = multiple_choice, ordering, diagram_label; per-question credit = correct rows ÷ blanks, items or zones, capped at 1; missing answers score 0), and are written to the `vfr_rt_exam.expired` audit metadata as `part1_pct` / `part2_pct` / `part3_pct`. `passed` = every counted (non-NULL) part >= 75, false when no part is counted; the config `pass_mark` is not used. `score_percentage` = mean of the counted parts (0 when none), informational only (migration `20261110000100`). Question rows are read via the write-once `config.question_ids` (immutable write-once exception, `docs/security.md` §15).

---

#### Internal Exam RPCs (mode `internal_exam`)

Two SECURITY DEFINER RPCs implement the legacy internal-exam lifecycle (`start`/`void`); `issue_internal_exam_code` is dropped (mig `20261119000100`, #1777) and codes are issued by `issue_sitting_exam_codes`; further RPCs in this section cover emailing (`record_internal_exam_code_emailed` — emails audit + `emailed_at` stamp) and student reads (`list_my_active_internal_exam_codes`, `list_my_internal_exam_history`). All set `search_path = public, pg_temp`, gate via `auth.uid()`, carry the active-user gate (security.md rule 12 — the two student readers were the last two members to get it, migration `20260824000200`), and apply `deleted_at IS NULL` filters on every SELECT **of a soft-deletable table** (including `actor_role` audit subqueries) per security.md rules 7, 9, 10. The `easa_subjects` reference join in both student readers carries no such predicate (see per-function sections for each reader's reason).

##### `start_internal_exam_session(p_code, p_declaration_version)`

**Admit gate (migs `20261129000400`–`20261129000420`, #1778):** signature `(p_code text, p_declaration_version text DEFAULT NULL)`; the one-argument call works for legacy codes. For a sitting code (`sitting_entry_id` set), after `sitting_redeem_gate` (`sitting_not_open` first): `not_admitted` when `exam_sitting_entries.admitted_at IS NULL`, then `private.check_declaration_version(sitting mode, p_declaration_version)`: NULL raises `declaration_required` (mig `20261129000420`); empty, over 40 characters or not `remote-v1` (remote) / `in-person-v1` (in_person) raises `invalid_declaration_version`. `quiz_sessions.declaration_version` stores the validated version (NULL only for a legacy code, or a sitting session started before mig `20261129000420` that sent no version); `declaration_accepted_at` is `now()` only when the version is non-NULL; audit `internal_exam.started` metadata carries `declaration_version`. A legacy code has no gate; the version is ignored and stored NULL. The app sends it when a sitting code is started from its sitting row. Mig `20261129000415` validates `quiz_sessions_declaration_version_len`. `private.overdue_internal_session(student, org, subject)` holds the overdue-session lookup. Both helpers (`private.check_declaration_version`, `private.overdue_internal_session`): EXECUTE revoked from PUBLIC, anon, authenticated. Backfill (mig `20261129000405`): entries (live, not yet admitted) of Open sittings with a live code (not voided, not soft-deleted) that is unconsumed or consumed by a session neither voided nor soft-deleted get `admitted_*` from the sitting's `started_at` / `started_by` and `id_checked_*` from them only where NULL, and one `exam_sitting.entry_admitted` audit row each (actor = `started_by`, metadata `backfill: true`); backfilled `id_checked_*` means admitted before the ID-check feature, not a recorded ID check; sittings whose day has ended are skipped.

Student-facing. Validates the code, atomically consumes it, and creates a fresh `quiz_sessions` row with `mode = 'internal_exam'`. Question selection mirrors `start_exam_session` exactly — same `exam_config_distributions` algorithm, same `q.status = 'active'` and soft-delete filters.

**Validation order (each raises a distinct domain error string):** `not_authenticated`, active-user gate (`user not found or inactive`, mig `20261109000200`, #1024), then `code_not_found`, `code_not_yours`, `code_voided`, `code_already_used`, `code_expired`, org-vs-code (`code_not_yours`), entry or sitting soft-deleted with its code unvoided (`code_not_found`; cancel and entry removal void the code first, so the student gets `code_voided`), `not_enrolled` (mig `20261028001000`), sitting gate (`sitting_not_open`; `private.sitting_redeem_gate`, mig `20261117001300`; caller mig `20261117001400`, #1777; no-op for legacy codes; runs after the overdue auto-complete below), `not_admitted`, `declaration_required` and `invalid_declaration_version` (sitting codes only; migs `20261129000410`, `20261129000420`, #1778), `another_session_active`, `active_session_exists`, `already_passed` (`private.sitting_pass_gate`, sitting codes only), exam config (`exam_config_required`, `insufficient_questions_for_exam`).

**Race-safe consumption:** the row is `SELECT ... FOR UPDATE` locked; consumption is `UPDATE ... WHERE id = v_code_id AND consumed_at IS NULL` and raises `code_already_used` if `ROW_COUNT = 0`. Active duplicate-session guard (migration `20260429000010`): before issuing, the RPC looks up any same-subject `internal_exam` session past `(time_limit_seconds + 30)` seconds and calls `complete_overdue_exam_session` on it (mirrors `start_exam_session`), before the sitting gate. A gate raise rolls that completion back. A student then settles the attempt with the button on `/app/exam-running` (`settleOverdueInternalExam`); for staff the next `/app/internal-exam` load commits it (R-ENTRY-03).

**Sitting lock:** a code with `sitting_entry_id` is pre-read (unlocked, owner and live unused code only), then its `exam_sittings` row is locked `FOR SHARE`, then the entry `FOR SHARE` (`admitted_at` read), before the code `FOR UPDATE`; non-owners take no sitting lock. Every sitting writer locks sitting, then codes; `void_internal_exam_code` takes no sitting lock. `code_not_found` when the entry or sitting is soft-deleted with its code unvoided (cancel and entry removal void the code: `code_voided`).

**Audit:** `internal_exam.started` with `{ code_id, subject_id, total_questions, pass_mark, sitting_id, sitting_entry_id, declaration_version }` (the last three null for legacy codes; `declaration_version` also null for a sitting start before mig `20261129000420` that sent no version).

**Returns:** `(session_id uuid, question_ids uuid[], time_limit_seconds int, total_questions int, pass_mark int, started_at timestamptz)`.

##### `soft_delete_syllabus_item(p_table text, p_id uuid)`

Admin-only (`SECURITY DEFINER`, mig `20261107000100`). `p_table` in `easa_subjects|easa_topics|easa_subtopics`. Locks the live row, refuses while in use, stamps `deleted_at`/`deleted_by`, writes `audit_events` `syllabus.item_deleted` with `{code, name}`.

**Guards:** `not_authenticated`, `admin_not_found`, `not_admin`, `invalid_table`, `not_found` (missing or already deleted), `in_use: <kind> <code> is referenced by live data`.

**Topic in-use via `parts_config`:** a live `exam_configs` row of the topic's subject blocks the delete when any `part1|2|3.topic_code`, defaulting to `P1_ACRONYMS`/`P2_DIALOG`/`P3_MC` when absent (as `start_vfr_rt_exam_session`), equals the topic code.

**Returns:** `void`.

##### `void_internal_exam_code(p_code_id, p_reason)`

Admin-only. Three branches:

1. **Unconsumed** — sets `voided_at`, `voided_by`, `void_reason`. Audits `internal_exam.code_voided`.
2. **Consumed + active session** — locks the linked `quiz_sessions` row, sets `ended_at` and `voided_at`, grades nothing (`score_percentage`, `passed` stay NULL, `correct_count` 0, no `student_responses`/`fsrs_cards`/`quiz_session_answers` writes), then voids the code (mig `20261128000100`). Writes **two** audit events: `internal_exam.expired` (session) and `internal_exam.code_voided` (code).
3. **Consumed + finished session** — refuses with `cannot_void_finished_attempt`. The RPC never retroactively changes a closed attempt.

**Guards:** `not_authenticated`, `not_admin`, `invalid_reason` (NULL or whitespace-only — POSIX `^[[:space:]]*$` — or > 500 chars), `admin_not_found`, `code_not_found` (also raised for cross-org access — same error to avoid leaking existence), `code_voided` (already voided), `sitting_code` (below), `invalid_input` (reason equal to a system token, below), `cannot_void_finished_attempt`, `session_state_changed`. The last is raised in two cases for a consumed code: the org-scoped `SELECT ... FOR UPDATE` on the linked session finds no row (soft-deleted after consume, or cross-org — mig 084 fail-fast), or the subsequent `UPDATE` matches zero rows (a concurrent writer changed the session between SELECT and UPDATE). Both fail loudly rather than voiding the code on a phantom or mutated session.

**Returns:** `(code_id uuid, session_id uuid, session_ended boolean)`.

**Sitting codes (mig `20261119000200`, #1777; `attempt_ended_technical` mig `20261130000500`, #1778):** a sitting code (`sitting_entry_id IS NOT NULL`) raises `sitting_code` unless it is consumed with a linked session (running attempt, Decision 264); other sitting codes are voided by `void_sitting_code`. A reason equal to a system token (`sitting_closed`, `sitting_cancelled`, `entry_removed`, `reissued_after_expiry`, `passed_elsewhere`, `attempt_ended_technical`) raises `invalid_input`. `SET search_path = public, pg_temp`.

##### `start_internal_exam_session` — column qualification fix (migration `20260430000005`)

**Bug (CodeRabbit PR #576 round-2 + CI red-team failure):** The RPC `RETURNS TABLE(... time_limit_seconds int, ..., started_at timestamptz)` exposes those names as return-value variables. The function body's auto-complete SELECT referenced `time_limit_seconds` and `started_at` unqualified, creating ambiguity when checking whether an active session is past its grace window. Postgres raised error 42702 ("column reference is ambiguous") when the red-team spec exercised that code path.

**Fix:** `CREATE OR REPLACE` with `public.quiz_sessions AS qs` alias and full qualification on all column references (e.g., `qs.time_limit_seconds`). Function body otherwise unchanged from migration `20260429000010`.

##### `void_internal_exam_code` — org-scope defense-in-depth (migration `20260430000006`)

**Enhancement (CodeRabbit PR #576 round-2, Major):** The RPC validates that the code's `organization_id` matches the admin's, then locks and updates the linked `quiz_sessions` row by id only. This function runs as owner `postgres` (BYPASSRLS). If a future bug ever stored a cross-org `consumed_session_id`, the RPC would expire a foreign-org session.

**Fix:** `CREATE OR REPLACE` with explicit `qs.organization_id = v_admin_org` filter on both the SELECT and UPDATE of the linked session. Also asserts `ROW_COUNT > 0` after the UPDATE (raises `session_state_changed` if a concurrent writer stole the row). Function body otherwise unchanged from migration `20260429000009`.

##### `void_internal_exam_code` — strict blank-reason check (migration `20260507000001`)

**Bug (red-team finding, issue #108):** The blank-reason guard `btrim(p_reason) = ''` rejects empty strings and spaces-only inputs but accepts tabs (`\t`), newlines (`\n`), CR (`\r`), form feed (`\f`), and vertical tab (`\v`). Postgres `btrim(text)` defaults to a space charset; non-space whitespace passes through unchanged. The Server Action's Zod schema validates length only (`z.string().min(1).max(500)`), so the RPC is the only line of defense for non-whitespace content.

**Fix:** `CREATE OR REPLACE` with the guard rewritten to `p_reason ~ '^[[:space:]]*$'` (POSIX whitespace class — matches the empty string AND any whitespace-only input). Function body otherwise unchanged from migration `20260430000006`.

##### `record_internal_exam_code_emailed(p_code_id)` (base migration `20260618000001` / mig 110; `emailed_at` column + stamp added in migration `20260629000900` / #905)

Admin-only RPC (not a direct API endpoint — invoked from Server Actions `sendInternalExamCodeEmail` and `emailSittingCodes` (via `recordEmailedCodes`, chunks of 50) via best-effort audit pathway). After its guards pass, it performs two writes: (1) stamps `emailed_at = now()` on the `internal_exam_codes` row (PK-scoped, `organization_id` + `deleted_at IS NULL` re-asserted); and (2) inserts one `internal_exam.code_emailed` audit event. Exists because `audit_events` blocks direct INSERTs via its `audit_no_direct_insert` RLS policy (`WITH CHECK false`), so all audit writes must flow through a SECURITY DEFINER function.

**Guard set:** Mirrors the sibling internal-exam RPCs (`start_internal_exam_session`, `void_internal_exam_code`) per security.md rule 11b:
- Rule 7 — `auth.uid()` null-check raises `not_authenticated`
- `is_admin()` gate raises `not_admin`
- Active-user gate + rule 9 — org and role captured in one `deleted_at`-filtered users read; cached `v_admin_role` reused in the audit INSERT (mirrors mig 087; inlining a subquery would reverse that fix and require its own rule-10 filter)
- Rule 9 — `internal_exam_codes` ownership read is org-scoped and `deleted_at`-filtered, yielding `student_id` and `subject_id` metadata
- State guard — the code must also be un-consumed, un-voided, and unexpired (`consumed_at IS NULL`, `voided_at IS NULL`, `expires_at > now()`), mirroring the in-body state checks of `void_internal_exam_code`. The Server Action guards these before calling, so this is defense-in-depth for direct RPC calls; a code failing any state check is hidden behind `code_not_found` (existence-hiding, no new error mapping)
- Rule 10 — no inline audit subqueries; every value in the INSERT comes from the pre-read locals
- `SET search_path = public, pg_temp`

**Audit payload:** `event_type = 'internal_exam.code_emailed'`, `resource_type = 'internal_exam_code'`, `resource_id = p_code_id`, `metadata = { student_id, subject_id }`.

**Returns:** `void`.

**Security:** SECURITY DEFINER. Invoked from the `sendInternalExamCodeEmail` and `emailSittingCodes` Server Actions (via `recordEmailedCodes`, chunks of 50) (email subsystem half) after a Resend POST succeeds; failure to audit is logged server-side; `sendInternalExamCodeEmail` does not return it, `emailSittingCodes` returns the count as `unrecorded`.

##### `record_login_instructions_sent(p_user_id)` (migration `20260925000100`, login-instructions-email feature, PR A)

Admin-only RPC recording a login-instructions send and the "own password not yet set" marker on a student/instructor account. Stamps `users.login_instructions_sent_at = now()` and `users.temp_password_expires_at = now() + interval '7 days'` on the target row, then inserts one `user.login_instructions_sent` audit event.

**Guard set:** Mirrors `record_internal_exam_code_emailed` per security.md rule 11c:
- Rule 7 — `auth.uid()` null-check raises `not_authenticated`
- `is_admin()` gate raises `not_admin`
- Active-user gate + rule 9 — org and role captured in one `deleted_at`-filtered users read; cached `v_admin_role` reused in the audit INSERT (mirrors mig 087)
- Ownership/role guard — the target UPDATE's `WHERE` clause re-asserts `organization_id = v_admin_org AND deleted_at IS NULL AND role IN ('student', 'instructor')`, so a cross-org target, a soft-deleted/deactivated target, an admin target, and an unknown id are all hidden behind one `user_not_found` (existence-hiding, no new error mapping); `GET DIAGNOSTICS ... ROW_COUNT` after the UPDATE detects the miss
- Rule 10 — no inline audit subqueries; every value in the INSERT comes from pre-read locals or the UPDATE's `RETURNING`
- `SET search_path = public, pg_temp`

**Audit payload:** `event_type = 'user.login_instructions_sent'`, `resource_type = 'user'`, `resource_id = p_user_id`, `metadata = { expires_at }` (the stamped marker value `temp_password_expires_at`, captured via `UPDATE ... RETURNING ... INTO`).

**Returns:** `void`.

**Security:** SECURITY DEFINER. No "already sent" guard — a resend re-runs the UPDATE and re-stamps both columns. The RPC does not set or invalidate any password.

##### `set_user_identity(p_user_id, p_full_name DEFAULT NULL, p_date_of_birth DEFAULT NULL)` (migrations `20261223000100`, `20261223000300`, #2319)

Admin-only write of the name and the date of birth, each when given, of one user. `public.set_user_identity` is SECURITY INVOKER and calls `private.set_user_identity` (SECURITY DEFINER). A NULL name leaves the stored name unchanged. A NULL date leaves the stored date and its stamp unchanged. Returns `void`.

**Tokens:** `not_authenticated`; `not_admin`; `admin_not_found`; `user_not_found` (unknown, deactivated or other organisation); `invalid_input` and `live_exam_in_progress` (an administrator who changes the own row during an own internal exam) from `trg_users_guard_identity`. A date before 1900 raises the CHECK error.

**Record:** `user_identity_changes`, no `audit_events` row: the metadata of an event holds no name (R-LOG-01).

##### `get_identity_step()` (migration `20261223000100`, #2319)

SECURITY INVOKER. Returns `exam` while an exam of the caller of any exam mode runs; `step` for a student without `date_of_birth_confirmed_at` or without a name; `done` for every other live user; NULL without a live profile. Readers: `loadShellUser` and `/identity`.

##### `get_sitting_birth_dates(p_sitting_id)` (migration `20261223000200`, #2319)

Staff read for the identity check of a sitting. `public.get_sitting_birth_dates` is SECURITY INVOKER and calls `private.get_sitting_birth_dates` (SECURITY DEFINER, STABLE). Callers: the assigned invigilator and the administrators of the organisation.

**Returns:** `(user_id, role, date_of_birth, date_of_birth_confirmed_at)`, one row for each person of the organisation with a live entry in the sitting, also a deactivated one (`docs/security.md` §15 (f)). The dates are NULL when nothing is stored. It writes nothing: no lazy close, no prune, no event. The API gives at most 1,000 rows.

**Tokens:** `not_authenticated`; `not_staff`; `sitting_not_found` (not the caller's sitting, a cancelled sitting, or a scheduled sitting whose day ended). An open or closed sitting gives its rows, also after its day.

##### `set_user_enrolments(p_user_id, p_course_ids)` (migration `20261027000100`, #1635)

Admin-only RPC setting the complete set of active course enrolments for one user. Soft-deletes active `course_enrolments` rows not in `p_course_ids` (`deleted_at = now()`, `deleted_by` = caller), inserts the missing ones (`enrolled_by` = caller), writes one `audit_events` row in the same transaction. A set equal to the current one with nothing swept writes nothing and no audit row.

**Session sweep:** for a student target, every call discards open sessions and clears `saved_at` of saved quizzes whose subject (or `config.question_ids` question) is in a course outside the final set. Not run for admin/instructor targets.

**Signature:** `(p_user_id uuid, p_course_ids uuid[] DEFAULT NULL) RETURNS void` (default added by mig `20261028000500`). Empty array removes every enrolment. `NULL` or omitted keeps the current set (read under the row lock) and only sweeps. Duplicate ids are collapsed.

**Guard set:**
- Rule 7 — `auth.uid()` null-check raises `not_authenticated`
- `is_admin()` gate raises `not_admin`
- `p_user_id IS NULL` raises `invalid_input`
- Caller row (`auth.uid()`, `deleted_at IS NULL`) supplies `actor_id`, `actor_role`, `organization_id` for the audit INSERT — missing row raises `admin_not_found`
- User lookup: any role, same organization, `deleted_at IS NULL`, `FOR NO KEY UPDATE` on the `users` row (concurrent calls for one user serialize) — else `user_not_found`
- Every id in `p_course_ids` must exist in `courses` — else `course_not_found`
- `SET search_path = public, pg_temp`

**Audit payload:** `event_type = 'user.enrolments_changed'`, `resource_type = 'user'`, `resource_id = p_user_id`, `metadata = { added: [course_id…], removed: [course_id…], sessions_ended: [quiz_session_id…], saved_cleared: [quiz_session_id…] }`. Written when any of the four is non-empty; a sweep-only call carries empty `added`/`removed`.

**Known limits:** a discarded `internal_exam` session leaves its code consumed; `void_internal_exam_code` then raises `session_state_changed` for it, and the attempt drops out of exam history. For a sitting code `checkSittingCode` pre-checks first: `instructors_read_sessions` (admin-only) hides a soft-deleted session from the admin, a hidden session is indistinguishable from an absent one, and `sittingCodeVoidable` requires `sessionVisible`, so the guard fails closed. A session start or revive committing concurrently with the removal survives it (start RPCs do not lock the target's `users` row): the session stays open, `get_quiz_questions` returns none of its out-of-enrolment questions, and the next sweep or a student discard ends it. Role edits outside `updateStudent` do not sweep. The role write commits before the sweep; a failed sweep surfaces as "courses were not saved".

**Grants:** `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.

##### `create_student_group` / `update_student_group` / `delete_student_group` (migration `20261115000200`, #1776)

Admin-only RPCs. Signatures: `create_student_group(p_name text, p_description text DEFAULT NULL) RETURNS uuid`; `update_student_group(p_group_id uuid, p_name text, p_description text DEFAULT NULL) RETURNS void`; `delete_student_group(p_group_id uuid) RETURNS void`.

**Guard set (all three):**
- Rule 7 — `auth.uid()` null-check raises `not_authenticated`
- `is_admin()` gate raises `not_admin`
- Caller row (`auth.uid()`, `deleted_at IS NULL`) supplies `actor_id`, `actor_role`, `organization_id` — missing row raises `admin_not_found`
- Name trimmed (leading/trailing `\s` stripped by `regexp_replace`), 1-80 chars; description trimmed the same way, ≤500 — else `invalid_input` (`p_group_id IS NULL` too for update/delete)
- update/delete: group looked up by id + caller org + `deleted_at IS NULL` with `FOR UPDATE` — else `group_not_found`
- create/update: `unique_violation` on `student_groups_active_name_uniq` raises `group_name_taken`
- `SET search_path = public, pg_temp`

**Behaviour:** update: `p_description` NULL keeps the existing description, `''`/blank clears it to NULL, non-blank sets it; writes nothing (no audit row) when name and resulting description are unchanged; otherwise sets `updated_at`. delete soft-deletes the group (also bumps `updated_at`) and all its active memberships (`deleted_at = now()`, `deleted_by` = caller); `user_ids` is unbounded (audit completeness).

**Audit payloads:** `student_group.created` `{name}`; `student_group.updated` `{old_name, name, old_description, description}`; `student_group.deleted` `{name, members_removed, user_ids}`; all `resource_type = 'student_group'`, `resource_id` = group id.

**Grants:** `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.

##### `add_student_group_members` / `remove_student_group_members` (migration `20261115000300`, #1776)

Admin-only RPCs: `(p_group_id uuid, p_user_ids uuid[]) RETURNS integer` (rows added / removed).

**Guard set (both):**
- `not_authenticated`, `not_admin`, `admin_not_found` as above
- `p_user_ids` NULL, empty, >500, containing NULL or duplicates, or `p_group_id` NULL raises `invalid_input`
- Group looked up by id + caller org + `deleted_at IS NULL` with `FOR UPDATE` (serializes membership changes) — else `group_not_found`
- add: ids that are already active members are skipped first (never revalidated; returns 0 with no audit when all are). The remaining ids' `users` rows are locked `FOR SHARE` (ordered by id) before the count, so a concurrent deactivation cannot slip in; each must be an active (`deleted_at IS NULL`) `role = 'student'` user of the caller org — else `student_not_found`, nothing written. remove: no user check, so deactivated users can be cleaned up.
- `SET search_path = public, pg_temp`

**Audit payloads:** `student_group.members_added` / `student_group.members_removed`, `resource_type = 'student_group'`, `resource_id` = group id, `metadata = { user_ids: [user_id…] }` (only the ids actually changed). Written only when the returned count is > 0.

**Grants:** `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.

##### `get_student_groups_with_counts()` (migration `20261115000500`, #1776)

Admin-only read: `RETURNS TABLE (id, name, description, created_at, active_count int, deactivated_count int)`, the caller org's active (`deleted_at IS NULL`) groups ordered by `lower(name)`, then `id`.

- Guards: `not_authenticated`, `not_admin`, `admin_not_found` as above; `SET search_path = public, pg_temp`
- Counts: active (`deleted_at IS NULL`) memberships whose user is a same-org `role = 'student'`, split by `users.deleted_at` (§15 (e)); a member no longer `student` is in neither count
- No audit row
- Caller: `getGroupsWithCounts` (admin Students page, Groups tab)

**Grants:** `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.

##### Exam sitting RPCs (provisional; #1777; list: `git grep -nE 'FUNCTION (public|private)\.[a-z_]*sitting' -- supabase/migrations`)

Every public sitting RPC is SECURITY DEFINER, `SET search_path = public, pg_temp`, `REVOKE EXECUTE … FROM PUBLIC, anon; GRANT … TO authenticated`.

- Guard order for the admin sitting writes (those calling `private.sitting_lock`) through `private.sitting_admin_guard()` and `private.sitting_lock(p_org, p_sitting_id, p_check_day)`: `not_authenticated`, `not_admin`, `admin_not_found`, `invalid_input`, `sitting_not_found` (row `FOR UPDATE`), `sitting_closed`, `sitting_day_ended`, then the specific token.
- Guard order for `start_exam_sitting` and `close_exam_sitting`: `not_authenticated`, `not_staff`, `sitting_not_found` (`private.sitting_invigilator_check()`), `sitting_not_found` / `sitting_closed` / `sitting_day_ended` (`private.sitting_lock()`; close skips the day check), `sitting_not_found` (invigilator re-checked on the locked row), then `sitting_not_scheduled` / `sitting_not_due` (start) or `sitting_not_open` (close), then, after the settle and before the prune and void writes, `attempts_running` (close, manual only).
- Guard order for `admit_sitting_entry`: `not_authenticated`, `not_staff`, `invalid_input`, `sitting_not_found` (entry lookup miss, `private.sitting_invigilator_check()`), `sitting_not_found` / `sitting_closed` / `sitting_day_ended` (`private.sitting_lock()`), `sitting_not_found` (locked invigilator re-check), `sitting_not_open`, `private.prune_passed_entries()`, `sitting_not_found` (entry pruned or removed), then already admitted returns, then `entry_has_attempt` (a consumed code for the entry whose attempt is neither voided nor discarded (soft-deleted), and whose code is neither voided nor soft-deleted). Lock order: sitting row, then entry row.
- Guard order for the notes/incidents writers (mig `20261130000300`, incident edit/delete mig `20261130000400`): `not_authenticated`, `not_staff`, `invalid_input`, `sitting_not_found` (record lookup miss, `private.invigilated_attempt()` / `private.sitting_invigilator_check()`), `private.lock_open_sitting()` (`sitting_not_found` on the locked row and invigilator re-check, then `sitting_not_open`), edit/delete: `not_author`, then `note_not_found` / `incident_not_found`. Readers `list_attempt_notes` / `list_sitting_incidents` (mig `20261130000400`): `not_authenticated`, `not_staff`, `invalid_input`, `sitting_not_found`; no lock. Lock order: sitting row `FOR SHARE`, then record row `FOR UPDATE`. Private helpers `private.invigilated_attempt`, `private.lock_open_sitting`: EXECUTE revoked from PUBLIC, anon, authenticated.
- Private helpers (EXECUTE revoked): every `private.*sitting*` function plus `private.prune_passed_entries`, `private.close_expired_sittings`, `private.settle_overdue_internal_attempts` and `private.pending_notice_rows` (derive with `git grep -nE 'FUNCTION private\.' -- supabase/migrations`). `sitting_code_expiry` = 23:59:59.999999 UTC of the sitting day.
- Lazy close: `list_exam_sittings`, `get_exam_sitting_summary`, `start_exam_sitting`, `list_my_active_internal_exam_codes`, `list_my_invigilation_sittings`, `get_invigilation_sitting` and `list_invigilation_roster` call `close_expired_sittings(org)`: day-ended open sittings close automatically, day-ended never-started scheduled sittings auto-cancel; `private.close_expired_sittings` closes at most 3 per call (`LIMIT 3 … FOR UPDATE SKIP LOCKED`), no scheduler. `get_exam_sitting_summary`, `get_invigilation_sitting` and `list_invigilation_roster` additionally close their own requested sitting through `private.close_exam_sitting_core` when that sitting's day has ended, so they can close up to 4 per call.
- `private.invigilation_report_guard(p_session_id)` (EXECUTE revoked from PUBLIC, anon, authenticated, mig `20261203000300`; callers: the `*_invigilation_report_*` RPCs): `sitting_staff_guard` → `invigilated_attempt` → the attempt's `ended_at IS NOT NULL AND deleted_at IS NULL`; every miss `sitting_not_found` (NULL `p_session_id`: `invalid_input`); returns `(org_id, sitting_id, student_id)`. Admin pair `get_admin_report_*` is unchanged.
- `private.settle_overdue_internal_attempts(p_org, p_sitting_id, p_limit DEFAULT 25) → int` (VOLATILE, locks the sitting row first, EXECUTE revoked from PUBLIC, anon, authenticated, mig `20261204000200` #1939): grades and ends the sitting's `internal_exam` attempts that are open, not voided, on a live entry and past `private.session_deadline`, like `complete_overdue_exam_session` but `ended_at` = the attempt deadline (`private.session_deadline`) (same grading, fallback and `internal_exam.expired` audit plus `automatic: true`; actor = the student); rows `ORDER BY id LIMIT p_limit FOR UPDATE OF qs SKIP LOCKED`. Called by `close_exam_sitting_core` (open branch, before the `attempts_running` count), `get_invigilation_sitting` and `get_exam_sitting_summary` (after `close_expired_sittings`). Not called by `list_exam_sitting_roster` (STABLE).
- Staff reads (#1778): `private.sitting_staff_guard`, `private.sitting_invigilator_check`, `private.sitting_live_counts`, `private.sitting_running_count(p_sitting_id) → int` (STABLE, `search_path = public, pg_temp`; entries with a consumed code that is neither deleted nor voided, whose session is not ended, deleted or voided and has no time limit or is within `private.session_deadline`; 0 for a cancelled sitting; the one running predicate of the manual-close guard, the `exam_sitting.closed` metadata, `sitting_live_counts.running` and `get_exam_sitting_summary.attempts_running`; mig 20261215001200 #1397) (all EXECUTE revoked). `list_my_invigilation_sittings` calls `close_expired_sittings(org)`; `get_invigilation_sitting` and `list_invigilation_roster` (after the invigilator check) close their own requested sitting through `private.close_exam_sitting_core` when it is open and day-ended, then call `close_expired_sittings(org)`; `get_invigilation_sitting` then calls `settle_overdue_internal_attempts`; both then prune passed entries of an open or scheduled sitting as the automatic-close actor (`started_by`, else `created_by`; role from `users`). An effectively cancelled sitting (cancelled, or scheduled and day-ended) raises `sitting_not_found` before any write to that sitting. `start_exam_sitting` and `close_exam_sitting` use the staff guard + invigilator check + a locked `invigilator_id` re-check (mig 20261129000200).
- `private.overdue_internal_session(p_student, p_org, p_subject)` (SQL, STABLE, SECURITY INVOKER, EXECUTE revoked from PUBLIC, anon, authenticated, mig `20261129000400`; deadline via `private.session_deadline` since mig `20261130000200`): id of the student's open `internal_exam` session for the subject past its deadline, else NULL.
- `private.sitting_redeem_gate(p_entry_id, p_sitting_status, p_scheduled_at)` (SECURITY INVOKER, EXECUTE revoked, mig `20261117001300`): no-op for NULL entry; raises `sitting_not_open` unless status `open` and the UTC day has not ended. Called after the overdue auto-complete. The pre-read skips soft-deleted entries and sittings; a code left unvoided there raises `code_not_found` (cancel and entry removal void the code, so `code_voided`). `private.void_unused_sitting_codes` takes no sitting lock; its callers (cancel, close, prune, remove, `void_sitting_code`) hold the sitting `FOR UPDATE`.
- `private.sitting_pass_gate(p_org_id, p_student_id, p_subject_id)` (SECURITY INVOKER, EXECUTE revoked, mig `20261117001300`): raises `already_passed` if the student has an ended, passed internal-exam session for the subject whose code is not voided. Called for sitting codes after the `active_session_exists` guard.
- Prune: `get_exam_sitting_summary`, `get_invigilation_sitting` and `list_invigilation_roster` (scheduled or open sittings only), `admit_sitting_entry` (open sittings only) and `start_exam_sitting` call `prune_passed_entries` for the sitting, and `private.close_exam_sitting_core` calls it for an open sitting (`close_exam_sitting` and every lazy close); entries whose student passed the subject elsewhere are soft-deleted, unused codes voided (`passed_elsewhere`), audit `exam_sitting.entry_auto_removed`.
- `private.sitting_pair_state(p_org, p_sitting_id, p_user_ids, p_subject_ids)` (STABLE, not guarded; callers guard): one row per same-org student x live subject. First match wins: `entered_here`, `passed` (ended `internal_exam` session with `passed IS TRUE`, consuming code not voided, legacy codes included), `attempt_running`, `entered_elsewhere` (live entry in another scheduled or open sitting of the org whose day has not ended and whose entry has no finished attempt; earliest sitting wins; `elsewhere_*` set only for this state), `not_enrolled`, `deactivated`, `eligible`. `attempt_count` = ended sessions whose consuming code is not voided.
- `private.sitting_issue_plan(p_org, p_sitting_id, p_user_ids, p_entry_ids DEFAULT NULL)` (STABLE, not guarded; callers guard; `20261116000800`): one row per live entry with `action` `issue` | `reissue_after_expiry` | `skip` and a skip `reason` (`attempt_taken`, `passed`, `deactivated`, `no_longer_enrolled`, `exam_disabled`, `already_issued`); NULL id arrays = no filter, both given = intersection. Single source for `issue_sitting_exam_codes` and `get_exam_sitting_issue_preview`.
- `add_exam_sitting_entries` guard order: `not_authenticated`, `not_admin`, `admin_not_found` (both from `private.sitting_admin_guard`, `20261116000400`), `invalid_input` (NULL arrays or elements, unequal length, empty, >1000 distinct pairs), `sitting_not_found`, `sitting_closed`, `sitting_day_ended`, `subject_not_found`, `exam_config_required`, `too_many_entries`. Locks: sitting `FOR UPDATE`, org advisory lock, subjects `FOR KEY SHARE`, configs `FOR SHARE`. `not_candidate` is classified before `sitting_pair_state` runs. `skipped[]` = `{user_id, subject_id, reason, detail_at?}`; `detail_at` is the pass time for `passed` and the other sitting's `scheduled_at` for `entered_elsewhere`; reasons `existing`, `not_candidate`, `deactivated`, `not_enrolled`, `passed`, `entered_elsewhere`, `attempt_running`. An audit row is written when `added = 0`.
- `issue_sitting_exam_codes`: shape (`invalid_input`) before the sitting lock; then `sitting_not_found`, `sitting_closed`, `sitting_day_ended`, `entry_not_found` (all `p_entry_ids` must be live in the sitting; checked before the prune); an in-scope entry the prune removes counts `skipped_passed`. NULL `p_user_ids` = every live candidate (<=500; no candidates issues nothing). Expiry = `sitting_code_expiry(scheduled_at)`. `internal_exam.code_voided` reason `reissued_after_expiry`.
- `get_exam_sitting_issue_preview` mirrors issue refusals; `passed` rows appear here and are pruned by issue, so counts equal issue counts except `passed`.
- `get_exam_sitting_subject_eligibility`: `p_user_ids` NULL = all live candidates (<=500, none = empty result); explicit 1..100 distinct, non-candidates dropped, none left `invalid_input`; <=200 subjects ordered `course name NULLS LAST, sort_order, short, id`.
- `list_exam_sitting_roster`: `limit` 1..100, `offset` >=0, `q` <=100, `p_show` allow-list else `invalid_input`; filter applied before paging. Entry status first match: `voided_attempt` (consumed code voided, or session `voided_at`), `discarded` (consumed; session soft-deleted), `running`, `finished`, `absent`, `no_code`, `voided`, `expired`, `waiting`, `ready`. `code` is returned only for an unvoided code that is consumed or unexpired. The sitting page's URL value `show=attempts` is sent as `has_attempts`; `not_emailed` has no UI option (`SHOW_OPTIONS` in `sittings/_utils/person-rollup.ts`).
- `list_exam_sitting_removed_entries`: `student_name` is `''` for a user outside the caller's org; `subject_short` is NULL for a soft-deleted subject; `no_notice` is true for an unsent entry absent from `private.pending_notice_rows` (student not active in the org or no email; UI "no notice (deactivated)").
- Audit (R-LOG-01, `.claude/skills/security/SKILL.md`): ids, counts and reason counts; no names, emails or code values, except `void_sitting_code`, whose `internal_exam.code_voided` rows (and `internal_exam_codes.void_reason`) carry the admin's free-text reason, as `void_internal_exam_code` does. The RPC refuses a reason equal to a system token (R-INPUT-08, `.claude/skills/security/input-rules.md`; `sitting_closed`, `sitting_cancelled`, `entry_removed`, `reissued_after_expiry`, `passed_elsewhere`, `attempt_ended_technical`) with `invalid_input`; `void_internal_exam_code` refuses it too (mig `20261119000200`; `attempt_ended_technical` mig `20261130000500`), and `checkSittingCode` pre-checks it app-side for EVERY code before it looks the code up (`RESERVED_VOID_REASONS`, #1777).

##### `list_my_active_internal_exam_codes()` (migrations `20260521000002`, `20260824000200`, `20261116002900`, `20261117001250`, `20261129000300`)

Student-facing read. Returns the caller's currently usable internal-exam codes without the plaintext `code` column — the value is single-use and meaningful only at issuance time, so it is omitted from every student read. Replaces the direct `SELECT FROM internal_exam_codes` path previously gated by the `student_read_active_codes` RLS policy (dropped in migration `20260521000004` so plaintext never leaves the issuance RPC). Closes issue #577.

Extended by migration `20261116002900` (#1777): appends `sitting_id, sitting_scheduled_at, sitting_mode, sitting_status, permitted_materials` (NULL for legacy codes), lazy-closes expired sittings (VOLATILE), and also returns codes of a scheduled sitting whose day has not ended, expired or not. Still no `code` column. Mig `20261129000300` (#1778) appends `admitted boolean` (`iec.sitting_entry_id IS NULL OR e.admitted_at IS NOT NULL`).

**Security:** SECURITY DEFINER with `SET search_path = public, pg_temp`. Manual `auth.uid()` null check raises `not_authenticated`, followed by the active-user gate (`SELECT u.organization_id INTO v_org FROM users u WHERE u.id = v_user_id AND u.deleted_at IS NULL` → `user not found or inactive`; added in `20260824000200`, SELECT form since `20261116002900`) — a student soft-deleted while holding a live JWT previously kept listing their outstanding codes, since deactivation does not cascade to `internal_exam_codes`. The `users u` alias is required, not stylistic: the `RETURNS TABLE` declares an `id` OUT param, so an unqualified `id` raises 42702 at execution (R-MIG-05). The function runs as owner `postgres` (BYPASSRLS), so soft-delete and ownership filters are enforced explicitly inside the function.

**Filters (every SELECT):**
- `iec.student_id = auth.uid()` — ownership
- `iec.consumed_at IS NULL` — unused
- `iec.voided_at IS NULL` — not voided by admin
- `iec.expires_at > now()` OR sitting status `scheduled` — within validity window, or waiting for its sitting
- no sitting, or sitting day not ended
- a sitting code is listed only while its entry and its sitting are live (`deleted_at IS NULL` on both joins; `20261117001250`)
- `iec.deleted_at IS NULL` — not soft-deleted

`easa_subjects` is joined without a `deleted_at` predicate: `soft_delete_syllabus_item` refuses a subject while an unconsumed, unvoided, unexpired code references it.

Ordered by `COALESCE(es.scheduled_at, iec.expires_at) ASC`, limited to 100 rows (the issuance ceiling is well below this — the cap is defensive).

```sql
CREATE OR REPLACE FUNCTION public.list_my_active_internal_exam_codes()
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  subject_short text,
  expires_at timestamptz,
  issued_at timestamptz,
  sitting_id uuid,
  sitting_scheduled_at timestamptz,
  sitting_mode text,
  sitting_status text,
  permitted_materials text,
  admitted boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
```

`GRANT EXECUTE ... TO authenticated`. No audit event — pure read.

##### `list_my_internal_exam_history()` (migrations `20260521000003`, `20260824000200`, `20261128000100`, `20261130000800`, `20261130000893`, `20261130000910`)

Student-facing read. Returns the caller's `internal_exam` quiz-session history with a stable per-subject `attempt_number` computed server-side (rule: mig `20261130000910` note below). The window function runs over **all** of the caller's sessions before `LIMIT 200` is applied, so the displayed `attempt_number` stays correct even when a subject has more than 200 total attempts. Closes issue #579 (TS-side counter restarted at row 200 because the client only saw a truncated slice).

**Security:** SECURITY DEFINER with `SET search_path = public, pg_temp`. Manual `auth.uid()` null check raises `not_authenticated`, followed by the active-user gate (`PERFORM 1 FROM users u WHERE u.id = v_user_id AND u.deleted_at IS NULL` → `user not found or inactive`) added in migration `20260824000200`; same `users u` alias requirement as the sibling above (`id` OUT param, 42702). The function runs as owner `postgres` (BYPASSRLS), so soft-delete and ownership filters are enforced explicitly.

**Filters:**
- `qs.student_id = auth.uid()` — ownership
- `qs.mode = 'internal_exam'` — mode scope
- `qs.deleted_at IS NULL` — not soft-deleted

`easa_subjects` is joined without a `deleted_at` predicate: history keeps resolving deleted subject names.

**Answered count:** computed via a sibling CTE aggregating `quiz_session_answers` for the windowed session ids, as `count(DISTINCT qsa.question_id)::int` since migration `20260824000200`. It counts QUESTIONS, not answer items: that table's uniqueness constraint is `UNIQUE NULLS NOT DISTINCT (session_id, question_id, blank_index)` (`20260610000300`), so a non-MC question writes one row per blank/slot/zone and the previous `count(*)` reported an `answered_count` LARGER than the session's own `total_questions` (a three-blank `dialog_fill` in a one-question exam rendered as "Answered 3/1"). The `::int` cast is load-bearing — the `RETURNS TABLE` declares `answered_count int`, so dropping it widens the CTE column to bigint and raises 42804 at execution. `quiz_session_answers` has no `deleted_at` column (immutable table — see §1 Immutability and §3 carve-outs), so no soft-delete filter applies.

Mig `20261128000100` drops and recreates the function: adds the `voided_at timestamptz` return column; REVOKE from PUBLIC, anon; GRANT to authenticated.

Mig `20261130000800` drops and recreates: adds `end_reason text` (`misconduct|technical|NULL`, category only; `end_reason_text` is not returned).
Mig `20261130000893` drops and recreates: adds `end_actor text` (`admin|invigilator|NULL`) as the 14th column.

Mig `20261130000910` drops and recreates (14 columns, `end_actor` kept; REVOKE from PUBLIC, anon; GRANT to authenticated): `attempt_number` numbers only sessions whose consumed code is not voided (`row_number() OVER (PARTITION BY subject_id, counted ORDER BY started_at, id)`); a session whose consumed code is voided (technical end, admin void) stays in the list with `attempt_number` NULL; a misconduct end counts. Numbering is computed before `LIMIT 200`.

Ordered by `started_at DESC`, limited to 200 returned rows (window function ranks all rows first; LIMIT only truncates the display slice).

```sql
DROP FUNCTION public.list_my_internal_exam_history();
CREATE FUNCTION public.list_my_internal_exam_history()
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  subject_short text,
  started_at timestamptz,
  ended_at timestamptz,
  score_percentage numeric,
  passed boolean,
  total_questions int,
  answered_count int,
  attempt_number int,
  voided_at timestamptz,
  end_reason text,
  end_actor text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
```

`GRANT EXECUTE ... TO authenticated`. No audit event — pure read.

---

#### `is_admin()` — admin role check (soft-delete fix, migration `20260429000001`)

`CREATE OR REPLACE FUNCTION public.is_admin()` body now includes `AND deleted_at IS NULL` on the `users` lookup. A soft-deleted admin row no longer satisfies `is_admin()`, closing a soft-delete bypass for every admin RLS policy and every admin-gated SECURITY DEFINER RPC. Promoted ahead of the new admin RPCs that depend on it.

---

#### `get_report_correct_options` — correct option IDs for reports

Returns correct option IDs for the questions answered in a completed session owned by the caller. The RPC derives that question set from `quiz_session_answers`, so the TypeScript layer never reads the raw `correct` boolean from options JSONB.

**Security:** Validates active-user status (`deleted_at IS NULL`), session ownership (`student_id = auth.uid()`), completion (`ended_at IS NOT NULL`), and soft-delete status. Raises exception if any check fails. After those guards it raises `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'` (mig `20261215000300`, #1397). Then a voided attempt (`voided_at IS NOT NULL`) returns no rows and no error (mig `20261219000100`). The active-user gate (migration 114, #856) gates soft-deleted callers before the session-ownership check, closing the vector where a revoked student could still read their report's answer keys.

```sql
CREATE OR REPLACE FUNCTION get_report_correct_options(p_session_id uuid)
RETURNS TABLE (question_id uuid, correct_option_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Active-user gate (mig 114, #856): soft-deleted callers are rejected before the
  -- session read, so a revoked student with a live JWT cannot read their answer keys.
  PERFORM 1
  FROM users
  WHERE id = auth.uid()
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM quiz_sessions
    WHERE id = p_session_id
      AND student_id = auth.uid()
      AND ended_at IS NOT NULL
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Session not found, not owned, or not completed';
  END IF;

  -- #1397: a live internal exam closes the old reports (mig 20261215000300).
  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  IF EXISTS (
    SELECT 1 FROM quiz_sessions qs
    WHERE qs.id = p_session_id
      AND qs.student_id = auth.uid()
      AND qs.deleted_at IS NULL
      AND qs.voided_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  -- Ownership verified above via EXISTS on quiz_sessions.
  -- This function runs as owner postgres (BYPASSRLS) — do not remove the guard.
  RETURN QUERY
  SELECT DISTINCT ON (sa.question_id)
    sa.question_id, q.correct_option_id  -- mig 114 #823: collapsed LATERAL scan to the REVOKE-gated column
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id
  ORDER BY sa.question_id;
END;
$$;
```

#### `get_report_explanations` — explanations for reports (#1397)

`(p_session_id uuid)` returns `(question_id uuid, explanation_text text, explanation_image_url text)`, one row per question answered in the caller's own ended session. The student report reads both explanation columns here instead of from `questions`.

**Security:** `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Guards in order: `auth.uid()` (`Not authenticated`), active-user gate (`user not found or inactive`), session ownership + `ended_at IS NOT NULL` + `deleted_at IS NULL` (`Session not found, not owned, or not completed`), then `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'`. Then a voided attempt returns no rows and no error (mig `20261219000100`). `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated` (mig `20261215000300`). Reads `questions` by the session's answer rows (bypasses `questions` RLS, same as `get_report_correct_options`).

**Used by:** `apps/web/lib/queries/quiz-report-questions.ts` (`fetchExplanations`).

#### `get_own_voided_answers` — own graded answers of voided attempts, without the result

No args; returns `(source text, row_id uuid, session_id uuid, question_id uuid, selected_option_id text, response_text text, blank_index integer, response_time_ms integer, answered_at timestamptz)`. `source` names the table of the row: `quiz_session_answers` or `student_responses`. `source, row_id` is unique. It has no `is_correct` column. `answered_at` is `created_at` for a `student_responses` row.

**Security:** `public.get_own_voided_answers()` is a `SECURITY INVOKER` SQL wrapper with `SET search_path = ''`. `private.get_own_voided_answers()` is `SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`. Guards in order: `auth.uid()` (`Not authenticated`), active-user gate (`user not found or inactive`), `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'`. It reads only sessions with `student_id = auth.uid()`, `voided_at IS NOT NULL` and `deleted_at IS NULL`. Both functions: `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated` (mig `20261219000400`).

**Used by:** `apps/web/lib/gdpr/collect-voided-answers-query.ts` (`exportMyData`).

#### `get_live_internal_exam` — the caller's live internal exam (#1397)

No args; returns `(session_id uuid)`: one row for a student caller with a live internal exam, else no row. A staff caller (`users.role` not `student`) gets no row. `SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`; raises `not_authenticated`, `user not found or inactive`; built on `private.live_exam_mode()`. `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated` (mig `20261215000100`).

**Used by:** `apps/web/lib/queries/live-internal-exam.ts` (`getLiveInternalExamId`, `hasLiveInternalExam`, `getLiveInternalExamState`; each throws on an RPC error or an unexpected payload; the overdue read of `getLiveInternalExamState` fails open):
- `exportMyData` (`gdpr-actions.ts`): live exam returns `success: false`; error returns `Failed to export data`.
- `getQuestionStats` (`question-stats.ts`): live exam throws; error throws.
- `resume-helpers.ts`: a missing draft with a live exam returns `LIVE_EXAM_IN_PROGRESS`; error throws.
- `deleteDraft` (`draft-delete.ts`): after a successful settle, a live exam returns `success: false`; error returns `success: false`.
- `apps/web/lib/exam/exam-block-gate.ts` (the `proxy.ts` gate, calls the RPC directly): live exam redirects to `/app/exam-running`; error, timeout (2 s) or non-array payload logs and passes (fails open).
- `apps/web/app/app/exam-running/page.tsx` (`getLiveInternalExamState` with a 10 s `AbortSignal`): live exam shows the screen, none redirects to `/app/dashboard`; error or timeout throws to `error.tsx` (fails closed).

#### `private.live_exam_mode` — the live-exam predicate (#1397)

No args; returns text: the `mode` of the caller's `quiz_sessions` row with `ended_at IS NULL AND deleted_at IS NULL AND mode NOT IN ('smart_review','quick_quiz','discovery')` and either `mode = 'internal_exam'` with the caller an active student of the session's organisation (`users.role = 'student' AND deleted_at IS NULL AND users.organization_id = quiz_sessions.organization_id`; the deadline is dropped, the attempt stays live until closed) or `COALESCE(now() <= private.session_deadline(started_at, time_limit_seconds, extra_seconds), true)` (staff internal exams, a student in another organisation than the session, and the other modes), else NULL. The only copy of the predicate. `SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`; no `auth.uid()` raise (NULL for an unauthenticated caller). `REVOKE EXECUTE … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated` (mig `20261215000100`; predicate changed in `20261218000100`, #2207). Policies call it as `(select private.live_exam_mode())` so it evaluates once per statement.

#### `get_admin_report_correct_options` — admin variant (org-scoped)

Same return shape as `get_report_correct_options` but scoped by organization instead of student. Returns the **MC** key (`correct_option_id`) only, for any completed session in the caller's org — non-MC answer keys are delivered by the sibling `get_admin_report_answer_keys` (above), added in migration `20260824000100`.

**Security:** Validates `auth.uid()`, `is_admin()`, org membership, session completion (`ended_at IS NOT NULL`), and soft-delete status. Added in migration `20260406000005` + `20260406000006`.

**Used by:** `lib/queries/admin-quiz-report.ts` → admin session report page at `/app/admin/dashboard/sessions/[id]`.

#### `get_admin_report_answer_keys` — admin variant of `get_report_answer_keys` (org-scoped)

Type-aware non-MC answer-key delivery for the admin session report: the ADMIN, org-scoped sibling of `get_report_answer_keys` (below). Delivers the correct answers for the **non-MC** questions (`short_answer`, `dialog_fill`, `ordering`, `diagram_label`) answered in a completed session belonging to the caller's org — `get_admin_report_correct_options` (above) covers the MC key only, so before this RPC the admin report had no answer-key read path for non-MC question types. Added in migration `20260824000100`.

**Parameters:** `p_session_id uuid`.

**Returns:** `(question_id uuid, question_type text, blank_index int, answer_key text)` — same shape and per-type row semantics as `get_report_answer_keys` below (one row per question for `short_answer`; one row per blank/slot/zone for `dialog_fill`/`ordering`/`diagram_label`; no rows for `multiple_choice`). The four `RETURN QUERY` branches are copied verbatim from `get_report_answer_keys`'s body.

**Security:** Validates `auth.uid()`, `is_admin()`, then resolves the caller's `organization_id` via a `users` lookup folding the active-user gate (`deleted_at IS NULL` — a soft-deleted admin resolves no row, so `v_org_id` stays NULL and the call raises). Verifies the session exists, belongs to the caller's org, and is completed (`ended_at IS NOT NULL AND deleted_at IS NULL`). The `questions` JOIN takes the same §15 carve-out as `get_report_answer_keys` — no `q.deleted_at IS NULL` filter, because the reachable question set is bounded by the immutable, write-once `quiz_session_answers.question_id`, not by the questions table's own soft-delete state — so a question soft-deleted after it was answered still reveals its key in the historical admin report. No active-exam-session deny-by-default guard: the RPC takes only `p_session_id` and requires `ended_at IS NOT NULL`, so it cannot be aimed at an in-progress session.

**Used by:** `lib/queries/admin-quiz-report.ts` → admin session report page at `/app/admin/dashboard/sessions/[id]`. Read through `fetchAllRpcRows` (`lib/supabase-rpc.ts`) — see the paging note under `get_report_answer_keys` below; the same per-element cardinality applies.

#### `get_report_answer_keys` — non-MC answer keys for reports

Type-aware sibling of `get_report_correct_options`: delivers the correct answers for the **non-MC** questions answered in a completed session owned by the caller, so the report can show the canonical answer alongside the student's response. MC keys still come from `get_report_correct_options` (this RPC returns no rows for MC questions). Added in migration 133 (#697, VFR RT Phase 4); extended in **mig 149** (VFR RT Phase 5) with an `ordering` branch; extended in **mig 156** (VFR RT Phase 6) with a `diagram_label` branch. `RETURNS TABLE` is unchanged across all three extensions, so each uses `CREATE OR REPLACE` (no DROP) — every existing branch is re-emitted verbatim.

**Returns:** `(question_id uuid, question_type text, blank_index int, answer_key text)` —
- `short_answer`: one row per question, `blank_index = NULL`, `answer_key = canonical_answer`.
- `dialog_fill`: one row **per blank** (`blank_index` from `blanks_config` `'index'`, `answer_key` from `'canonical'`).
- `ordering`: one row **per slot** — `blank_index` = 0-based slot index (from `WITH ORDINALITY`, `idx - 1`), `answer_key` = the canonical item TEXT at that slot (the stored array order of `questions.ordering_items`). `ordering_items` is REVOKE-gated from `authenticated`; SECURITY DEFINER bypasses the gate, scoped to the owning student's own completed session.
- `diagram_label`: one row **per zone** — `blank_index` = the zone's 0-based ordinal position within `diagram_config.zones` (from `WITH ORDINALITY`, `idx - 1` — the SAME index `_grade_record_diagram_label`, mig 154, derives, so report rows line up with `quiz_session_answers.blank_index` by construction), `answer_key` = the display TEXT of the label canonically assigned to that zone via a **2-hop resolve**: zone (at this ordinal) → the `diagram_config.answer` entry matching `zone_id` → its `label_id` → that label's `text` in `diagram_config.labels`. Not a single-expression projection like ordering's `elem->>'text'`, because the canonical answer for a zone is not embedded in the zone object itself. `diagram_config` is REVOKE-gated from `authenticated` by omission from mig 094's grant (mirrors `ordering_items`, N6); SECURITY DEFINER bypasses the gate, scoped to the owning student's own completed session.
- `multiple_choice`: no rows.

**Security:** Same guard set as `get_report_correct_options` (incl. `live_exam_in_progress`, mig `20261215000300`, #1397) — `auth.uid()` not null, active-user gate (`deleted_at IS NULL`), session ownership (`student_id = auth.uid()`), completion (`ended_at IS NOT NULL`), session soft-delete, `SET search_path = public, pg_temp`. A voided attempt returns no rows and no error (mig `20261219000100`). Reads the REVOKE-gated answer-key columns (`canonical_answer`, `blanks_config`, `ordering_items`, `diagram_config`) under SECURITY DEFINER. The `questions` JOIN omits `deleted_at` under the §15 frozen-config carve-out (`quiz_session_answers.question_id` is a write-once FK on the immutable, append-only answers table) — see `docs/security.md` §15. All body columns are table-qualified to avoid a deferred `42702` against the OUT params.

**Used by:** `lib/queries/quiz-report-questions.ts` → the post-session report at `/app/quiz/report` (and the shared internal-exam report).

**Paging (client contract):** rows are per-element, not per-question, so one session can exceed PostgREST's `max_rows` cap: a session holds up to 500 questions and each contributes one row per blank/slot/zone. The cap is `POSTGREST_MAX_ROWS` (`apps/web/lib/supabase-paginate.ts`), which tracks `max_rows` in `supabase/config.toml`; read it there rather than trusting a number quoted here. Every caller must route through `fetchAllRpcRows` (`lib/supabase-rpc.ts`) rather than reading this RPC unpaged; it re-fetches ordered by `(question_id, blank_index)` when an unpaged read returns exactly the cap. Derive the current call sites: `grep -rn "fn: '\(get_report_answer_keys\|get_admin_report_answer_keys\)'" apps/web/lib` (anchoring on the `fn:` key keeps comments and test mocks out of the result). Same truncation class as umbrella #668.

#### `check_quiz_answer` — verify answer + return explanation

Verifies a student's answer for a question during an active quiz session. Returns correctness, correct option ID, and explanation. Requires session ownership.

**Key behavior:**
- Active-user gate: soft-deleted callers are rejected (closes issue #823 hardening)
- Practice-mode guard: only `smart_review` and `quick_quiz` sessions are accepted; all other modes (`mock_exam`, `internal_exam`, `vfr_rt_exam`) are rejected with `unsupported_session_mode` (prevents a mid-exam answer oracle; exam completion goes through `finish_quiz_session`)
- Validates that the session belongs to the current student and is still active
- Validates that the question belongs to the session's locked question set (via immutable config.question_ids)
- Validates config.question_ids is properly formed (explicit NULL check for the array key)
- Returns only the correct option ID and explanation — never exposes the full options array
- Used for immediate feedback during quiz sessions (the saved answers are graded later by `finish_quiz_session`)
- Grading delegated to `_answer_feedback` (migration 20261020000600, #1549)
- Saves a non-NULL selection to `quiz_session_progress` after grading (mig `20261002000700`, #1026); raises `invalid_answer` / `session_taken_over` / `invalid_time_spent` from the save, which rolls back the whole call

**Parameters:**
- `p_question_id` — UUID of the question being answered
- `p_selected_option_id` — the selected option ('a', 'b', 'c', or 'd')
- `p_session_id` — UUID of the active quiz session (added in migration 029 for security hardening)
- `p_device_id` — UUID of the active device (`DEFAULT NULL`)
- `p_time_spent_ms` — time spent on the question in milliseconds (`DEFAULT NULL`)

**Returns:**
- `is_correct` — boolean indicating correctness
- `correct_option_id` — the correct option ('a', 'b', 'c', or 'd')
- `explanation_text` — explanation text for the question
- `explanation_image_url` — optional explanation image URL

```sql
CREATE OR REPLACE FUNCTION check_quiz_answer(
  p_question_id        uuid,
  p_selected_option_id text,
  p_session_id         uuid,
  p_device_id          uuid DEFAULT NULL,
  p_time_spent_ms      int  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student_id        uuid := auth.uid();
  v_config            jsonb;
  v_mode              text;
  v_q                 public.questions;
  v_result            jsonb;
  v_session_question_ids uuid[];
BEGIN
  -- Auth guard
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  -- Active-user gate: soft-deleted callers fail closed before any session
  -- read.
  PERFORM 1
  FROM users
  WHERE id = v_student_id
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  -- Session ownership: verify the student owns an active session
  SELECT qs.config, qs.mode
  INTO v_config, v_mode
  FROM quiz_sessions qs
  WHERE qs.id = p_session_id
    AND qs.student_id = v_student_id
    AND qs.ended_at IS NULL
    AND qs.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session not found or not owned by this student';
  END IF;

  -- Practice modes only: this RPC returns is_correct / explanation /
  -- correct_option_id immediately, so accepting exam-mode sessions would be a
  -- mid-exam answer oracle. Exam completion goes through finish_quiz_session.
  IF v_mode NOT IN ('smart_review', 'quick_quiz') THEN
    RAISE EXCEPTION 'unsupported_session_mode';
  END IF;

  -- Guard against malformed config (same config-shape check as _grade_session_progress).
  -- jsonb_typeof(v_config->'question_ids') is NULL when the key is absent, and
  -- NULL <> 'array' is NULL (not true) — so the explicit IS NULL check is
  -- required or jsonb_array_elements_text below would run on a missing key.
  IF v_config IS NULL
     OR v_config->'question_ids' IS NULL
     OR jsonb_typeof(v_config->'question_ids') <> 'array' THEN
    RAISE EXCEPTION 'session config is malformed — question_ids not set';
  END IF;

  -- Verify question belongs to this session
  v_session_question_ids := ARRAY(SELECT jsonb_array_elements_text(v_config->'question_ids'))::uuid[];
  IF NOT (p_question_id = ANY(v_session_question_ids)) THEN
    RAISE EXCEPTION 'question % does not belong to session %', p_question_id, p_session_id;
  END IF;

  -- Fetch correct option and explanation.
  -- §15 carve-out (same posture as _grade_session_progress): no deleted_at filter — the
  -- question is fetched via the immutable write-once quiz_sessions.config.question_ids
  -- (membership verified above; locked at session start by
  -- trg_quiz_sessions_immutable_columns, mig 079), so a question soft-deleted
  -- mid-session must still be answerable for immediate feedback. See docs/security.md
  -- §15 and docs/database.md §3 "Scoring Soft-Deleted Questions".
  -- The MC key now lives in questions.correct_option_id (#823), not options[].correct.
  SELECT q.* INTO v_q FROM questions q WHERE q.id = p_question_id;

  IF NOT FOUND OR v_q.question_type <> 'multiple_choice' THEN
    RAISE EXCEPTION 'question not found or has no correct option';
  END IF;

  v_result := _answer_feedback(v_q, jsonb_build_object('selected_option_id', p_selected_option_id));

  -- Cross-device resume (#1026): persist the graded answer in the same call, after every guard and
  -- grading step. A NULL selection (viewed, unanswered) writes nothing. A malformed answer raises
  -- invalid_answer; session_taken_over / invalid_time_spent also raise here. A raise rolls back the
  -- whole call, so a graded result is never returned for a refused save.
  IF p_selected_option_id IS NOT NULL THEN
    IF NOT COALESCE(
         _validate_progress_answer(
           jsonb_build_object('selected_option_id', p_selected_option_id), 'multiple_choice'),
         false) THEN
      RAISE EXCEPTION 'invalid_answer';
    END IF;
    PERFORM _save_progress_row(
      p_session_id, p_question_id, v_student_id,
      jsonb_build_object('selected_option_id', p_selected_option_id),
      p_time_spent_ms, p_device_id
    );
  END IF;

  RETURN v_result;
END;
$$;

-- Re-grant (idempotent).
GRANT EXECUTE ON FUNCTION check_quiz_answer(uuid, text, uuid, uuid, int) TO authenticated;
```

#### `check_non_mc_answer` — immediate-feedback grader for short_answer, dialog_fill, ordering, and diagram_label (migs 119/146/153)

Added in **mig 119** (supabase `20260621000200`, #697 Phase 2). Extended in **mig 146** (VFR RT Phase 5) to add `ordering` grading and a 5th parameter `p_order`. Extended in **mig 153** (VFR RT Phase 6) to add `diagram_label` grading and a 6th parameter `p_mapping`. Companion to `check_quiz_answer` (mig 117): that RPC handles `multiple_choice`; this one handles `short_answer`, `dialog_fill`, `ordering`, and `diagram_label`. All are practice-mode-only immediate-feedback graders.

**Grading moved (mig 20261020000400, #1549):** the per-type grading branches now live in `_answer_feedback` (migration 20261020000300). The body keeps its guards, the per-type NULL / other-param checks (array-type checks are the helper's) and the progress save, and calls `_answer_feedback(v_q, v_answer)`.

**Signature change (mig 153):** `DROP FUNCTION IF EXISTS check_non_mc_answer(uuid, uuid, text, jsonb, jsonb)` then `CREATE FUNCTION` with the 6-arg signature (CREATE OR REPLACE cannot change the argument list; the old 5-arg overload is removed to avoid ambiguous-call errors). Every existing branch (short_answer/dialog_fill/ordering) and the guard prologue is re-emitted **verbatim** from the latest definition (mig 146) — only the `diagram_label` branch + the `diagram_config` fetch + the `p_mapping` param are new. The 4-way `answer_type_mismatch` parity is maintained: every branch's mismatch guard now also rejects a non-NULL `p_mapping` when `p_mapping` is not that branch's own param.

**Guard set (mirrors `check_quiz_answer` exactly — security.md rule 11c sibling-guard consistency):**
1. Auth check — `auth.uid()` NULL raises `not_authenticated`.
2. Active-caller gate — soft-deleted callers raise `user_not_found_or_inactive` before any session read.
3. Session ownership — `quiz_sessions` has multiple permissive SELECT policies; explicit `qs.student_id = v_student_id` scope required (security.md §3 / rule 11).
4. Practice-mode whitelist — only `smart_review` and `quick_quiz`; all others raise `unsupported_session_mode` (prevents a mid-exam answer oracle; exam grading goes through `finish_quiz_session`).
5. Config-shape guard — explicit NULL check on `v_config->'question_ids'` before `jsonb_typeof`.
6. Membership check — `p_question_id` must be in `config.question_ids`; **must precede the answer-key column read** (§15 ordering).
7. Question row read (answer-key columns) — §15 carve-out: no `deleted_at` filter (accessed via immutable write-once `config.question_ids`; locked by `trg_quiz_sessions_immutable_columns`, mig 079).
8. Type gate — rejects `multiple_choice` with `unsupported_question_type` (those go through `check_quiz_answer`).

**§15 carve-out:** `check_non_mc_answer` joins the practice-grader family alongside `check_quiz_answer` in the `docs/security.md §15` carve-out list. See also §3 "Other functions sharing this carve-out" above.

**Return shape** (`RETURNS jsonb`):
```json
{
  "is_correct": true,
  "correct_answer": "Wilco",          // short_answer: canonical text; null for dialog_fill, ordering, and diagram_label
  "blanks": [                          // dialog_fill: per-blank results; null for short_answer, ordering, and diagram_label
    { "index": 0, "is_correct": true, "canonical": "Wilco" },
    { "index": 1, "is_correct": false, "canonical": "Negative" }
  ],
  "correct_order": ["id-a", "id-b"],  // ordering: canonical item IDs in array order; null for short_answer, dialog_fill, and diagram_label
  "correct_mapping": [{ "zone_id": "z1", "label_id": "l3" }],  // diagram_label: raw canonical zone->label answer array; null otherwise
  "explanation_text": "...",
  "explanation_image_url": null
}
```

**Grading semantics:**
- `short_answer` — `p_response_text` required, `p_blank_answers`, `p_order`, and `p_mapping` must be NULL. Compares against `canonical_answer` and `accepted_synonyms` via `answer_matches()` (mig 158) — case/whitespace/punctuation-insensitive through `normalize_answer()` (mig 101), and typo-tolerant except on tokens containing digits.
- `dialog_fill` — `p_blank_answers` (jsonb array of `{blank_index, response_text}`) required, `p_response_text`, `p_order`, and `p_mapping` must be NULL. Top-level `is_correct` is true only when every blank in `blanks_config` was both answered AND correct (full-coverage denominator via `DISTINCT count` — mirrors the exam grader `_grade_record_dialog_fill`). Each blank is compared via `answer_matches()` (mig 158), same typo tolerance as `short_answer`.
- `ordering` — `p_order` (jsonb array of item IDs in the student's submitted sequence) required, `p_response_text`, `p_blank_answers`, and `p_mapping` must be NULL. Correct iff the submitted ID sequence equals the canonical stored array order of `ordering_items`, element-for-element (binary — partial credit is a batch-submit/report concern, not immediate feedback's signal). The revealed `correct_order` is an array of **canonical item IDs** (not texts) because two items may share display text; the client maps each id back to its text for display.
- `diagram_label` — `p_mapping` (jsonb array of `{zone_id, label_id}` the student placed) required, `p_response_text`, `p_blank_answers`, and `p_order` must be NULL. Correctness is a **SET comparison** (order in the array is meaningless, unlike `ordering`): every zone must be covered exactly once (`jsonb_array_length(p_mapping) = jsonb_array_length(diagram_config.answer)` AND distinct `zone_id` count matches) and every submitted `{zone_id, label_id}` pair must match the canonical `diagram_config.answer` entry for that zone. The revealed `correct_mapping` is the raw `{zone_id, label_id}` answer array — the client already holds the full zones + labels arrays from the initial delivery (mig 152), so it resolves ids to display text/position locally, same posture as `ordering`'s revealed id-only `correct_order`.

**Parameters:**
- `p_question_id` — UUID of the question being answered
- `p_session_id` — UUID of the active quiz session
- `p_response_text` — student's free-text answer (`short_answer` only; DEFAULT NULL)
- `p_blank_answers` — array of `{blank_index, response_text}` objects (`dialog_fill` only; DEFAULT NULL)
- `p_order` — array of item IDs in student's submitted sequence (`ordering` only; DEFAULT NULL)
- `p_mapping` — array of `{zone_id, label_id}` the student placed (`diagram_label` only; DEFAULT NULL)
- `p_device_id` — UUID of the active device (`DEFAULT NULL`)
- `p_time_spent_ms` — time spent on the question in milliseconds (`DEFAULT NULL`)

**Signature (mig `20261002000800`, #1026 — saves the answer to `quiz_session_progress` after grading):**
```sql
DROP FUNCTION check_non_mc_answer(uuid, uuid, text, jsonb, jsonb, jsonb);

CREATE FUNCTION check_non_mc_answer(
  p_question_id   uuid,
  p_session_id    uuid,
  p_response_text text  DEFAULT NULL,
  p_blank_answers jsonb DEFAULT NULL,
  p_order         jsonb DEFAULT NULL,
  p_mapping       jsonb DEFAULT NULL,
  p_device_id     uuid  DEFAULT NULL,
  p_time_spent_ms int   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
```

`GRANT EXECUTE ON FUNCTION check_non_mc_answer(uuid, uuid, text, jsonb, jsonb, jsonb, uuid, int) TO authenticated;`

---

#### `start_discovery` — Discovery start in one RPC (mig `20261020000100`, #1548)

`start_discovery(p_subject_id, p_topic_ids, p_subtopic_ids, p_count, p_filters, p_calc_mode DEFAULT 'all', p_has_image DEFAULT 'all') RETURNS jsonb` — `{session_id, questions[], flagged_ids[]}`. `SECURITY DEFINER`, `SET search_path = public, pg_temp`, EXECUTE TO `authenticated` (REVOKE FROM PUBLIC, anon).

Order: `auth.uid()` null → `not_authenticated`; active-user + org read → `user_not_found_or_inactive`; live internal exam (`private.live_exam_mode() = 'internal_exam'`) → `another_session_active`, before the draw (mig `20261215000900`, #1397); one statement draws from `_filtered_question_pool(…, 'multiple_choice')` (the `'all'` filter sentinel removed first) joined to `questions` on `organization_id = v_org_id` AND `deleted_at IS NULL AND status = 'active' AND question_type = 'multiple_choice'`, `ORDER BY random() LIMIT LEAST(GREATEST(COALESCE(p_count,0),0),500)`, and builds the id array and the answer-key payload from those same rows; empty draw → `session_id` null, `questions` and `flagged_ids` empty, returned with no session or audit row and no session change (the caller's live sessions are untouched and none of the checks below run); any other active session (any mode except `discovery`, exam modes included) → `another_session_active`, raised before the payload is returned; soft-delete the caller's own active `discovery` rows; INSERT `quiz_sessions` (`mode='discovery'`, `config.question_ids` = draw order) with `EXCEPTION WHEN unique_violation THEN RAISE 'another_session_active'` (no replay branch); `discovery.started` audit event; `questions` = the answer-key payload in draw order; `flagged_ids` = the caller's `active_flagged_questions` rows within the draw. Tokens raised: `not_authenticated`, `user_not_found_or_inactive`, `another_session_active`.

`startStudy` calls it. `get_random_question_ids` stays (`start_practice_quiz` calls it).

---

#### `start_practice_quiz` — practice start in one RPC (mig `20261020000100`, #1548)

`start_practice_quiz(p_subject_id, p_topic_ids, p_subtopic_ids, p_count, p_filters, p_calc_mode DEFAULT 'all', p_has_image DEFAULT 'all') RETURNS jsonb` — `{session_id, question_ids[]}`. `SECURITY INVOKER`, `SET search_path = public`, EXECUTE TO `authenticated` (REVOKE FROM PUBLIC, anon).

Draws via `get_random_question_ids` (same pool and 500 cap, no type restriction; the `'all'` filter sentinel is removed first), then `start_quiz_session('quick_quiz', p_subject_id, <topic id or NULL>, ids)`; the topic id is passed only when exactly one topic is given and every drawn id has that topic (the pool ORs topic and subtopic scopes), else NULL. A NULL `auth.uid()` raises `Not authenticated` first (unreachable through PostgREST). Every other start guard (auth, active user, mode, `another_session_active`, id validation, audit) runs inside `start_quiz_session`. Empty draw → `session_id` null, no row, and a soft-deleted caller raises `user not found or inactive` (the `start_quiz_session` gate is skipped on that path). Successor to `get_random_question_ids` + `start_quiz_session` as called by `startQuizSession`; both stay, since this function calls them.

---

#### `start_quiz_session` — locks question set atomically

**Migration history:** `20260430000008` — adds `AND deleted_at IS NULL` to the audit `actor_role` subquery on `users` (security.md §10, closes #573). `20260430000010` — replaces the scattered `users` subqueries with a single top-level active-user gate (`SELECT organization_id, role INTO v_org_id, v_role ... AND deleted_at IS NULL` + `IF NOT FOUND RAISE 'user not found or inactive'`); both INSERTs now read from the locals (PR #599 CR root-cause fix). `20260506000001_start_quiz_session_harden_input.sql` — adds input validation on `p_question_ids` (closes #622). `20260508000001_start_quiz_session_mode_whitelist.sql` — hard whitelist on `p_mode`: rejects `mock_exam` and `internal_exam` (which must be created exclusively by `start_exam_session` and `start_internal_exam_session`) with `mode_not_allowed` (closes #629). `20260606000002` — adds NULL guard to mode check (`p_mode IS NULL OR p_mode NOT IN (...)`) and a 500-element cap on `p_question_ids`: raises `too_many_questions` when `array_length(p_question_ids, 1) > 500` (mig 086, #275; matches the Zod cap in the Server Action). **mig 141 (`20260629000600`, #1011)** — adds the single-active-session guard: after the active-user gate it auto-soft-deletes the caller's own abandoned `discovery` row, then raises `another_session_active` if any other active session exists (the structural complement to the answer-key oracle guards — see §11d in `docs/security.md`); also adds an `array_ndims(p_question_ids) <> 1` flat-array guard (rejects a multidimensional array that `to_jsonb()` would persist as nested JSON) and wraps the INSERT in an `EXCEPTION WHEN unique_violation` handler mapping the global `uq_one_active_session_per_student` index (mig 136) race to the same `another_session_active` token. `20261028001100` (#1637) — raises `not_enrolled` after the active-user gate when `p_subject_id` is outside `private.accessible_subject_ids()`, and the `p_question_ids` count admits only questions of accessible subjects, so a hidden question raises `invalid_question_ids` like a random id.

**Validation contract** (raised in this order: auth → mode whitelist → active-user gate → enrolment pre-gate → single-active-session guard → input validation):
- `'Not authenticated'` — `auth.uid()` returns NULL.
- `'mode_not_allowed'` — `p_mode` IS NULL or is not in `('smart_review','quick_quiz')`. Runs immediately after the auth check (before the active-user gate) so attackers cannot probe `'user inactive'` vs `'mode invalid'` via timing or error differences. mock_exam sessions are created exclusively by `start_exam_session` (mig 040) after exam config validation; internal_exam sessions by `start_internal_exam_session` (mig 058).
- `'user not found or inactive'` — caller soft-deleted between auth and gate.
- `'not_enrolled'` (mig `20261028001100`, #1637) — `p_subject_id` is not in `private.accessible_subject_ids()`; raised before any subject-scoped read. A NULL `p_subject_id` falls through unless the caller has no accessible subject.
- `'another_session_active'` (mig 141, #1011) — the caller already holds another active session in any other mode. The guard first auto-soft-deletes the caller's own abandoned `discovery` row, then raises if any other active (`ended_at IS NULL AND deleted_at IS NULL`) session exists. Practice never resumes server-side, so there is no self-exclusion. Also raised by the INSERT's `unique_violation` handler as the concurrent-race backstop against the global `uq_one_active_session_per_student` index (mig 136).
- `'no_questions_provided'` — `p_question_ids` is NULL or empty (`array_length(...) IS NULL`).
- `'too_many_questions'` — `array_length(p_question_ids, 1) > 500` (mig 086, #275), checked immediately after the `no_questions_provided` guard. A direct RPC caller cannot bypass it.
- `'invalid_question_ids'` — raised in three cases: (a) `p_question_ids` contains a duplicate UUID (set-based `count(DISTINCT)` mismatch with `array_length`), (b) at least one UUID does not resolve to a question that is in the caller's organization, has `status = 'active'`, has `deleted_at IS NULL`, and matches `p_subject_id` / `p_topic_id` when those parameters are non-NULL and whose subject is in `private.accessible_subject_ids()` (mig `20261028001100`), or (c) `p_question_ids` is multidimensional (`array_ndims <> 1`, mig 141).
- `p_subject_id` and `p_topic_id` MAY be NULL (smart_review mode crosses subjects/topics); the per-question subject/topic match is skipped for the NULL parameter, while the org + active + soft-delete checks always apply.

```sql
CREATE OR REPLACE FUNCTION start_quiz_session(
  p_mode         text,
  p_subject_id   uuid,
  p_topic_id     uuid,
  p_question_ids uuid[]    -- pre-selected by application, locked here
)
RETURNS uuid               -- session id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session_id uuid;
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_role text;
  v_count int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Mode whitelist (mig 081/086, closes #629): only student-facing practice modes.
  -- NULL p_mode also raises mode_not_allowed (mig 086 null-guard).
  -- mock_exam => start_exam_session; internal_exam => start_internal_exam_session.
  IF p_mode IS NULL OR p_mode NOT IN ('smart_review', 'quick_quiz') THEN
    RAISE EXCEPTION 'mode_not_allowed';
  END IF;

  -- Top-level active-user gate (PR #599): one lookup, then reuse v_org_id / v_role
  -- in both INSERTs below. Replaces three scattered subqueries on `users`.
  SELECT organization_id, role
  INTO v_org_id, v_role
  FROM users
  WHERE id = v_uid
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  -- Single-active-session invariant (mig 141, #1011; index mig 136): at most one
  -- active session per student across ALL modes. Auto-clear an abandoned ephemeral
  -- Discovery row, then block on ANY other active session (practice never resumes
  -- server-side, so no self-exclusion).
  UPDATE quiz_sessions SET deleted_at = now()
   WHERE student_id = v_uid AND mode = 'discovery'
     AND ended_at IS NULL AND deleted_at IS NULL;
  IF EXISTS (
    SELECT 1 FROM quiz_sessions qs
     WHERE qs.student_id = v_uid
       AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;

  -- Input validation (mig 20260506000001, closes #622).
  IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'no_questions_provided';
  END IF;

  -- Reject a multidimensional array (mig 141): to_jsonb() would otherwise persist
  -- nested JSON in config.question_ids. Practice ids must be a flat uuid[].
  IF array_ndims(p_question_ids) <> 1 THEN
    RAISE EXCEPTION 'invalid_question_ids';
  END IF;

  -- Array length cap (mig 086, #275).
  IF array_length(p_question_ids, 1) > 500 THEN
    RAISE EXCEPTION 'too_many_questions';
  END IF;

  -- Reject duplicate UUIDs (would otherwise silently double-count below).
  SELECT count(DISTINCT qid) INTO v_count
  FROM unnest(p_question_ids) AS qid;
  IF v_count <> array_length(p_question_ids, 1) THEN
    RAISE EXCEPTION 'invalid_question_ids';
  END IF;

  -- Verify every UUID resolves to an active, in-org, non-deleted question
  -- matching the (subject, topic) scope. NULL p_subject_id / p_topic_id =>
  -- smart_review mode; the corresponding match is skipped, but org + active +
  -- soft-delete checks always apply.
  SELECT count(*) INTO v_count
  FROM unnest(p_question_ids) AS qid
  JOIN public.questions q ON q.id = qid
  WHERE q.organization_id = v_org_id
    AND (p_subject_id IS NULL OR q.subject_id = p_subject_id)
    AND (p_topic_id   IS NULL OR q.topic_id   = p_topic_id)
    AND q.status = 'active'
    AND q.deleted_at IS NULL;

  IF v_count <> array_length(p_question_ids, 1) THEN
    RAISE EXCEPTION 'invalid_question_ids';
  END IF;

  -- Race backstop (mig 141): the global uq_one_active_session_per_student index
  -- (mig 136) catches a concurrent start that also passed the pre-check guard;
  -- map it to the same single-active error.
  BEGIN
    INSERT INTO quiz_sessions
      (organization_id, student_id, mode, subject_id, topic_id,
       config, total_questions)
    VALUES (
      v_org_id,
      v_uid,
      p_mode,
      p_subject_id,
      p_topic_id,
      jsonb_build_object('question_ids', to_jsonb(p_question_ids)),
      array_length(p_question_ids, 1)
    )
    RETURNING id INTO v_session_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'another_session_active';
  END;

  -- Audit log
  INSERT INTO audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id)
  VALUES (
    v_org_id,
    v_uid,
    v_role,
    'quiz_session.started',
    'quiz_session',
    v_session_id
  );

  RETURN v_session_id;
END;
$$;
```

#### `get_daily_activity` — analytics: daily answer counts

Returns daily answer totals for the last N days, zero-filled via `generate_series`.

**Parameters:**
- `p_days` — clamped to [1, 365] via RAISE EXCEPTION if out of range

```sql
CREATE OR REPLACE FUNCTION get_daily_activity(
  p_student_id UUID,
  p_days       INT DEFAULT 30
)
RETURNS TABLE (day DATE, total BIGINT, correct BIGINT, incorrect BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
-- Auth: auth.uid() NULL check + IS DISTINCT FROM guard + active-user gate + WHERE clause
-- Active-user gate: mig 20260824000300 (security.md rule 12) — raises
--   'user not found or inactive' for a soft-deleted caller holding a live JWT
-- Validation: p_days must be 1–365, raises exception if outside range
-- Soft-delete: reads only counted_student_responses (view over student_responses, which has no deleted_at column) (exempt)
```

#### `get_subject_scores` — analytics: average scores by subject

Returns average quiz scores for the N most recently tested subjects.

**Parameters:**
- `p_limit` — clamped to [1, 100] via RAISE EXCEPTION if out of range

```sql
CREATE OR REPLACE FUNCTION get_subject_scores(
  p_student_id UUID,
  p_limit      INT DEFAULT 5
)
RETURNS TABLE (subject_id UUID, subject_name TEXT, subject_short TEXT, avg_score NUMERIC, session_count BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
-- Auth: auth.uid() NULL check + IS DISTINCT FROM guard + active-user gate + WHERE clause
-- Active-user gate: mig 20260824000300 (security.md rule 12)
-- Validation: p_limit must be 1–100, raises exception if outside range
-- Soft-delete: AND qs.deleted_at IS NULL on quiz_sessions (mig 20260824000300, rule 9) —
--   a discarded session no longer moves the student's average
```

#### `is_admin()` — Admin role check helper

Returns `boolean`. SECURITY DEFINER with `SET search_path = public, pg_temp`.
Checks `auth.uid()` against `users.role = 'admin'` AND `deleted_at IS NULL` (migration 20260429000001). Returns `false` (not an exception) when no user is authenticated, so it is safe to call from RLS policies without causing errors for unauthenticated requests.

Used by RLS policies across admin-gated tables; derive the set: `select tablename, policyname from pg_policies where coalesce(qual,'')||coalesce(with_check,'') ~ 'is_admin'`. The admin void RPC (`void_internal_exam_code`) re-checks `is_admin()` internally; student code consumption via `start_internal_exam_session` is authorized by ownership/code validation, not admin role.

```sql
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid() AND role = 'admin' AND deleted_at IS NULL
  );
$$;
```

#### `private.is_active_user()` — Active-caller check helper

Returns `boolean`. `LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''` (migration `20261025000100`, #1607). True when `public.users` holds a row with `id = (select auth.uid())` and `deleted_at IS NULL`. The explicit `deleted_at IS NULL` filter makes it false for a deactivated caller in every context, including inside a SECURITY DEFINER caller, which runs as owner `postgres` (BYPASSRLS); `auth.uid()` still reads the JWT claim. EXECUTE: `authenticated` only (revoked from PUBLIC, `anon`).

Lives in schema `private`, the only schema this repo creates besides `public`: USAGE granted to `authenticated` only, not in `supabase/config.toml` `schemas`, so PostgREST does not expose it. Used by the `<table>_select_active_caller` RESTRICTIVE policies; derive the set: `select tablename, policyname from pg_policies where permissive = 'RESTRICTIVE'`. New policies and functions call `(select private.is_active_user())` (`private.accessible_subject_ids()` checks `u.deleted_at IS NULL` inline); a SECURITY DEFINER caller still RAISEs its family's active-user token when it is false; existing inline `EXISTS` / `PERFORM` gates stay (Decision 151).

```sql
CREATE OR REPLACE FUNCTION private.is_active_user()
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.deleted_at IS NULL) $$;
```

#### `record_login` — audit login events (CAA compliance)

Records a `student.login` event in `audit_events` after successful email+password sign-in. Called from the `/auth/login-complete` server route.

**Security:**
- `SECURITY DEFINER` with `SET search_path = public, pg_temp` and manual `auth.uid()` check.
- Queries `users` with `deleted_at IS NULL` — soft-deleted users cannot generate audit events (runs as owner `postgres`, BYPASSRLS, so this filter is mandatory).
- 60-second rate limit prevents duplicate events from rapid re-logins.

```sql
CREATE OR REPLACE FUNCTION record_login()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid    UUID := auth.uid();
  _org_id UUID;
  _role   TEXT;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT organization_id, role INTO _org_id, _role
  FROM users WHERE id = _uid AND deleted_at IS NULL;

  IF _org_id IS NULL THEN RAISE EXCEPTION 'User not found'; END IF;

  -- Rate-limit: skip if login recorded in last 60 seconds
  IF EXISTS (
    SELECT 1 FROM audit_events
    WHERE actor_id = _uid AND event_type = 'student.login'
      AND created_at > now() - interval '60 seconds'
  ) THEN RETURN; END IF;

  INSERT INTO audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, metadata)
  VALUES (_org_id, _uid, _role, 'student.login', 'session',
    jsonb_build_object('method', 'password'));
END;
$$;
```

#### `record_auth_event` — audit events for auth Server Actions

Records authentication-related audit events (`user.password_changed`, `user.password_reset`, `user.deactivated`, `user.created`) after successful auth mutations. Called from Server Actions: `changePassword`, `setPasswordFromLink`, `resetOwnPassword` (all three via `recordOwnPasswordSet`), `toggleStudentStatus` (deactivate path), `createStudent`, `sendLoginInstructions` (`user.password_reset`, on token issue). Auth mutations were previously unaudited; this RPC provides a generic, self-defending audit interface.

**Security:**
- `SECURITY DEFINER` with `SET search_path = public, pg_temp` and manual `auth.uid()` check.
- Actor ID and role are derived from `auth.uid()` via a `deleted_at`-filtered `users` lookup (security.md §7 + §10) — never from caller input.
- `event_type` is whitelisted. Self-service event (`user.password_changed`) forces `resource_id = actor_id`. Admin events (`user.password_reset`, `user.deactivated`, `user.created`) require the caller's role = `'admin'`. The RPC does **not** re-SELECT the resource to org-scope it: such a lookup would need an `AND deleted_at IS NULL` filter per security.md §9, which would reject the `user.deactivated` audit (whose target is already soft-deleted by audit time). The audit row's `organization_id` is always the **actor's** org, so a bogus `resource_id` only adds a self-referential row to the admin's own log — no cross-org read or write.
- Callers invoke the RPC through the **acting user's client** (the student for `changePassword`, the admin's `requireAdmin()` client for admin actions) so `auth.uid()` is the real actor — **never** through the service-role `adminClient` (which would have `auth.uid() = NULL`).
- Best-effort audit: if the RPC fails, the auth mutation has already succeeded. Failures are logged server-side, not surfaced to the caller.

**Parameters:**
- `p_event_type` — one of `'user.password_changed'`, `'user.password_reset'`, `'user.deactivated'`, `'user.created'`
- `p_resource_id` — UUID of the user record being acted upon (the actor for `password_changed`, the target for admin events)
- `p_metadata` — JSONB, optional additional event context (default `'{}'`)

**Returns:** void. Raises EXCEPTION if not authenticated, user not found/inactive, a non-admin attempts an admin event, a self event targets another user, or the event_type is not whitelisted.

```sql
CREATE OR REPLACE FUNCTION public.record_auth_event(
  p_event_type  TEXT,
  p_resource_id UUID,
  p_metadata    JSONB DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_org_id   UUID;
  v_role     TEXT;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM users
  WHERE id = v_actor_id AND deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF p_event_type = 'user.password_changed' THEN
    -- Self-service: a user may only record their own password change.
    IF p_resource_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'self event resource must be the actor';
    END IF;
  ELSIF p_event_type IN ('user.password_reset', 'user.deactivated', 'user.created') THEN
    -- Admin-only. No resource re-SELECT: it would need AND deleted_at IS NULL per
    -- §9, which would reject the user.deactivated audit (target already soft-deleted).
    -- The audit row's org is always the actor's own org, so a bogus resource_id is
    -- only self-referential log noise — no cross-org read or write.
    IF v_role <> 'admin' THEN
      RAISE EXCEPTION 'not authorized';
    END IF;
  ELSE
    RAISE EXCEPTION 'unsupported event_type: %', p_event_type;
  END IF;

  INSERT INTO audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (
    v_org_id, v_actor_id, v_role, p_event_type, 'user', p_resource_id,
    COALESCE(p_metadata, '{}'::jsonb)
  );
END;
$$;
```

#### `record_consent` — GDPR consent audit logging

Records a single consent decision (TOS acceptance, privacy policy acceptance). Called from `/consent` Server Action after user submits the consent form. Rule: R-PRIV-01. RLS blocks direct inserts.

**Security:**
- `SECURITY DEFINER` with `SET search_path = public, pg_temp` and manual `auth.uid()` check.
- Validates `p_document_type` (defense-in-depth: CHECK constraint + RPC validation).
- Verifies user exists and is not soft-deleted before INSERT.
- Captures IP address and user agent from request headers (optional).

**Returns:** void. Raises EXCEPTION on auth failure, invalid document_type, or user not found.

**Idempotency (mig 085, #386):** Before inserting an acceptance, the RPC runs an `EXISTS` pre-check for an existing `accepted = true` row with the same `(user_id, document_type, document_version)` and returns early (no-op) if one is found — the same idiom `check_consent_status` uses. A retried acceptance (double-submit, network retry, tab restore) therefore does not append a duplicate audit row. Rejections (`accepted = false`) are still inserted unconditionally — each rejection is a distinct event. An `ON CONFLICT` target was not used because `idx_user_consents_lookup` is a non-unique partial index; making it unique would require hard-deleting pre-existing duplicates from a GDPR table, so the EXISTS guard is preferred. A truly-concurrent pair of identical calls is not closed by this guard (would need the unique index) — this is no worse than prior behaviour and not the reported failure mode.

```sql
CREATE FUNCTION record_consent(
  p_document_type    TEXT,      -- 'terms_of_service', 'privacy_policy'
  p_document_version TEXT,      -- e.g. 'v1.0'
  p_accepted         BOOLEAN,   -- true = accepted, false = rejected
  p_ip_address       TEXT DEFAULT NULL,
  p_user_agent       TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Validate document_type (defense-in-depth)
  IF p_document_type NOT IN ('terms_of_service', 'privacy_policy') THEN
    RAISE EXCEPTION 'Invalid document_type: %', p_document_type;
  END IF;

  -- Verify user exists and is not soft-deleted
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = _uid AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  -- Idempotent acceptance (mig 085, #386): no-op if an identical accepted=true
  -- row already exists. ON CONFLICT is not usable — idx_user_consents_lookup is a
  -- non-unique partial index. Rejections (accepted=false) still insert unconditionally.
  IF p_accepted AND EXISTS (
    SELECT 1 FROM user_consents
    WHERE user_id = _uid
      AND document_type = p_document_type
      AND document_version = p_document_version
      AND accepted = true
  ) THEN
    RETURN;
  END IF;

  INSERT INTO user_consents
    (user_id, document_type, document_version, accepted, ip_address, user_agent)
  VALUES (_uid, p_document_type, p_document_version, p_accepted, p_ip_address, p_user_agent);
END;
$$;

GRANT EXECUTE ON FUNCTION record_consent(TEXT, TEXT, BOOLEAN, TEXT, TEXT) TO authenticated;
```

#### `check_consent_status` — check if user has accepted TOS + Privacy Policy

Queries the `user_consents` table to determine whether the authenticated user has accepted specific versions of the Terms of Service and Privacy Policy. Used by `/auth/login-complete` to decide whether to redirect to `/consent`.

**Security:**
- `SECURITY DEFINER` with manual `auth.uid()` check.
- Verifies user exists and is not soft-deleted.
- Returns boolean flags (not documents) — no sensitive data leakage.

**Returns:** TABLE(has_tos BOOLEAN, has_privacy BOOLEAN) — true if the user has an accepted consent record matching the provided versions.

```sql
CREATE FUNCTION check_consent_status(
  p_tos_version     TEXT,       -- Current TOS version (e.g. 'v1.0')
  p_privacy_version TEXT        -- Current Privacy Policy version (e.g. 'v1.0')
)
RETURNS TABLE(has_tos BOOLEAN, has_privacy BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Verify user exists and is not soft-deleted
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = _uid AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  RETURN QUERY
  SELECT
    EXISTS (
      SELECT 1 FROM user_consents
      WHERE user_id = _uid
        AND document_type = 'terms_of_service'
        AND document_version = p_tos_version
        AND accepted = true
    ) AS has_tos,
    EXISTS (
      SELECT 1 FROM user_consents
      WHERE user_id = _uid
        AND document_type = 'privacy_policy'
        AND document_version = p_privacy_version
        AND accepted = true
    ) AS has_privacy;
END;
$$;

GRANT EXECUTE ON FUNCTION check_consent_status(TEXT, TEXT) TO authenticated;
```

#### `get_admin_dashboard_kpis` — admin dashboard KPI summary

Returns all admin dashboard KPI values in a single JSON response. Used by the admin dashboard to display top-level metrics without multiple round trips. Mastery KPIs read `counted_student_responses` — voided sessions excluded (mig `20261130000860`). `sessionsThisPeriod` excludes voided sessions, mig `20261130000880`.

**Security:**
- `SECURITY DEFINER` with `SET search_path = public, pg_temp` and manual `auth.uid()` check.
- Calls `is_admin()` to verify caller is an admin; raises exception if not.
- Organisation is derived from the caller's `users` row — never passed as a parameter.

**Parameters:** `p_range_days INT DEFAULT 30`

**Returns:** `JSON` with keys:
- `activeStudents` — students whose `last_active_at` falls within the range window
- `totalStudents` — all non-deleted students in the org
- `avgMastery` — average mastery percentage across all students (all-time)
- `sessionsThisPeriod` — completed sessions within the range window (voided sessions excluded: `voided_at IS NULL`, mig `20261130000880`)
- `weakestSubject` — `{ name, short, avgMastery }` for the subject with the lowest average mastery
- `examReadyStudents` — count of students with mastery ≥ 90% across all subjects (all-time)

**Clamping:** `p_range_days = 0` means all-time; values < 0 or NULL default to 30; values > 1095 are clamped to 1095. Range applies only to `activeStudents` and `sessionsThisPeriod` — mastery KPIs are always all-time.

**Filters:** `deleted_at IS NULL` on `users` and `quiz_sessions`; `voided_at IS NULL` on the `sessionsThisPeriod` count (mig `20261130000880`); `status = 'active'` on `questions`.

---

#### `get_admin_weak_topics` — weakest topics by correct rate

Returns the N weakest topics by average correct rate across all students in the admin's organisation. Used by the admin dashboard weak-topics table. Reads `counted_student_responses` — voided sessions excluded, mig `20261130000870`.

**Security:** Same as `get_admin_dashboard_kpis` (`SECURITY DEFINER`, `auth.uid()` check, `is_admin()` check, org-scoped).

**Parameters:** `p_limit INT DEFAULT 10`

**Returns:** `TABLE(topic_id UUID, topic_name TEXT, subject_name TEXT, subject_short TEXT, avg_score NUMERIC, student_count BIGINT)`

**Formula:** `avg_score = ROUND(AVG(is_correct::int) * 100)` over `counted_student_responses` rows for the topic (voided sessions excluded), restricted to the caller org's active, non-deleted questions; per-response accuracy, not mastery. `student_count = COUNT(DISTINCT student_id)`. Ordered by `avg_score ASC`.

**Clamping:** `p_limit` clamped to 1–100; default 10.

---

#### `get_admin_dashboard_students` — paginated, sorted student roster

Returns one page of the admin's student roster joined with each student's session count, average score, and mastery percentage — sorted and paginated entirely in Postgres. Used by the admin dashboard student table. Replaces the former `get_admin_student_stats` + client-side merge/sort/slice, which truncated at PostgREST `max_rows = 1000` (#682 / #668). Reads `counted_student_responses` — voided sessions excluded, mig `20261130000870`; `session_count` excludes voided sessions.

**Security:** Same as `get_admin_dashboard_kpis` (`SECURITY DEFINER`, `SET search_path = public, pg_temp`, `auth.uid()` check, `is_admin()` check, org derived from `auth.uid()`).

**Parameters:** `p_status TEXT DEFAULT NULL`, `p_sort TEXT DEFAULT 'name'`, `p_dir TEXT DEFAULT 'asc'`, `p_limit INT DEFAULT 10`, `p_offset INT DEFAULT 0`.

**Sort keys:** `name`, `lastActive`, `sessions`, `avgScore`, `mastery` (whitelisted via `CASE`; unknown keys fall back to a stable `id` sort). `p_dir` is normalised to `ASC`/`DESC` — no caller string reaches the dynamic `ORDER BY`. Sort parity with the prior TS code: `name` treats NULL as `''`, `avgScore` treats NULL as `-1`, `lastActive` is `NULLS LAST` in both directions, with `id` as the final tiebreak.

**Status filter:** `NULL` shows all students (active + soft-deleted); `'active'` → `deleted_at IS NULL`; `'inactive'` → `deleted_at IS NOT NULL`.

**Returns:** `TABLE(id UUID, full_name TEXT, email TEXT, last_active_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ, session_count BIGINT, avg_score NUMERIC, mastery NUMERIC, total_count BIGINT)`. `total_count` is `count(*) OVER()` — the full filtered roster size, identical on every row, and absent (caller reads 0) on an out-of-range page. **Always non-null:** `id`, `email`, `session_count` (COALESCE 0), `mastery` (CASE ELSE 0), `total_count`. **Nullable:** `full_name`, `last_active_at`, `deleted_at`, and `avg_score` (NULL for students with no completed, non-voided sessions).

**Mastery formula:** Org-wide — `ROUND(COUNT(DISTINCT correct active questions) / COUNT(DISTINCT active questions) * 100)`, where "active" means `status = 'active' AND deleted_at IS NULL`. Correct answers come from `counted_student_responses` (voided-session answers excluded, mig `20261130000870`). The roster includes both active and soft-deleted students (per #487) so the admin can view historical stats for inactive users — an intentional exception to the Soft-delete in RPCs rule (admin-only, org-scoped, visibility controlled by `p_status`).

**avg_score:** `NULL` for students with no completed, non-voided sessions (not 0).

**Paging:** `p_limit` NULL or < 1 → 10, > 1000 → 1000; `p_offset` NULL or < 0 → 0.

**Migration:** `20260527000001_get_admin_dashboard_students_rpc.sql`; `20261130000870_counted_responses_admin_students.sql`; `20261207000100_admin_students_clamp_paging.sql`

---

#### `get_session_reports` — paginated, sorted session reports

Returns paginated session reports for the authenticated student with subject name and code join. Used by the progress/session history page.

**Security:** `SECURITY DEFINER` + `auth.uid()` check + active-user gate (a soft-deleted caller with a live JWT is rejected — `PERFORM 1 FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL`, mig 122, #883) + `SET search_path = public, pg_temp`.

**Parameters:** `p_sort TEXT DEFAULT 'started_at'`, `p_dir TEXT DEFAULT 'desc'`, `p_limit INT DEFAULT 10`, `p_offset INT DEFAULT 0`

**Sort keys:** `started_at`, `score_percentage`, `subject_name` (whitelisted — invalid keys fall back to `started_at`).

**Filters:** `ended_at IS NOT NULL`, `deleted_at IS NULL`, `student_id = auth.uid()`.

**Paging:** `p_limit` NULL or < 1 → 10, > 1000 → 1000; `p_offset` NULL or < 0 → 0.

**Returns:** `TABLE(id UUID, mode TEXT, total_questions INT, correct_count INT, score_percentage NUMERIC NULL, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, subject_id UUID, subject_name TEXT, subject_code TEXT, total_count BIGINT)` — `score_percentage` is nullable (NULL for sessions with no scored result); consumers must handle null (`RpcRow` types it `number | string | null` and coerces with `Number()`; `SessionReport` types it `number | null`). `subject_name` and `subject_code` are NULL for a session with no subject (LEFT JOIN). The generated `types.ts` marks both non-null.

**Migration:** `20260410000010_get_session_reports_rpc.sql` (created); `20260606000007_get_session_reports_drop_unused_answered_count.sql` (migration 091 — removed unused `answered_count` correlated subquery, #471); `20260623000100_get_session_reports_active_user_gate.sql` (migration 122 — added active-user gate, `u.id`-aliased to avoid 42702 vs the `id` OUT param, #883); `20261017000500_get_session_reports_subject_code.sql` (DROP + CREATE — added `subject_code` = `easa_subjects.code`, #1414); `20261209000100_get_session_reports_clamp_paging.sql` (paging clamp, #1974)

---

#### `get_question_counts` — per-(subject, topic, subtopic) question counts

Returns aggregated question counts grouped by `(subject_id, topic_id, subtopic_id)`. Used by the admin exam-config and syllabus pages, and by the student quiz builder (`lib/queries/quiz-subject-queries.ts` — the subject/topic/subtopic count functions), to show available-question totals per node without paging through the full question bank.

**Security:** `SECURITY INVOKER` (caller-context). RLS scopes the result to the caller's organization via the existing `tenant_isolation` policy on `questions` — no manual `auth.uid()` check needed.

**Parameters:** `p_status TEXT DEFAULT NULL`
- `NULL` — count all non-deleted questions (active + draft); used by `admin/syllabus/queries.ts`.
- `'active'` — count only active questions; used by `admin/exam-config/queries.ts` (drafts are not eligible for exams) and by the student quiz builder (`lib/queries/quiz-subject-queries.ts`).

**Returns:** `TABLE(subject_id UUID, topic_id UUID, subtopic_id UUID, n BIGINT)`

**Filters:** `deleted_at IS NULL` always; `status = p_status` when `p_status` is non-NULL.

**Migration:** `20260520000001_get_question_counts_rpc.sql`

**Rationale:** Replaces client-side counting that silently truncated at the PostgREST 1000-row cap once the question bank crossed 1000 rows (#614).

---

#### `get_random_question_ids` — random sample from the filtered question pool

Returns up to `p_count` random question IDs from the active, org-scoped, subject/topic/subtopic + per-user-filter (UNION) pool. Called by `start_practice_quiz` (the student quiz builder's `startQuizSession` Server Action, `apps/web/app/app/quiz/actions/start.ts`) to seed `start_quiz_session` with a uniformly sampled question set, regardless of pool size.

**Security:** `SECURITY INVOKER`. The underlying `questions` table has a single permissive SELECT policy (`tenant_isolation`), so RLS alone gives correct org + `deleted_at IS NULL` scoping. The shared internal helper `_filtered_question_pool` additionally self-scopes the per-user filter subqueries with `sr.student_id = (select auth.uid())` on `counted_student_responses` (LOAD-BEARING per security.md §3 (Multiple Permissive SELECT Policies) — the underlying `student_responses` has TWO permissive SELECT policies, `students_read_responses` + `instructors_read_students`, so RLS alone would over-scope to the admin policy). The `fsrs_cards` and `active_flagged_questions` student_id filters are defense-in-depth (single policy each). No correct-answer columns are exposed — the RPC returns only `id`.

**Parameters:**
- `p_subject_id UUID` — required.
- `p_topic_ids UUID[]` — `NULL` = unconstrained on topic dimension; `'{}'` (empty array) = matches nothing on topic dimension; non-empty array = `q.topic_id = ANY (p_topic_ids)`.
- `p_subtopic_ids UUID[]` — same semantics as `p_topic_ids`. The two dimensions are combined with `OR`, so a question matching either is in the pool (this preserves leaf-topic questions whose `subtopic_id` is `NULL`).
- `p_count INT` — maximum number of IDs to return. `LIMIT LEAST(GREATEST(COALESCE(p_count, 0), 0), 500)` clamps NULL to zero first, then negatives to zero, AND caps at 500 (defense in depth — mirrors the Zod schema in `apps/web/app/app/quiz/actions/start.ts`; prevents a direct RPC caller from bypassing the Server Action with a NULL value — which would make `LIMIT NULL` uncapped — or an arbitrarily large value).
- `p_filters TEXT[]` — `NULL` or `'{}'` = no per-user filter; non-empty subset of `{'unseen', 'incorrect', 'flagged'}` = union of matches (a question passes if it matches ANY active filter).
- `p_calc_mode TEXT DEFAULT 'all'` — calculation filter on `has_calculations`. `'only'` = only calc questions; `'exclude'` = only non-calc questions; `'all'` / `NULL` / any unknown value = unrestricted (fail-open). Unlike `p_filters` (UNION), calc-mode **AND-restricts** the pool — it composes on top of the per-user filters (#837).
- `p_has_image TEXT DEFAULT 'all'` — image filter on `question_image_url` presence. `'only'` = only questions with images (`question_image_url IS NOT NULL`); `'exclude'` = only questions without images (`question_image_url IS NULL`); `'all'` / `NULL` / any unknown value = unrestricted (fail-open). Like calc-mode, has-image **AND-restricts** the pool independently of `p_filters` (#864).
- `p_question_type TEXT DEFAULT NULL` — question-type filter. `NULL` (default) = unrestricted (all types); a specific value (e.g. `'multiple_choice'`) = only that `question_type`. Like calc-mode/has-image, it **AND-restricts** the pool. Added for Study Mode so the random-ID **fetch** is MC-only on mixed-type subjects; the pre-start **count badge** passes the same `p_question_type` to `get_filtered_question_counts` (mig 157 / `20260629000800`). This resolved #1003. Study/Discovery supplies `'multiple_choice'` via `getFilteredCount` (`apps/web/app/app/quiz/actions/lookup.ts`) for the count; the Discovery draw does not call this RPC — `start_discovery` (mig `20261020000100`) passes `'multiple_choice'` to `_filtered_question_pool` directly. Existing quiz/exam callers omit it (DEFAULT NULL) and are unaffected (mig 134).

**Returns:** `TABLE(id UUID)` — up to `LEAST(GREATEST(COALESCE(p_count, 0), 0), 500)` rows (NULL or negative `p_count` yields 0 rows), sampled via `ORDER BY random() LIMIT LEAST(GREATEST(COALESCE(p_count, 0), 0), 500)` over the helper's pool.

**Volatility:** `VOLATILE` (because `random()` is volatile).

**Migration:** `20260528000001_filtered_question_pool_rpcs.sql`; `p_calc_mode` added in `20260611000400_calc_mode_filtered_question_pool.sql`, which DROPs + recreates the three functions (signature change) (#837); `p_question_type` added in `20260626000100_get_random_question_ids_question_type.sql`, which DROPs + recreates `get_random_question_ids` + `_filtered_question_pool` with the trailing optional param (Study Mode); the same `p_question_type` was then added to `get_filtered_question_counts` in `20260629000800_get_filtered_question_counts_question_type.sql` so the count badge is MC-aware too (#1003 / #1008).

**Rationale:** Replaces a client-side fetch-then-shuffle that hit the PostgREST 1000-row cap once the active pool crossed 1000 rows — questions past row 1000 were never sampled, biasing the quiz toward the first 1000 by insertion order (#679, instance of umbrella #668). Sampling now happens server-side so every active, in-scope question has equal probability.

**Internal helper:** `_filtered_question_pool(p_subject_id, p_topic_ids, p_subtopic_ids, p_filters, p_calc_mode, p_has_image, p_question_type)` — shared `STABLE SECURITY INVOKER` SQL function. Defines the filtered pool exactly once so `get_random_question_ids` and `get_filtered_question_counts` share one filter definition. Callers must pass the SAME pool arguments — in particular the same `p_question_type` (DEFAULT NULL = unrestricted for quiz/exam callers). Discovery passes `p_question_type='multiple_choice'` to `get_filtered_question_counts` (mig 157, count) and `start_discovery` passes it to `_filtered_question_pool` (mig `20261020000100`, draw), so the count badge and the MC-only fetch use the same question-type filter on mixed-type subjects (#1003 resolved). Both the calc-mode AND-clause (#837) and the has-image AND-clause (#864) live here (one place each), so both wrappers inherit them. Requires `GRANT SELECT (has_calculations)` to `authenticated` (mig 107) since it reads the column as the SECURITY INVOKER student. Prefer the wrapper RPCs over calling the helper directly: a direct call returns one row per pool member and can hit the 1000-row cap. Its filters call `(select auth.uid())` since `20261017000400_filtered_question_pool_select_auth_uid.sql` (#1414).

---

#### `get_discovery_counts` — every subject × Discovery filter-set count in one read

No parameters. Returns `TABLE(subject_id UUID, topic_id UUID, subtopic_id UUID, n_all BIGINT, n_unseen BIGINT, n_incorrect BIGINT, n_flagged BIGINT, n_incorrect_or_flagged BIGINT)` — one row per `(subject, topic, subtopic)` group of active, non-deleted `multiple_choice` questions. Each `n_*` equals the `n` that `get_filtered_question_counts` returns for that group, or `0` when it returns no row for it, with `p_question_type = 'multiple_choice'`, calc/image `'all'` and `p_filters` `[]` / `['unseen']` / `['incorrect']` / `['flagged']` / `['incorrect','flagged']`. Read by `getDiscoveryCounts` (`apps/web/lib/queries/discovery-counts.ts`), which keeps only rows in each picker subject's topic tree and pages past the 1000-row cap (`fetchAllRpcRows`) and reports a failed `get_discovery_counts` read or a malformed row to Sentry and returns `{}`, so the client uses `getFilteredCount`; a failed subject or topic-tree read, or a Next control-flow error, rejects.

**Security:** `SECURITY INVOKER`, `STABLE`, `SET search_path = public`; EXECUTE TO `authenticated` (REVOKE FROM PUBLIC, anon). Org scope from `tenant_isolation` on `questions`; per-student predicates copied from `_filtered_question_pool`, each scoped `student_id = (select auth.uid())` (load-bearing on `counted_student_responses`, security.md §3). No correct-answer columns.

**Migration:** `20261023000100_get_discovery_counts.sql` (#1602).

---

#### `get_filtered_question_counts` — per-(topic, subtopic) counts over the filtered question pool

Returns one row per distinct `(topic_id, subtopic_id)` in the same filtered pool as `get_random_question_ids`. Used by the student quiz builder (`apps/web/app/app/quiz/actions/lookup.ts:getFilteredCount`) to populate the count badge and per-topic/subtopic breakdowns alongside the subject filter UI.

**Security:** `SECURITY INVOKER`. Same scoping model as `get_random_question_ids` (shared `_filtered_question_pool` helper): `tenant_isolation` on `questions` + load-bearing `sr.student_id = (select auth.uid())` on `counted_student_responses` per security.md §3 (Multiple Permissive SELECT Policies). No correct-answer columns selected.

**Parameters:** identical to `get_random_question_ids` except for the omitted `p_count`. Same NULL-vs-empty-array semantics on `p_topic_ids` / `p_subtopic_ids` / `p_filters`, and the same `p_calc_mode` and `p_has_image` AND-restrictions so the badge count reflects both filters.

**Returns:** `TABLE(topic_id UUID, subtopic_id UUID, n BIGINT)` — one row per `(topic_id, subtopic_id)` group present in the pool. Total count is `sum(n)`. Per-subtopic counts ignore rows where `subtopic_id IS NULL` at the TypeScript aggregation site.

**Volatility:** `STABLE`.

**Result-set size:** bounded by syllabus shape (one row per `(topic, subtopic)` present in the pool — low hundreds in production), so the result itself cannot hit the 1000-row cap that the legacy client-side counting was vulnerable to.

**Migration:** `20260528000001_filtered_question_pool_rpcs.sql`; `p_calc_mode` added in `20260611000400_calc_mode_filtered_question_pool.sql` (#837); `p_question_type` added in `20260629000800_get_filtered_question_counts_question_type.sql` so the count badge is MC-aware for Study Mode (#1003 / #1008).

**Rationale:** Replaces a client-side `SELECT id, topic_id, subtopic_id FROM questions WHERE …` read whose total truncated at the PostgREST 1000-row cap for any pool larger than 1000 rows, causing the badge count and per-(topic, subtopic) breakdown to under-report. The new RPC computes counts in SQL and reuses the same `_filtered_question_pool` definition as `get_random_question_ids`, so both use one pool definition. Also fixes the prior AND-vs-OR mismatch between the badge and the quiz, and the `unseen + incorrect` mutex-then-AND-bug that produced a permanently-zero badge for any combination of those two filters (#678, instance of umbrella #668).

---

#### `get_student_mastery_stats` — per-subject & per-topic mastery counts for the calling student

Returns mastery counts at two granularities in one result set: a subject-level row (`topic_id IS NULL`) and topic-level rows (`topic_id NOT NULL`) per `(subject_id[, topic_id])`. Used by the student dashboard (`lib/queries/dashboard.ts`) and progress page (`lib/queries/progress.ts`) to compute per-subject/topic mastery without paging through the student's full response history.

**Security:** `SECURITY INVOKER` (caller-context). The denominator is org-scoped by `tenant_isolation` on `questions` (org + `deleted_at IS NULL`, any status). `student_responses` has TWO SELECT policies — `students_read_responses` (`student_id = (select auth.uid())`) and `instructors_read_students` (org + admin role) — so RLS alone would let an admin caller aggregate org-wide. The numerator therefore self-scopes with an explicit `sr.student_id = (select auth.uid())` in `correct_q` (load-bearing, not redundant — matches the legacy client read's `.eq('student_id', userId)`). No `SECURITY DEFINER` auth preamble is needed: an unauthenticated caller resolves `auth.uid()` to NULL and receives an empty set.

**Parameters:** none (caller is always self).

**Returns:** `TABLE(subject_id UUID, topic_id UUID, total BIGINT, correct BIGINT)`
- `total` — `COUNT(*)` of `status = 'active'` questions in the `active_q` CTE (denominator; rows are already unique by `questions.id` PK, so no `DISTINCT` keyword is needed).
- `correct` — count of **distinct** questions answered correctly, **any** status (numerator; the `correct_q` CTE dedups via `SELECT DISTINCT q.id`, then `COUNT(*)` over that set, so multiple correct attempts on one question count once); can exceed `total` when the student answered a now-draft question (orphan retention, #540/#664). The percentage clamp and the `total>0 OR correct>0` orphan-retention filter stay in TypeScript, which consumes the raw counts.
- `topic_id IS NULL` marks the subject-level aggregate row — a safe sentinel because `questions.topic_id` is `NOT NULL`.

**Deactivated caller:** returns no student-derived data (no `correct` counts): `student_responses` carries RESTRICTIVE `student_responses_select_active_caller` (#1607) and `questions` is hidden by `tenant_isolation`.

**Migration:** `20260521000005_student_mastery_stats_rpc.sql`; filters call `(select auth.uid())` since `20261017000300_invoker_rpcs_select_auth_uid.sql` (#1414)

**Rationale:** Replaces client-side numerator/denominator aggregation that silently truncated at the PostgREST 1000-row cap for students with >1000 responses or orgs with >1000 active questions (#540, instance #1 of umbrella #668).

---

#### `get_student_streak` — current + best daily-practice streak for the calling student

Returns one row with the caller's current and best (all-time) daily-practice streak in days, computed entirely in Postgres via a gaps-and-islands query over the DISTINCT UTC calendar dates on which the student answered any question. Used by the student dashboard (`lib/queries/dashboard.ts` → `getStreakData`).

**Security:** `SECURITY INVOKER`. `student_responses` has TWO permissive SELECT policies (`students_read_responses` = `student_id = (select auth.uid())`, and `instructors_read_students` = org + admin role), so RLS alone would let an admin caller streak over org-wide activity. The query self-scopes with an explicit `sr.student_id = (select auth.uid())` (load-bearing per security.md §3 (Multiple Permissive SELECT Policies)). Unauthenticated caller → `auth.uid()` NULL → zero dates → returns a single `{0, 0}` row.

**Parameters:** none (caller is always self).

**Returns:** `TABLE(current_streak INT, best_streak INT)` — exactly one row.
- `current_streak` — length (days) of the consecutive-day run ending today or yesterday (UTC), else `0` (mirrors the legacy `anchoredToNow` guard).
- `best_streak` — length (days) of the longest consecutive-day run, all-time.
- UTC date derivation (`created_at AT TIME ZONE 'UTC'`) matches the legacy TS `computeStreaks`, which used `created_at.toISOString().slice(0,10)`.

**Migration:** `20260521000006_dashboard_secondary_stats_rpcs.sql`; filters call `(select auth.uid())` since `20261017000300_invoker_rpcs_select_auth_uid.sql` (#1414)

**Rationale:** Replaces client-side `computeStreaks` over a `.limit(10000)` read (ignored above the PostgREST 1000-row cap) that undercounted streaks for students with >1000 responses (#668, instance #2 of the truncation class).

---

#### `get_student_last_practiced` — most recent response timestamp per subject for the calling student

Returns one row per subject the caller has answered, with the most recent response timestamp, over ALL responses (any correctness). Used by the student dashboard (`lib/queries/dashboard.ts` → `fetchLastPracticed` + `mergeLastPracticed`).

**Security:** `SECURITY INVOKER`. The `questions` JOIN is org-scoped + `deleted_at IS NULL` via the `tenant_isolation` policy (reproducing the legacy `questionSubjectMap`, which was built from non-deleted questions). `student_responses` self-scopes with an explicit `sr.student_id = (select auth.uid())` (load-bearing per security.md §3 (Multiple Permissive SELECT Policies), same two-policy reason as `get_student_streak`). Unauthenticated caller → empty set. No question text, options, or correct-answer data is selected — only `subject_id` and a timestamp.

**Deactivated caller:** returns nothing: `student_responses` carries RESTRICTIVE `student_responses_select_active_caller` (#1607) and `questions` is hidden by `tenant_isolation`.

**Parameters:** none (caller is always self).

**Returns:** `TABLE(subject_id UUID, last_practiced_at TIMESTAMPTZ)` — one row per practiced subject.
- `last_practiced_at` — `MAX(created_at)` over all the caller's responses to questions in that subject (correct or not), matching the legacy client-side merge it replaced (no `is_correct` filter).

**Migration:** `20260521000006_dashboard_secondary_stats_rpcs.sql`; filters call `(select auth.uid())` since `20261017000300_invoker_rpcs_select_auth_uid.sql` (#1414)

**Rationale:** Replaces client-side last-practiced attribution over a `.limit(5000)` read (ignored above the 1000-row cap) that falsely NULLed `lastPracticedAt` for subjects answered outside the most-recent ~1000 responses, and retires the coupled truncated `questions` read (the `questionSubjectMap`) deferred from PR #674 (#668).

---

#### `get_daily_subjects` — distinct (day, subject) pairs practised by the calling student

**Security:** `SECURITY INVOKER`. Explicit `sr.student_id = (select auth.uid())` (`docs/security.md` §3 Multiple Permissive SELECT Policies). Active-user gate present (`'user not found or inactive'`, `docs/security.md` §11c). `anon` has no EXECUTE (permission denied); `'not authenticated'` fires only for `authenticated` with a NULL `auth.uid()`. The `questions` JOIN is org + `deleted_at IS NULL` via RLS: a soft-deleted question drops out, so a day's subjects can be fewer than its answers.

**Parameters:** `p_days INT` — 1–365, else `'p_days must be between 1 and 365'`.

**Returns:** `TABLE(day DATE, subject_id UUID)` — `DISTINCT`, ordered by day then subject. Day bucketing is `created_at::date` over `CURRENT_DATE - (p_days - 1)` .. today, identical to `get_daily_activity`. Days with no answers produce no row.

**Migration:** `20261002000100_get_daily_subjects_rpc.sql`; filters call `(select auth.uid())` since `20261017000300_invoker_rpcs_select_auth_uid.sql` (#1414)

---

#### `start_vfr_rt_exam_session` — VFR RT mock exam start

Student-facing RPC (migration 099). Creates a timed (30-minute) `vfr_rt_exam` session with a frozen, per-question-type sampled question set: Part 1 (short_answer), Part 2 (dialog_fill), Part 3 (2 random active questions from EACH `easa_subtopics` row of the Part 3 topic, any of multiple_choice / ordering / diagram_label, grouped by subtopic `sort_order` — migration `20260929000200`). Soft-deleted topics and subtopics are skipped (mig `20261107000300`).

**Security:** `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Auth check (`auth.uid()` guard, user lookup with `deleted_at IS NULL`), org-scoped exam config read, soft-delete filters on all questions, soft-delete filter on old session (mig 102 auto-complete). Idempotent resume on in-flight non-overdue session (returns frozen config unchanged, no INSERT).

**Parameters:**
- `p_subject_id UUID` — the target subject (RT)

**Returns:** `jsonb` with keys:
- `session_id UUID` — the created/resumed session
- `question_ids UUID[]` — flat array in Part-1, Part-2, Part-3 order
- `time_limit_seconds INT` — always 1800 (30 minutes)
- `parts JSONB` — `{p1_end, p2_end, p3_end}` boundaries for slicing the question_ids array
- `started_at TIMESTAMPTZ` — session creation timestamp

**Exam config lookup:** Reads `exam_configs.parts_config` for Part 1/2 counts and all three topic codes (defaults 8/9 over P1_ACRONYMS/P2_DIALOG, Part 3 topic P3_MC). Part 3 size = 2 × subtopic count. Sampling is `ORDER BY random()` per pool; Part 3 is grouped by subtopic `sort_order`.

**Error codes:**
- `exam_config_required` — no enabled exam config for this org+subject
- `insufficient_questions_for_vfr_rt_exam` — shortfall on any part, a Part 3 subtopic with fewer than 2 questions, or a Part 3 topic with no subtopics; DETAIL returns `{p1_have, p2_have, p3_have, p3_subtopics, p3_short: [{subtopic, have, need}]}`

**Audit:** `vfr_rt_exam.started` event logged with subject_id, total_questions, and parts breakdown.

**Idempotency:** Resume guards against duplicate active sessions — if the student has an in-flight (not overdue) vfr_rt_exam session, it is returned as-is instead of creating a new one.

**Duplicate-active-session hardening (mig 096 + 099):** The idempotent-resume SELECT alone is racy on the first call — two concurrent callers can both observe no active session and both INSERT. `uq_vfr_rt_exam_session_active` (mig 096), a partial unique index on `quiz_sessions (student_id, organization_id, subject_id) WHERE mode = 'vfr_rt_exam' AND ended_at IS NULL AND deleted_at IS NULL`, closes the race at the schema level (sibling of `uq_active_exam_session` for mock_exam, mig 088, and `uq_internal_exam_session_active` for internal_exam). The mig 099 `EXCEPTION WHEN unique_violation` handler then re-reads and **returns the winner's session** instead of raising — unlike the sibling RPCs' raise-only handlers. This divergence is intentional: the RPC's contract is idempotent resume, so the racing loser receives the same payload a sequential second call would. The loser's path skips the audit INSERT (it created no session).

#### `get_vfr_rt_exam_questions` — type-aware, answer-key-stripped VFR RT question reads

Student-facing RPC (migration 099b, sibling of `get_quiz_questions`; redefined in migration `20260611000100` / mig 105, #833 + #840 — old `(p_question_ids uuid[])` signature dropped, replaced by `(p_session_id uuid)` with server-side ID derivation, explanation fields removed). Returns the mixed-type questions (multiple_choice, short_answer, dialog_fill, ordering, diagram_label — the last two added by migration `20260929000300`, DROP + CREATE) of a caller-owned `vfr_rt_exam` session with all grading keys stripped, in the session's frozen `config.question_ids` order.

**Security:** `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Auth check, active-user gate (single `deleted_at`-filtered `users` read that also resolves the caller's `organization_id`). The session fetch scopes `student_id = auth.uid() AND mode = 'vfr_rt_exam' AND deleted_at IS NULL` explicitly (multiple permissive SELECT policies on `quiz_sessions`, security.md §3) and deliberately has **no** `ended_at` condition — the RPC is callable both in-flight and post-exam (it is the display-field source for the Phase C review screen as well as the live exam). Question IDs are derived inside the function from the session's frozen `quiz_sessions.config.question_ids` — an immutable, write-once column (locked by `trg_quiz_sessions_immutable_columns`, mig 079) — so the security.md §15 carve-out now applies by construction (the 099b version took caller-supplied IDs, which misapplied the carve-out; closed by mig 105, #833). Soft-deleted questions are intentionally included (historical-record posture for in-flight exams). The questions read is additionally tenant-scoped to the caller's `organization_id`, retained as defense-in-depth (issue #831) — with session-derived IDs, foreign-org question IDs are already unreachable by construction. After the ownership check it raises `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'` (mig `20261219000300`).

**Parameters:**
- `p_session_id UUID` — the caller-owned `vfr_rt_exam` session whose frozen question set is returned

**Returns:** `TABLE` with columns (rows ordered by the session's `config.question_ids` order):
- `id UUID`, `question_type TEXT`, `question_text TEXT`, `question_image_url TEXT`
- `subject_code TEXT`, `topic_code TEXT`, `difficulty TEXT`, `question_number TEXT`
- `options JSONB` — multiple_choice only: `[{id, text}]`, shuffled; `NULL` for other types
- `dialog_template TEXT` — dialog_fill only: raw template with `{{n}}` markers (canonicals/synonyms stripped); `NULL` for other types
- `blanks_safe JSONB` — dialog_fill only: `[{index}]` (positions only, no canonicals/synonyms); `NULL` for other types
- `ordering_items_shuffled JSONB` — ordering only: `[{id, text}]`, `ORDER BY random()`; `NULL` for other types
- `diagram_config_public JSONB` — diagram_label only: `{image_ref, zones: [{id,x,y,w,h}] (stored order), labels: [{id,text}] (shuffled)}`, no `answer`; `NULL` for other types
- `subtopic_code TEXT` — the question's subtopic code, `NULL` when unset

`explanation_text` / `explanation_image_url` were removed from the output in mig 105 (#840) so explanations cannot leak mid-exam — they are revealed only via `get_vfr_rt_exam_results` (mig 106), behind its `ended_at IS NOT NULL` gate.

**Answer-key stripping guarantees (security.md rule 1):**
- Multiple_choice: `correct` flag removed from options, shuffled via `ORDER BY random()`
- Short_answer: canonical_answer and accepted_synonyms never selected
- Dialog_fill: dialog_template rewritten from `{{n|canonical; syn...}}` to `{{n}}`, blanks_safe drops canonicals/synonyms
- Ordering: `ordering_items_shuffled` carries `{id, text}` in random order; the stored order (the key) is never returned
- Diagram_label: `diagram_config_public` omits `answer`; labels shuffled

**Error codes:**
- `not_authenticated` — no `auth.uid()`
- `user_not_found_or_inactive` — caller is soft-deleted/inactive
- `Session not found or not owned` — session missing, not owned by the caller, wrong mode, or soft-deleted
- `live_exam_in_progress` — the caller has a running supervised exam
- `session_config_malformed` — session `config.question_ids` is null, missing, or not an array (family guard, migs 100/105)

#### `get_vfr_rt_exam_results` — gated results/review read path for VFR RT exams

Student-facing RPC (migration 103; redefined in migration `20260611000200` / mig 106, #840 — adds `explanation_text` / `explanation_image_url` to the per-question review payload; redefined in `20261110000200`, #1450 — `passed_overall` reads the stored `quiz_sessions.passed`, a not-counted part is null). Fetches the answer key + explanations + per-question grading breakdown. Requires session to be ended.

**Security:** `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Auth check, active-user gate (`users.deleted_at IS NULL`, #838 — family pattern of migs 099/099b/100), explicit `student_id = auth.uid() AND mode = 'vfr_rt_exam' AND ended_at IS NOT NULL` scope (multiple permissive policies on quiz_sessions, security.md §3). Then raises `live_exam_in_progress` while `private.live_exam_mode() = 'internal_exam'` (mig `20261215000400`, #1397).

**Parameters:**
- `p_session_id UUID` — the target session

**Returns:** `jsonb` with keys:
- `part1_pct NUMERIC`, `part2_pct NUMERIC`, `part3_pct NUMERIC` — per-part percentages frozen at grading time in the terminal `vfr_rt_exam.completed` / `vfr_rt_exam.expired` audit event metadata; nullable: JSON null = part not counted (#1450); no terminal event carrying all three keys falls back to `_vfr_rt_exam_part_scores` (migrations 20260929000500, 20261110000200)
- `passed_overall BOOLEAN` — the stored `quiz_sessions.passed` (`false` when NULL)
- `passed_per_part JSONB` — `{part1, part2, part3}`: boolean per part, `null` when the part is not counted
- `correct_count INT` — total correct answer rows (counted per-blank for `dialog_fill`, so it can exceed `total_questions`; informational only, not used for pass/fail)
- `total_questions INT` — session's total_questions
- `questions JSONB` — array of question review objects (one per session question, in config.question_ids order); each object has:
  - `question_id UUID`, `question_type TEXT`, `question_text TEXT`
  - `explanation_text TEXT`, `explanation_image_url TEXT` — added in mig 106 (#840); explanations are revealed only here among the VFR RT RPCs, behind the `ended_at IS NOT NULL` gate (stripped from the in-flight path, `get_vfr_rt_exam_questions`, by mig 105; `authenticated` has no SELECT on the columns, mig `20261219000300`)
  - `answers JSONB` — array of the student's answers `[{blank_index?, selected_option_id?, response_text?, is_correct}]`
  - `key JSONB` — the revealed answer key per type:
    - Multiple_choice: `{correct_option_id}`
    - Short_answer: `{canonical_answer, accepted_synonyms}`
    - Dialog_fill: `{blanks: [{index, canonical, synonyms}]}`
    - Ordering: `{correct_order, items}`
    - Diagram_label: `{answer, zones, labels}`

**Error codes:**
- `user_not_found_or_inactive` — caller is soft-deleted (active-user gate, #838)
- `Session not found, not owned, or not completed` — ownership/mode/ended check
- `session_config_malformed` — session `config.question_ids` is null, missing, or not an array (family guard, migs 100/106)

#### `get_question_authoring_fields` — gated answer-key column reads for admin authoring

Admin-only RPC (migration 094b; `correct_option_id` added mig 116, #823). Fetches the five answer-key columns (canonical_answer, accepted_synonyms, dialog_template, blanks_config, correct_option_id) that are REVOKED from authenticated at the privilege layer (mig 094 / mig 111). Allows admin authoring UI to load question details without requiring a service-role client.

**Security:** `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Auth check (`auth.uid()`), `is_admin()` gate.

**Parameters:**
- `p_question_id UUID` — the target question

**Returns:** `TABLE` with columns:
- `canonical_answer TEXT` — may be NULL for non-short_answer types
- `accepted_synonyms TEXT[]`
- `dialog_template TEXT` — may be NULL for non-dialog_fill types
- `blanks_config JSONB`
- `correct_option_id TEXT` — MC answer key ('a'/'b'/'c'/'d'); NULL for non-MC (added mig 116, #823)
- `explanation_text TEXT`, `explanation_image_url TEXT` — both explanation columns (mig `20261215000700`, #1397: DROP + CREATE; grants unchanged). Read by the edit dialog's open-time call; the admin list no longer selects them.

**Error code:**
- `question_not_found` — question doesn't exist

#### `normalize_answer` — IMMUTABLE SQL helper for answer grading

Helper RPC (migration 101). Normalizes free-text exam answers for grading comparison. Pure function (IMMUTABLE, PARALLEL SAFE).

**Logic (mirrors `apps/web/lib/grading/normalize-answer.ts`; six white-space characters differ, #2165):**
1. Trim leading/trailing whitespace
2. Lowercase (preserves diacritics under UTF-8 non-Turkish locales)
3. Collapse hyphen/underscore runs to single space
4. Strip punctuation `.`,`,`,`;`,`:`,`!`,`?`,`"`,`'`,`(`,`)`,`[`,`]`
5. Collapse whitespace runs to single space
6. Trim again (final trim, **mig 128 / #921**) — steps 4–5 can leave a stray edge space when punctuation was adjacent to a leading/trailing space (`". hello"` → `" hello"`); without this, grading penalizes a correct answer. (The comparison itself is no longer a bare `normalize_answer(response)` = `normalize_answer(canonical)` equality test — since mig 158 it goes through `answer_matches()`, which normalizes both sides and then allows a bounded spelling tolerance. The final trim still matters: `answer_matches` short-circuits on exact equality, and a stray edge space would defeat that.) Wraps the outermost `regexp_replace` in `trim()`; CREATE OR REPLACE, no signature change. The TS mirror gains the matching final `.trim()` in the same change.

**Deploy-time locale guard (mig 101):** The migration includes a DO-block that raises an exception if `lower('Č') <> 'č'` — catches misconfigured locales (e.g. tr_TR, C/POSIX) that fold Slovenian diacritics before the function is created, preventing silent answer miscount at runtime.

**Parameters:**
- `text` — the answer to normalize

**Returns:** `text` — the normalized answer (empty string if all punctuation)

---

#### `answer_matches` — IMMUTABLE typo-tolerant comparison helper

Helper (migration 158, 2026-08-15). Decides whether a student's answer matches a candidate
(canonical or synonym). Pure function (IMMUTABLE, PARALLEL SAFE). Grants do **not** mirror
`normalize_answer`: EXECUTE is REVOKEd from `PUBLIC`, `anon` and `authenticated`, so no client role
may call it. Production grading never needs that — every grader is SECURITY DEFINER and invokes it, directly
or through the SECURITY INVOKER `_answer_feedback` helper (migration 20261020000300), as the `postgres` owner, whose implicit EXECUTE survives the REVOKE. `service_role` is then
GRANTed EXECUTE **explicitly**, which is how the integration tests reach it. That GRANT is
load-bearing, not belt-and-braces: measured on a clean `supabase db reset`, a freshly created
function in this schema lands with `proacl = {postgres=X/postgres}` alone, so without it
`has_function_privilege('service_role', …)` is FALSE and the integration tests fail on a permission
error. Do not "simplify" it away on the assumption that platform default privileges cover
`service_role` — they did not here. Omitting a GRANT would not have closed the function either:
Postgres grants EXECUTE to `PUBLIC` by default, so only the REVOKE does.

**Signature:** `answer_matches(p_norm_response text, p_candidate text) → boolean`. **Both**
arguments are normalized inside the function, so either may be passed raw or already-normalized —
`normalize_answer` is idempotent, so re-normalizing the left argument costs nothing. The parameter
name `p_norm_response` records where callers happen to pass an already-normalized value; it is not
a precondition, and passing a raw string there is not a bug.

**Why it is not part of `normalize_answer`:** normalization produces a canonical form for ONE
string; "is this a typo of that" is a pairwise question and cannot be expressed as a canonical form.

**Logic:**
1. Exact match after normalization → true (unchanged pre-mig-158 behaviour).
2. Different word count → false. A different number of words is a different answer, never a typo.
3. Per word, in order: identical → next; **any token containing a digit must match EXACTLY**;
   otherwise allow a Levenshtein distance of **at most 1**, and only for words of **5 or more
   characters of the CANDIDATE** — the floor reads the candidate only, so a shorter student
   token can still match a 5+ candidate (`answer_matches('limb','climb')` is true). A single adjacent transposition
   counts as distance 1. A token longer than **255 characters** is never fuzzy-matched, because
   `levenshtein` raises above that length; it returns false rather than aborting the submission.
4. Total distance across the whole answer is capped at 2 — at most two single-edit words.

**The digit rule is the load-bearing one.** In this domain a one-character difference is a different
clearance, not a slip: `QNH 1014` vs `1015`, `runway 33` vs `32`, `squawk 6503` vs `6502`. Note
`normalize_answer` strips the separator, so `118.5` and `1185` are the same answer — the digits
themselves must differ for a frequency to be rejected.

**Thresholds were measured, not chosen:** `lift`/`left` and `base`/`case` are distance 1, which is
why a candidate under 5 characters is never fuzzy-matched; `sigth`/`sight` is distance 2 despite being a
single swap, which is why transposition is special-cased instead of raising the threshold (raising
it would also admit `depart`/`report`, distance 2 at length 6). There is deliberately **no wider
tier for long words**: prefix negation (`un-`/`in-`/`de-`/`dis-`) is exactly 2 edits at length ≥ 8,
so a 2-edit tier would accept `runway serviceable`/`runway unserviceable`, `northbound`/
`southbound` and `increase`/`decrease` — live ICAO phraseology, not typos. `airfiled`/`airfield`,
the eval case that prompted this feature, still matches: it is a single adjacent swap, carried by
the transposition rule rather than by any 2-edit tier.

**Callers (all text graders, changed together per `docs/security.md` sibling-parity):**
`_grade_record_short_answer`, `_grade_record_dialog_fill` (bodies from mig 120, repointed in mig
158), `check_non_mc_answer` (body from mig `20260702000400`, repointed in mig 159). If only some
tolerated typos, the same answer would score in practice and fail in the exam (R-ASSESS-13).

**Requires** the `fuzzystrmatch` extension (`extensions` schema; `levenshtein` is schema-qualified
at the call site so no `search_path` widening is needed). Mig 158 asserts resolvability with a
`to_regprocedure('extensions.levenshtein(text,text)')` DO-block immediately after `CREATE
EXTENSION`, because `WITH SCHEMA` is silently ignored when the extension already exists.

---

## 4b. Triggers & Defensive Constraints

### Column-level protection on `users`

RLS controls which **rows** can be updated, not which **columns**. A `BEFORE UPDATE` trigger on `users` prevents non-service-role connections from changing sensitive columns:

| Column | Why protected |
|--------|--------------|
| `role` | Prevents student → admin privilege escalation |
| `organization_id` | Prevents cross-tenant data access |
| `deleted_at` | Soft-delete must go through service role |

```sql
-- Trigger: trg_protect_users_sensitive_columns (20260316000041_protect_users_sensitive_columns.sql)
-- Only fires when role, organization_id, or deleted_at is in the UPDATE SET clause.
-- Service-role connections (current_role = 'service_role') bypass the check.
-- All other connections get EXCEPTION if they attempt to change these columns.
```

A wider profile edit: R-ACCESS-07, `.claude/skills/supabase-rls/access-rules.md`.

### Other triggers

| Trigger | Table | Purpose |
|---------|-------|---------|
| `check_draft_limit` | `quiz_drafts` | DB-enforced max drafts per student; fires only for service-role inserts since #1463 (migration 021; `SET search_path = public` added in `20260430000007` — closes #588; `20260430000011` adds `pg_advisory_xact_lock(hashtext(NEW.student_id::text))` to serialize the 20-draft cap check under concurrency — PR #599 CR root-cause fix) |
| `trg_protect_users_sensitive_columns` | `users` | Blocks role/org/deleted_at changes (20260316000041) |
| `trg_users_guard_identity`, `trg_users_confirm_date_of_birth`, `trg_users_record_identity_change` | `users` | Name and date of birth: refusal during an internal exam, confirmation, list of changes (20261223000100) |
| `trg_block_exam_config_reactivation` | `exam_configs` | Blocks `UPDATE SET deleted_at = NULL` (unconditional — no role exemption); enforces that reactivation goes through `upsert_exam_config`, whose UPDATE branch never writes `deleted_at` (mig 089, #755) |
| `trg_exam_config_sitting_block` | `exam_configs` | BEFORE UPDATE OF `enabled`, `deleted_at`, `subject_id`, `organization_id`: raises `exam_config_in_use` when disabling, soft-deleting or moving (subject or org) a config while a live entry for (org, subject) sits in a live scheduled or open sitting whose day has not ended. Re-enable and parameter edits are not blocked (`private.trg_exam_config_sitting_block`, mig `20261116002700`, #1777) |
| `exam_sitting_entries_subject_id_live_parent_ins` / `_upd` | `exam_sitting_entries` | AFTER INSERT / AFTER UPDATE OF `subject_id`, `deleted_at` (also re-checks on restore): `syllabus_live_parent('easa_subjects','subject_id')` rejects an entry pointing at a soft-deleted subject (mig `20261116002800` #1777) |
| `trg_sanitize_question_options` | `questions` | BEFORE INSERT OR UPDATE OF `options`: strips any `correct` key from the options JSONB, rebuilding the array as `{id,text}` only. Defense-in-depth: guarantees the MC answer key never re-enters the readable JSONB (it lives in `correct_option_id` column, mig 111, #823). Fires on every write, including raw PostgREST updates that bypass the app-layer Zod contract. |
| `trg_stamp_last_active_on_session_complete` | `quiz_sessions` | AFTER UPDATE OF `ended_at`: stamps `users.last_active_at = now()` on the NULL→NOT NULL transition, guarded to the student who owns the session (`auth.uid() = NEW.student_id`). Fires on every student-completion path that sets `ended_at` (`finish_quiz_session`, `complete_overdue_exam_session`), and is skipped on admin voids (`void_internal_exam_code` with `auth.uid() = admin`). Centralizes the stamp operation outside of RPC bodies, closing the bug where only the legacy `complete_quiz_session` path (dropped, mig `20261008000200`) updated activity (mig 092, #532). |

---

## 5. Indexes

```sql
-- Tenant scoping (on every org-scoped table)
CREATE INDEX idx_questions_org       ON questions(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_quiz_sessions_org   ON quiz_sessions(organization_id);
CREATE INDEX idx_student_responses_org ON student_responses(organization_id);
CREATE INDEX idx_users_org           ON users(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_users_org_role      ON users(organization_id, role);  -- Non-partial: serves queries including soft-deleted users (20260410000008)
CREATE INDEX idx_course_enrolments_organization_id ON course_enrolments(organization_id);

-- Courses and enrolments (20261027000100)
CREATE INDEX idx_easa_subjects_course_id ON easa_subjects(course_id);
CREATE UNIQUE INDEX course_enrolments_active_uniq ON course_enrolments(user_id, course_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_course_enrolments_course_id ON course_enrolments(course_id);

-- Student groups (20261115000100)
CREATE UNIQUE INDEX student_groups_active_name_uniq ON student_groups(organization_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX idx_student_groups_organization_id ON student_groups(organization_id);
CREATE UNIQUE INDEX student_group_members_active_uniq ON student_group_members(group_id, user_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_student_group_members_group_id ON student_group_members(group_id);
CREATE INDEX idx_student_group_members_user_id ON student_group_members(user_id);
CREATE INDEX idx_student_group_members_organization_id ON student_group_members(organization_id);
CREATE INDEX idx_exam_sittings_org_scheduled ON exam_sittings(organization_id, scheduled_at DESC);
CREATE INDEX idx_exam_sittings_invigilator ON exam_sittings(invigilator_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX exam_sitting_candidates_live_uniq ON exam_sitting_candidates(sitting_id, user_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_candidates_user ON exam_sitting_candidates(user_id);
CREATE UNIQUE INDEX exam_sitting_entries_live_uniq ON exam_sitting_entries(sitting_id, user_id, subject_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_entries_sitting ON exam_sitting_entries(sitting_id);
CREATE INDEX idx_exam_sitting_entries_user ON exam_sitting_entries(user_id);
CREATE INDEX idx_exam_sitting_entries_org_subject ON exam_sitting_entries(organization_id, subject_id);
CREATE UNIQUE INDEX uq_internal_exam_codes_live_entry ON internal_exam_codes(sitting_entry_id) WHERE sitting_entry_id IS NOT NULL AND deleted_at IS NULL AND (voided_at IS NULL OR consumed_at IS NOT NULL);
CREATE INDEX idx_internal_exam_codes_sitting_entry ON internal_exam_codes(sitting_entry_id);
CREATE INDEX idx_internal_exam_codes_consumed_session ON internal_exam_codes(consumed_session_id) WHERE consumed_session_id IS NOT NULL;

-- fsrs_cards lookup (for filtering by last_was_correct)
CREATE INDEX idx_fsrs_cards_student  ON fsrs_cards(student_id, last_was_correct);

-- Student data queries
CREATE INDEX idx_student_responses_student ON student_responses(student_id, created_at DESC);
CREATE INDEX idx_quiz_sessions_voided ON quiz_sessions(id) WHERE voided_at IS NOT NULL;  -- mig 20261130000850
CREATE INDEX idx_quiz_sessions_student     ON quiz_sessions(student_id, created_at DESC);

-- Question bank browsing
CREATE INDEX idx_questions_subject   ON questions(subject_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_questions_topic     ON questions(topic_id)   WHERE deleted_at IS NULL;
CREATE INDEX idx_questions_subtopic  ON questions(subtopic_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_questions_bank      ON questions(bank_id)    WHERE deleted_at IS NULL;

-- Question dedup (unique question_number per bank)
CREATE UNIQUE INDEX idx_questions_bank_number ON questions(bank_id, question_number)
  WHERE deleted_at IS NULL AND question_number IS NOT NULL;

-- Quiz analytics queries
CREATE INDEX idx_quiz_sessions_subject ON quiz_sessions(subject_id) WHERE subject_id IS NOT NULL;

-- Audit log queries (compliance exports)
CREATE INDEX idx_audit_events_org    ON audit_events(organization_id, created_at DESC);
CREATE INDEX idx_audit_events_actor  ON audit_events(actor_id, created_at DESC);
-- Sitting pending-removal notices (mig 20261116003000 #1777)
CREATE INDEX idx_audit_events_sitting_notices ON audit_events(resource_id, event_type)
  WHERE event_type IN ('exam_sitting.entry_auto_removed', 'exam_sitting.notice_emailed');
-- Staff report time extensions (mig 20261205000100 #1951)
CREATE INDEX idx_audit_events_time_extended ON audit_events(resource_id)
  WHERE event_type = 'internal_exam.time_extended';
```

---

## 6. Migration Rules

Rules: R-MIG-01 to R-MIG-06, R-MODEL-01 to R-MODEL-03 and R-FN-01 to R-FN-10 in `.claude/skills/supabase-rls/SKILL.md`; R-ACCESS-01 to R-ACCESS-10 in `.claude/skills/supabase-rls/access-rules.md`. Lookup: `node .claude/hooks/catalogue.mjs q <category>`, for example `q R-MIG`.

**RLS of a new table:** R-ACCESS-01.

---

## 7. What the Security Auditor Checks (DB-specific)

The `security-auditor` agent flags:
- A breach of R-ACCESS-01, R-ACCESS-02, R-ACCESS-04 to R-ACCESS-10 (`.claude/skills/supabase-rls/access-rules.md`) or of R-ORG-01 to R-ORG-05 and R-ORG-07 (`.claude/skills/security/organisation-rules.md`): CRITICAL is blocking, HIGH is blocking unless explicitly justified. The conditions and exemptions are in the rule files
- A breach of R-ACCESS-03, R-ORG-06 or R-MODEL-01 to R-MODEL-03: a warning, not blocking
- A missing clause and the predicate of a reused `USING`: R-ACCESS-02. The clause facts are in `docs/security.md` §3
- A breach of R-REC-01 to R-REC-07 (`.claude/skills/supabase-rls/record-rules.md`) or R-PRIV-01 to R-PRIV-08 (`.claude/skills/security/privacy-rules.md`): blocking
- Any breach of R-FN-03 (`.claude/skills/supabase-rls/SKILL.md`)
- Any query that returns `options` JSONB directly from `questions` to a student endpoint
- A breach of R-ASSESS-01 to R-ASSESS-15 (`.claude/skills/security/exam-rules.md`): blocking

---

*Last updated: 2026-12-23 (§4: `get_sitting_birth_dates`, #2319) | 2026-12-23 (§1, §2, §3 and §4: date of birth, `user_identity_changes`, `set_user_identity`, `get_identity_step`, #2319) | 2026-12-23 (`complete_overdue_exam_session` gives no score and no pass result for a voided attempt, mig `20261219000600`) | 2026-12-23 (§2 `audit_events`: policy `audit_events_select_not_voided`, mig `20261219000500`) | 2026-12-23 (own answers of a voided attempt: policies `quiz_session_answers_select_not_voided` and `student_responses_select_not_voided`, `get_own_voided_answers()`, mig `20261219000400`) | 2026-12-23 (§2 `questions`: the explanation columns are closed to `authenticated`; `get_vfr_rt_exam_questions` and `get_quiz_questions` during a running supervised exam, mig `20261219000300`, #2301) | 2026-12-23 (exam entry codes come from `extensions.gen_random_bytes` through `private.draw_exam_code()`, mig `20261219000200`, #2302) | 2026-12-22 (a voided attempt gives no key rows: `finish_quiz_session`, `get_report_correct_options`, `get_report_answer_keys`, `get_report_explanations`, mig `20261219000100`, `20261219000150`, #1858, #1879) | 2026-12-23 (`private.live_exam_mode` drops the deadline for student internal exams only, staff keep it, mig `20261218000100`, #2207) | 2026-12-22 (§1 Durability row corrected; backups point to R-OPS-02, #2251) | 2026-12-22 (§1, §2, §3, §4 and §7 point to R-REC and R-PRIV; §1 and §3 name the tables without `deleted_at`; §3 `users`: no time limit for a reactivation, #2251) | 2026-12-22 (§2, §3, §4 and §7 point to R-ASSESS; §2 closed key columns completed, #2251) | 2026-12-22 (§1 and §2 point to R-MODEL-01 and R-MODEL-02; §4, §6 and §7 point to R-ACCESS, #2251) | 2026-12-22 (callers of `complete_overdue_exam_session` and the array cap of `start_quiz_session` corrected; pointers to R-AUTH-10, R-LOG-01, R-LOG-02, R-ENTRY-03 and R-INPUT-08, #2251) | 2026-12-22 (§2, §3, §4, §4b, §6 and §7 point to R-ACCESS, R-ORG and R-MODEL; §3 cross-row reads on `users` in a new file, #2251) | 2026-12-22 (§6 names the function rules R-FN-01..10; §1 points to R-FN-06 and R-FN-07; §4 points to R-FN-01, R-FN-03 and R-FN-06; §7 definer and DELETE lines follow the auditor; §3 names §15 (j), #2251) | 2026-12-20 (§6 migration rules moved to R-MIG-01..06, #2251) | 2026-12-17 (`save_quiz_answer` `p_seq`, `quiz_session_progress.answer_seq` / `answer_device_id`, mig `20261217000100`, #2210) | 2026-12-15 (`close_exam_sitting` raises `attempts_running` while `private.sitting_running_count` > 0, mig `20261215001200`, #1397) | 2026-12-15 (`list_invigilation_roster` code to the sitting's invigilator, mig `20261215001100`) | 2026-12-15 (live internal exam closes old answers, explanations and the `questions` table: `private.live_exam_mode`, `get_live_internal_exam`, `get_report_explanations`, `*_not_live_internal_exam` policies, mig `20261215000100`–`20261215001000`, #1397) | 2026-12-09 (`get_session_reports` clamps `p_limit`/`p_offset`, mig `20261209000100`, #1974) | 2026-12-07 (`get_admin_dashboard_students` clamps `p_limit`/`p_offset`, mig `20261207000100`, #1904) | 2026-12-05 (`list_invigilation_report_extensions`, mig `20261205000100`, #1951) | 2026-12-05 (`settle_overdue_internal_attempts`, `get_invigilation_sitting` / `get_exam_sitting_summary` settle, mig `20261204000200`, #1939) | 2026-12-04 (`list_exam_sitting_roster` `end_reason_text`, mig `20261204000100`, #1778) | 2026-12-03 (`extend_internal_attempt`, roster `extra_seconds`, mig `20261203000400`, #1778) | 2026-12-03 (`*_invigilation_report_*`, `private.invigilation_report_guard`, mig `20261203000300`, #1924) | 2026-12-03 (`list_invigilation_roster` `ended_at`, `email`, `code`, `code_expires_at`, `code_emailed_at`, mig `20261203000200`, #1916) | 2026-12-03 (`instructors_read_sessions`, `instructors_read_students` admin-only, mig `20261203000100`, #1925) | 2026-12-01 (`list_exam_sittings` `entries_ended`, `list_my_internal_exam_history` `attempt_number` (14 columns, `end_actor` kept), mig `20261130000910`, #1778) | 2026-12-01 (`list_my_internal_exam_history` `end_actor`, mig `20261130000893`, #1778) | 2026-12-01 (`quiz_sessions.end_actor`, reader redefinitions, migs `20261130000890`–`20261130000894`, #1778) | 2026-12-01 (`end_finished_attempt_misconduct`, mig `20261130000900`, #1778) | 2026-12-01 (`get_admin_dashboard_students`, `get_admin_weak_topics` read the view, `get_admin_dashboard_kpis` sessions count excludes voided, migs `20261130000870`, `20261130000880`, #1778) | 2026-12-01 (`list_exam_sitting_roster` `voided_attempt` and `end_reason`, `list_exam_sittings` `entries_finished`, mig `20261130000700`, #1778) | 2026-12-01 (`_filtered_question_pool`, `get_discovery_counts`, `get_admin_dashboard_kpis` read the view, mig `20261130000860`, #1778) | 2026-12-01 (`counted_student_responses` view, `idx_quiz_sessions_voided`, student progress readers read the view, mig `20261130000850`, #1778) | 2026-11-30 (`list_my_internal_exam_history` returns `end_reason`, mig `20261130000800`, #1778) | 2026-11-30 (`end_internal_attempt`, `quiz_sessions.end_reason`/`end_reason_text`, roster columns, mig `20261130000600`, #1778) | 2026-11-30 (reserved void reason `attempt_ended_technical`, mig `20261130000500`, #1778) | 2026-11-30 (notes + incidents readers, incident edit/delete, roster `note_count`, mig `20261130000400`, #1778) | 2026-11-30 (notes + incidents tables, add + note edit/delete writers, text and CHECKs trim space/tab/CR/LF/FF/VT only, mig `20261130000300`, #1778) | 2026-11-30 (`extra_seconds` deadline sites, mig `20261130000200`, #1778) | 2026-11-30 (`extra_seconds`, `private.session_deadline`, `finish_quiz_session`, migs `20261130000100`, `20261130000110`, #1778) | 2026-11-29 (sitting start requires the declaration, mig `20261129000420`, #1778) | 2026-11-29 (start admit gate, `quiz_sessions.declaration_*`, admit backfill, migs `20261129000400`–`20261129000415`, #1778) | 2026-11-29 (entry ID check + admit, mig `20261129000300`, #1778) | 2026-11-29 (start/close sitting staff-gated, mig `20261129000200`, #1778) | 2026-11-29 (staff guard and invigilation read RPCs, mig `20261129000100`, #1778) | 2026-11-28 (`quiz_sessions.voided_at`, void = no result, #1781) | 2026-11-19 (`issue_internal_exam_code` dropped, `void_internal_exam_code` sitting-code refusal, `private.pending_notice_rows`, notice cap by whole students, summary pending count, `update_exam_sitting` old values, `list_exam_sitting_removed_entries.no_notice`, migs `20261119000100`–`20261119000800`, #1777) | 2026-11-19 (`get_pending_removal_notices` and `record_exam_sitting_notice` callers, #1777) | 2026-11-18 (`void_sitting_code`, mig `20261118000300`, sitting People reads, #1777) | 2026-11-18 (`list_exam_sittings` scopes + day-ended effective status, migs `20261118000100`–`20261118000200`, #1777) | 2026-11-17 (`start_internal_exam_session` sitting gate, `private.sitting_redeem_gate`, `private.sitting_pass_gate`, migs `20261117001300`-`20261117001400`, #1777) | 2026-11-17 (migs `20261117000100`–`20261117001250`, provisional / #1777: `add_exam_sitting_entries`, `issue_sitting_exam_codes`, `get_exam_sitting_issue_preview`, `get_exam_sitting_subject_eligibility`, `list_exam_sitting_roster`, `list_exam_sitting_removed_entries`, `private.sitting_pair_state`, `private.insert_internal_exam_code`, `private.add_sitting_entries_core`; `get_pending_removal_notices` and `get_exam_sitting_summary` redefined; `list_my_active_internal_exam_codes` live-parent filter (`20261117001250`); `record_exam_sitting_notice` kind `sitting_cancelled`) | 2026-11-17 (migs `20261116000100`–`20261116003000`, provisional / #1777: `exam_sittings`, `exam_sitting_candidates`, `exam_sitting_entries`, `internal_exam_codes.sitting_entry_id`, the sitting RPCs, `list_my_active_internal_exam_codes` extended, `trg_exam_config_sitting_block`, §15 (f)) | 2026-11-15 (mig `20261115000500` / #1776: `get_student_groups_with_counts`, §15 (e)) | 2026-11-15 (mig `20261115000400` / #1776: `audit_read_instructors` dropped, `audit_read_admins` added — instructors read only their own events) | 2026-11-15 (migs `20261115000100`–`20261115000300` / #1776: `student_groups` + `student_group_members` tables, RLS, `create_student_group`, `update_student_group`, `delete_student_group`, `add_student_group_members`, `remove_student_group_members`) | 2026-11-13 (mig `20261113000100` / #1181: `questions_require_subtopic` BEFORE INSERT OR UPDATE trigger on `questions`) | 2026-11-10 (mig `20261110000400` / #1753: `finish_quiz_session` finishes an expired timed session from any device of its owner; the device check applies to a live session only) | 2026-11-09 (mig `20261109000200` / #1024: `start_internal_exam_session` reads the active-user gate before the code lookup) | 2026-11-07 (migs `20261110000100`-`20261110000300` / #1450: a VFR RT part with no countable question is NULL, not counted; replay reads keyed events only) | Earlier 2026-11-08 (mig `20261108000100` / #1494 #1663: dropped `submit_quiz_answer` and `get_student_profile_stats`) | Earlier 2026-11-07 (migs `20261107000100`–`20261107000300`: syllabus soft delete, `soft_delete_syllabus_item`, live-parent/deleted-row triggers; `issue_internal_exam_code` and `start_vfr_rt_exam_session` skip soft-deleted rows) | Earlier 2026-11-06 (mig `20261106000100` / #1215: `is_valid_diagram_config` requires derived label and zone ids) | Earlier 2026-11-05 (mig `20261105000100` / #1177: `flagged_questions` RESTRICTIVE INSERT/UPDATE policies require a visible question) | Earlier 2026-10-27 (mig `20261028001200` / #1639: seeds subject `100` KSA under ATPL_A, 4 topics, 18 sub-topics; no DDL) | Earlier 2026-10-27 (mig `20261028001100` / #1637: `start_quiz_session` enrolment pre-gate, hidden questions count as invalid) | Earlier 2026-10-27 (migs `20261028000700`–`20261028001000` / #1637: start RPCs raise `not_enrolled` before subject-scoped reads) | Earlier 2026-10-26 (mig `20261028000600` / #1637: `exam_configs_select_enrolled` RESTRICTIVE SELECT) | Earlier 2026-10-26 (mig `20261028000500` / #1637: `set_user_enrolments` sweeps a student's sessions outside the final set on every call, `NULL` keeps the set, audit `sessions_ended` / `saved_cleared`) | Earlier 2026-10-26 (migs `20261028000100`–`20261028000400` / #1637: `private.accessible_subject_ids()`, `question_comments` RESTRICTIVE SELECT/INSERT on question visibility, RESTRICTIVE `*_select_enrolled` SELECT policies on `easa_subjects`/`easa_topics`/`easa_subtopics`/`questions`, `trg_quiz_sessions_enforce_enrolment`, `get_quiz_questions` enrolment filter, `easa_subjects` column grants) | Earlier 2026-10-26 (mig `20261027000100` / #1635: `courses` + `course_enrolments` replace the dropped legacy `courses`/`lessons`; `easa_subjects.course_id`; `set_user_enrolments`) | Earlier 2026-10-26 (mig `20261026000100` / #1611: every public and private SECURITY DEFINER function sets `search_path = public, pg_temp`) | Earlier 2026-10-25 (mig `20261025000100` / #1607: `private` schema + `private.is_active_user()`, `<table>_select_active_caller` RESTRICTIVE SELECT policy on the nine student-owned tables) | Earlier 2026-10-23 (mig `20261023000100` / #1602: `get_discovery_counts` returns every subject × Discovery filter-set count in one read) | Earlier 2026-10-21 (mig `20261021000100` / #1558: `question_comments_select` requires the caller's `users` row live) | Earlier 2026-10-20 (migrations `20261020000300`–`20261020000600` / #1549: `_answer_feedback` helper; `check_quiz_answer` and `check_non_mc_answer` grade through it; `get_restored_feedback` added) | Earlier: 2026-10-20 (mig `20261020000200` / #1548 PR3: `start_discovery_session` and `get_study_questions` dropped; `start_discovery` is the only Study/Discovery start and answer-key path) | Earlier 2026-10-17 (migs `20261017000100`–`20261017000400` / #1414: RLS policies, storage policies and SECURITY INVOKER row filters call `(select auth.uid())` / `(select is_admin())`; `students_read_answers` / `students_read_responses` re-created FOR SELECT — prod carried 20260311000001's FOR ALL `students_own_answers` / `students_own_data`) | Earlier 2026-10-15 (mig `20261015000100` / #1412: student write policies on `flagged_questions`, `question_comments`, `quiz_drafts`, `quiz_sessions` require the caller's `users` row live; `fsrs_cards` `students_own_cards` replaced by SELECT-only `students_read_cards`, INSERT/UPDATE/DELETE revoked from `authenticated`) | Earlier 2026-10-08 (mig `20261008000200` / #1026 2e-b2b, #1485: `batch_submit_quiz`, `submit_vfr_rt_exam_answers`, `complete_empty_exam_session`, `complete_quiz_session` dropped; `finish_quiz_session` + `complete_overdue_exam_session` are the completion paths the app calls) | Earlier 2026-10-07 (mig `20261004000500` / #1463: `quiz_drafts_student_all` replaced by SELECT-own + DELETE-own policies; INSERT/UPDATE revoked from `authenticated`) | Earlier 2026-10-02 (cross-device resume #1026, migs 20261002000200–800: `quiz_session_progress` table; `quiz_sessions` gains `current_index`, `pinned_question_ids`, `active_device_id`; RPCs `save_quiz_answer`, `save_quiz_position`, `claim_quiz_session`, `get_quiz_progress` + internal helpers; `check_quiz_answer` / `check_non_mc_answer` gain trailing `p_device_id`, `p_time_spent_ms` and save progress) | Earlier 2026-08-20 (mig `20260820000100` / #1175: `tenant_isolation` narrowed to `FOR SELECT` on organizations, question_banks, courses and lessons — §3's soft-delete policy example re-emitted in the `FOR SELECT` shape and §7's auditor note generalised to flag an unqualified tenant policy on ANY table. The §3 exception paragraph no longer ENUMERATES the policies that omit the `deleted_at` conjunct: it carries the `pg_policies` query that derives them, because two successive attempts to list them were both incomplete — see the note there on why the parenthesised `(deleted_at IS NULL)` form is load-bearing, a bare-substring match having silently excluded `internal_exam_codes`.) | Earlier 2026-08-18 (mig 20260818000100 / VFR RT Part 3: seeds four `easa_subtopics` rows under topic `P3_MC` of subject `RT` — `P3_NUMBERS`, `P3_EMERGENCY`, `P3_POSREP`, `P3_PATTERN` — so the RT subject subdivides Part 3 the way the core ECQB subjects subdivide into areas and subareas. Syllabus rows only: idempotent via `ON CONFLICT (topic_id, code) DO NOTHING` — the UNIQUE is `(topic_id, code)`, not `(code)` alone (declared inline on the `easa_subtopics` CREATE TABLE in `20260311000001_initial_schema.sql`; it is an unnamed table constraint, so there is no constraint name to cite), so a bare `ON CONFLICT (code)` would raise 42P10 — scoped by a JOIN on subject `RT` + topic `P3_MC`, and touching no `questions` row; question→subtopic assignment is done by the content importer, keyed on these codes. Parts 1 and 2 stay flat by design.) | Earlier 2026-08-15 (migs 158–160 / D56: `answer_matches` typo-tolerant comparison helper — new §4b section, all four text grader descriptions repointed, and the 879-line source migration split three ways for the code-style.md §1 size cap) | Earlier 2026-07-03 (app-layer save/resume drafts fix, #1085: quiz_drafts clarified as practice-session-only + soft-delete relationship documented; session_config comment notes sessionId repointing on resume; Decision 49 amended with save-for-later implementation details) | Earlier 2026-07-02 (migs 150–156 / VFR RT Training Phase 6 #697: `diagram_label` question type end-to-end — `questions.diagram_config` JSONB `{image_ref, zones:[{id,x,y,w,h}], labels:[{id,text}], answer:[{zone_id,label_id}]}` + `is_valid_diagram_config()` CHECK enforcing distinct non-blank zone/label ids, coords in [0,1], and answer covering every zone exactly once + question_type widening [mig 150]; blank_index write-invariant trigger widened to also admit diagram_label [mig 151]; `get_quiz_questions` delivers `{image_ref,zones,labels(shuffled)}` with `answer` omitted, 17th RETURNS TABLE column `diagram_config_public` [mig 152]; `check_non_mc_answer` widened to a 6-arg signature +`p_mapping` diagram_label grader (SET comparison, revealed `correct_mapping`) [mig 153]; new REVOKE-gated `_grade_record_diagram_label` per-zone helper deriving the zone ordinal server-side as the single ordinal authority [mig 154]; `batch_submit_quiz` diagram_label dispatch + INVERTED self-defence (distinct zone_id/label_id is the integrity key — partial submission + unused distractor labels explicitly allowed, unlike ordering's forced complete permutation) + partial-credit rollup [mig 155]; `get_report_answer_keys` per-zone canonical reveal via a 2-hop resolve (zone→answer entry→label text) [mig 156]. Decision 52 documented (inline SVG registry keyed by `image_ref`, distractors allowed, 9-zone RWY 27/09 LH pattern seed, general schema). Fixed stale doc drift from Phase 5: the `blank_index` write-invariant trigger note (§2 `quiz_session_answers`) and the `docs/security.md` §15 companion carve-out list had never been updated for mig 144's `ordering` widening — both corrected in this pass alongside the diagram_label addition.) | Earlier 2026-06-30 (migs 143–149 / VFR RT Training Phase 5 #697: `ordering` question type end-to-end — `questions.ordering_items` JSONB + `is_valid_ordering_items()` CHECK + question_type widening [mig 143]; blank_index write-invariant trigger widened to admit ordering [mig 144]; `get_quiz_questions` delivers items SHUFFLED, key hidden [mig 145]; `check_non_mc_answer` +`p_order` ordering grader [mig 146]; `_grade_record_ordering` REVOKE-gated per-slot helper [mig 147]; `batch_submit_quiz` ordering dispatch + DISTINCT-question partial-credit rollup [mig 148]; `get_report_answer_keys` per-slot canonical reveal [mig 149]; per-slot rows clone dialog_fill — Decision 51) | Earlier 2026-06-26 (migs 134–135 / feat/study-mode-mc: `get_random_question_ids` + `_filtered_question_pool` gain an optional `p_question_type text DEFAULT NULL` parameter [mig 134, backward-compatible — NULL preserves existing all-types behavior]; new `get_study_questions(p_question_ids uuid[])` SECURITY DEFINER RPC returns MC questions WITH `correct_option_id` answer key + explanation for self-paced study mode [mig 135]; guard set mirrors `get_quiz_questions` + `get_report_answer_keys` per security.md rules 1/7/9/11/12; options returned in STORED order [no shuffle]; §15 frozen-config carve-out does NOT apply — reads arbitrary caller-supplied IDs so `deleted_at IS NULL` is required; **mid-exam answer-oracle guard** — raises `active_exam_session` when the caller has a live mock/internal/vfr_rt exam session, since exams grade from the same MC pool with client-visible question IDs [mirrors check_quiz_answer mig 117; red-team EO6]; Decision 48) | Earlier 2026-06-24 (mig 131 / #828: `enforce_answer_blank_index_shape()` BEFORE INSERT trigger on quiz_session_answers + student_responses enforces `question_type = 'dialog_fill' ⇔ blank_index IS NOT NULL` via a cross-table question_type read the single-row CHECK cannot do; SECURITY INVOKER (repo trigger convention), no deleted_at filter (§15 frozen-config carve-out); closes the gap where a future inserter/admin-form/import bug persists a malformed blank_index; integration suite 211 +9 trigger tests) | Earlier 2026-06-24 (migs 129–130 / #839: submit_vfr_rt_exam_answers + batch_submit_quiz idempotent-replay branch restores `expired:true` via append-only audit-event lookup; detects expiry via the append-only `<mode>.expired` audit event (`event_type LIKE '%.expired'`, migs 129/130), also catches `complete_overdue_/complete_empty_exam_session` expiry; integration suite 202 +2 replay tests) | Earlier 2026-06-23 (mig 128 / #921: normalize_answer final trim to close stray edge spaces in grading, TS/SQL parity + integration test parity) | Earlier 2026-06-21 (VFR RT Phase 2 — migs 118–121, #697: get_quiz_questions widened to 15 RETURNS TABLE columns + active-user gate (mig 118); check_non_mc_answer NEW SECURITY DEFINER RPC — short_answer + dialog_fill immediate-feedback grader, practice-mode only, §15 carve-out (mig 119); batch_submit_quiz redefined as per-type dispatcher with internal helpers _grade_record_mc/_short_answer/_dialog_fill REVOKE EXECUTE FROM PUBLIC, anon, authenticated + DISTINCT-question partial-credit scoring, Decision 47 (migs 120–121)) | Earlier 2026-06-19 (PR #856 / #823 MC answer-key relocation, renumbered onto master: get_report_correct_options active-user gate (mig 114); submit_quiz_answer idempotency-gate + re-read on dup-submit + intentional-divergence doc (mig 112); submit_vfr_rt blank_index dup-key canonicalization (mig 113); check_quiz_answer active-user gate + practice-mode guard + null-check (mig 117); batch_submit_quiz replay JOIN removed deleted_at filter (mig 112b); correct_option_id column relocation migs 111–117; integration tests +2) | Earlier 2026-06-18 (mig 110, internal-exam code email feature: `record_internal_exam_code_emailed(p_code_id)` SECURITY DEFINER RPC for audit-event writes; guard set mirrors issue_/void_internal_exam_code per security.md rule 11b; audit payload event_type=`internal_exam.code_emailed` / resource_type=`internal_exam_code`; invoked from Server Action sendInternalExamCodeEmail) | Earlier 2026-06-14 (mig 109, #864: `p_has_image` {all|only|exclude} AND-restriction added to `_filtered_question_pool` / `get_random_question_ids` / `get_filtered_question_counts` via DROP-then-recreate, mirrors p_calc_mode pattern #837; filters on question_image_url presence) | Earlier 2026-06-11 (migs 107–108, #837: `questions.has_calculations` BOOLEAN column + `GRANT SELECT (has_calculations)` to authenticated; `p_calc_mode` {all|only|exclude} AND-restriction added to `_filtered_question_pool` / `get_random_question_ids` / `get_filtered_question_counts` via DROP-then-recreate) | Earlier 2026-06-11 (migs 105–106, #833/#840: get_vfr_rt_exam_questions redefined session-derived — `(p_session_id uuid)` signature, IDs from frozen config.question_ids, explanation fields removed; get_vfr_rt_exam_results gains explanation_text/explanation_image_url behind the ended_at gate) | Previous: 2026-06-10 (Phase A migrations 094–104: VFR RT schema + 6 new RPCs + legacy-RPC mode whitelist (mig 104 complete_quiz_session redefinition, #838); questions type+answer-key columns + column-level REVOKE/GRANT; quiz_session_answers + student_responses per-blank support + UNIQUE NULLS NOT DISTINCT; quiz_sessions mode+config; exam_configs parts_config; start_vfr_rt_exam_session, get_vfr_rt_exam_questions, submit_vfr_rt_exam_answers, get_vfr_rt_exam_results, get_question_authoring_fields, normalize_answer RPCs) | Companion: docs/security.md*
