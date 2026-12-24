export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      audit_events: {
        Row: {
          actor_id: string
          actor_role: string
          created_at: string
          event_type: string
          id: string
          ip_address: unknown
          metadata: Json
          organization_id: string
          resource_id: string | null
          resource_type: string
        }
        Insert: {
          actor_id: string
          actor_role: string
          created_at?: string
          event_type: string
          id?: string
          ip_address?: unknown
          metadata?: Json
          organization_id: string
          resource_id?: string | null
          resource_type: string
        }
        Update: {
          actor_id?: string
          actor_role?: string
          created_at?: string
          event_type?: string
          id?: string
          ip_address?: unknown
          metadata?: Json
          organization_id?: string
          resource_id?: string | null
          resource_type?: string
        }
        Relationships: [
          {
            foreignKeyName: 'audit_events_actor_id_fkey'
            columns: ['actor_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'audit_events_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      course_enrolments: {
        Row: {
          course_id: string
          deleted_at: string | null
          deleted_by: string | null
          enrolled_at: string
          enrolled_by: string | null
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          course_id: string
          deleted_at?: string | null
          deleted_by?: string | null
          enrolled_at?: string
          enrolled_by?: string | null
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          course_id?: string
          deleted_at?: string | null
          deleted_by?: string | null
          enrolled_at?: string
          enrolled_by?: string | null
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'course_enrolments_course_id_fkey'
            columns: ['course_id']
            isOneToOne: false
            referencedRelation: 'courses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'course_enrolments_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'course_enrolments_enrolled_by_fkey'
            columns: ['enrolled_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'course_enrolments_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'course_enrolments_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      courses: {
        Row: {
          code: string
          created_at: string
          id: string
          name: string
          short: string
          sort_order: number
        }
        Insert: {
          code: string
          created_at?: string
          id?: string
          name: string
          short: string
          sort_order: number
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          name?: string
          short?: string
          sort_order?: number
        }
        Relationships: []
      }
      easa_subjects: {
        Row: {
          code: string
          course_id: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          name: string
          short: string
          sort_order: number
        }
        Insert: {
          code: string
          course_id?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name: string
          short: string
          sort_order: number
        }
        Update: {
          code?: string
          course_id?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name?: string
          short?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: 'easa_subjects_course_id_fkey'
            columns: ['course_id']
            isOneToOne: false
            referencedRelation: 'courses'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'easa_subjects_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      easa_subtopics: {
        Row: {
          code: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          name: string
          sort_order: number
          topic_id: string
        }
        Insert: {
          code: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name: string
          sort_order: number
          topic_id: string
        }
        Update: {
          code?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name?: string
          sort_order?: number
          topic_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'easa_subtopics_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'easa_subtopics_topic_id_fkey'
            columns: ['topic_id']
            isOneToOne: false
            referencedRelation: 'easa_topics'
            referencedColumns: ['id']
          },
        ]
      }
      easa_topics: {
        Row: {
          code: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          name: string
          sort_order: number
          subject_id: string
        }
        Insert: {
          code: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name: string
          sort_order: number
          subject_id: string
        }
        Update: {
          code?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name?: string
          sort_order?: number
          subject_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'easa_topics_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'easa_topics_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
        ]
      }
      exam_attempt_notes: {
        Row: {
          author_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          edited_at: string | null
          edited_by: string | null
          id: string
          note: string
          organization_id: string
          session_id: string
          student_id: string
        }
        Insert: {
          author_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          edited_by?: string | null
          id?: string
          note: string
          organization_id: string
          session_id: string
          student_id: string
        }
        Update: {
          author_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          edited_by?: string | null
          id?: string
          note?: string
          organization_id?: string
          session_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_attempt_notes_author_id_fkey'
            columns: ['author_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_attempt_notes_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_attempt_notes_edited_by_fkey'
            columns: ['edited_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_attempt_notes_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_attempt_notes_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_attempt_notes_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      exam_config_distributions: {
        Row: {
          exam_config_id: string
          id: string
          question_count: number
          subtopic_id: string | null
          topic_id: string
        }
        Insert: {
          exam_config_id: string
          id?: string
          question_count: number
          subtopic_id?: string | null
          topic_id: string
        }
        Update: {
          exam_config_id?: string
          id?: string
          question_count?: number
          subtopic_id?: string | null
          topic_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_config_distributions_exam_config_id_fkey'
            columns: ['exam_config_id']
            isOneToOne: false
            referencedRelation: 'exam_configs'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_config_distributions_subtopic_id_fkey'
            columns: ['subtopic_id']
            isOneToOne: false
            referencedRelation: 'easa_subtopics'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_config_distributions_topic_id_fkey'
            columns: ['topic_id']
            isOneToOne: false
            referencedRelation: 'easa_topics'
            referencedColumns: ['id']
          },
        ]
      }
      exam_configs: {
        Row: {
          created_at: string
          deleted_at: string | null
          enabled: boolean
          id: string
          organization_id: string
          parts_config: Json
          pass_mark: number
          subject_id: string
          time_limit_seconds: number
          total_questions: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          enabled?: boolean
          id?: string
          organization_id: string
          parts_config?: Json
          pass_mark: number
          subject_id: string
          time_limit_seconds: number
          total_questions: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          enabled?: boolean
          id?: string
          organization_id?: string
          parts_config?: Json
          pass_mark?: number
          subject_id?: string
          time_limit_seconds?: number
          total_questions?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_configs_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_configs_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
        ]
      }
      exam_sitting_candidates: {
        Row: {
          added_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          organization_id: string
          sitting_id: string
          user_id: string
        }
        Insert: {
          added_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          organization_id: string
          sitting_id: string
          user_id: string
        }
        Update: {
          added_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          organization_id?: string
          sitting_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_sitting_candidates_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_candidates_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_candidates_sitting_id_organization_id_fkey'
            columns: ['sitting_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'exam_sittings'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'exam_sitting_candidates_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      exam_sitting_entries: {
        Row: {
          added_at: string
          admitted_at: string | null
          admitted_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          id: string
          id_checked_at: string | null
          id_checked_by: string | null
          organization_id: string
          sitting_id: string
          subject_id: string
          user_id: string
        }
        Insert: {
          added_at?: string
          admitted_at?: string | null
          admitted_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          id_checked_at?: string | null
          id_checked_by?: string | null
          organization_id: string
          sitting_id: string
          subject_id: string
          user_id: string
        }
        Update: {
          added_at?: string
          admitted_at?: string | null
          admitted_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          id_checked_at?: string | null
          id_checked_by?: string | null
          organization_id?: string
          sitting_id?: string
          subject_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_sitting_entries_admitted_by_fkey'
            columns: ['admitted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_id_checked_by_fkey'
            columns: ['id_checked_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_sitting_id_organization_id_fkey'
            columns: ['sitting_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'exam_sittings'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_entries_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      exam_sitting_incidents: {
        Row: {
          author_id: string
          category: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          edited_at: string | null
          edited_by: string | null
          id: string
          incident_text: string
          organization_id: string
          sitting_id: string
        }
        Insert: {
          author_id: string
          category: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          edited_by?: string | null
          id?: string
          incident_text: string
          organization_id: string
          sitting_id: string
        }
        Update: {
          author_id?: string
          category?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          edited_at?: string | null
          edited_by?: string | null
          id?: string
          incident_text?: string
          organization_id?: string
          sitting_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_sitting_incidents_author_id_fkey'
            columns: ['author_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_incidents_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_incidents_edited_by_fkey'
            columns: ['edited_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_incidents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sitting_incidents_sitting_id_organization_id_fkey'
            columns: ['sitting_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'exam_sittings'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      exam_sittings: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          created_by: string
          deleted_at: string | null
          deleted_by: string | null
          ended_automatically: boolean
          id: string
          invigilator_id: string
          mode: string
          organization_id: string
          permitted_materials: string | null
          scheduled_at: string
          started_at: string | null
          started_by: string | null
          status: string | null
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by: string
          deleted_at?: string | null
          deleted_by?: string | null
          ended_automatically?: boolean
          id?: string
          invigilator_id: string
          mode: string
          organization_id: string
          permitted_materials?: string | null
          scheduled_at: string
          started_at?: string | null
          started_by?: string | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          deleted_by?: string | null
          ended_automatically?: boolean
          id?: string
          invigilator_id?: string
          mode?: string
          organization_id?: string
          permitted_materials?: string | null
          scheduled_at?: string
          started_at?: string | null
          started_by?: string | null
          status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'exam_sittings_closed_by_fkey'
            columns: ['closed_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sittings_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sittings_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sittings_invigilator_id_fkey'
            columns: ['invigilator_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sittings_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'exam_sittings_started_by_fkey'
            columns: ['started_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      flagged_questions: {
        Row: {
          deleted_at: string | null
          flagged_at: string
          question_id: string
          student_id: string
        }
        Insert: {
          deleted_at?: string | null
          flagged_at?: string
          question_id: string
          student_id: string
        }
        Update: {
          deleted_at?: string | null
          flagged_at?: string
          question_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'flagged_questions_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'flagged_questions_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      fsrs_cards: {
        Row: {
          consecutive_correct_count: number
          difficulty: number
          due: string
          elapsed_days: number
          id: string
          lapses: number
          last_review: string | null
          last_was_correct: boolean | null
          question_id: string
          reps: number
          scheduled_days: number
          stability: number
          state: string
          student_id: string
          updated_at: string
        }
        Insert: {
          consecutive_correct_count?: number
          difficulty?: number
          due?: string
          elapsed_days?: number
          id?: string
          lapses?: number
          last_review?: string | null
          last_was_correct?: boolean | null
          question_id: string
          reps?: number
          scheduled_days?: number
          stability?: number
          state?: string
          student_id: string
          updated_at?: string
        }
        Update: {
          consecutive_correct_count?: number
          difficulty?: number
          due?: string
          elapsed_days?: number
          id?: string
          lapses?: number
          last_review?: string | null
          last_was_correct?: boolean | null
          question_id?: string
          reps?: number
          scheduled_days?: number
          stability?: number
          state?: string
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fsrs_cards_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'fsrs_cards_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      internal_exam_codes: {
        Row: {
          code: string
          consumed_at: string | null
          consumed_session_id: string | null
          deleted_at: string | null
          emailed_at: string | null
          expires_at: string
          id: string
          issued_at: string
          issued_by: string
          organization_id: string
          sitting_entry_id: string | null
          student_id: string
          subject_id: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          code: string
          consumed_at?: string | null
          consumed_session_id?: string | null
          deleted_at?: string | null
          emailed_at?: string | null
          expires_at: string
          id?: string
          issued_at?: string
          issued_by: string
          organization_id: string
          sitting_entry_id?: string | null
          student_id: string
          subject_id: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          code?: string
          consumed_at?: string | null
          consumed_session_id?: string | null
          deleted_at?: string | null
          emailed_at?: string | null
          expires_at?: string
          id?: string
          issued_at?: string
          issued_by?: string
          organization_id?: string
          sitting_entry_id?: string | null
          student_id?: string
          subject_id?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'internal_exam_codes_consumed_session_id_fkey'
            columns: ['consumed_session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'internal_exam_codes_issued_by_fkey'
            columns: ['issued_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'internal_exam_codes_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'internal_exam_codes_sitting_entry_fkey'
            columns: ['sitting_entry_id', 'organization_id', 'subject_id', 'student_id']
            isOneToOne: false
            referencedRelation: 'exam_sitting_entries'
            referencedColumns: ['id', 'organization_id', 'subject_id', 'user_id']
          },
          {
            foreignKeyName: 'internal_exam_codes_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'internal_exam_codes_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'internal_exam_codes_voided_by_fkey'
            columns: ['voided_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          name: string
          settings: Json
          slug: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name: string
          settings?: Json
          slug: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          name?: string
          settings?: Json
          slug?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fk_organizations_deleted_by'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      question_banks: {
        Row: {
          created_at: string
          created_by: string
          deleted_at: string | null
          deleted_by: string | null
          description: string | null
          id: string
          name: string
          organization_id: string
        }
        Insert: {
          created_at?: string
          created_by: string
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'question_banks_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'question_banks_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'question_banks_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: true
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      question_comments: {
        Row: {
          body: string
          created_at: string
          deleted_at: string | null
          id: string
          question_id: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          question_id: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          deleted_at?: string | null
          id?: string
          question_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'question_comments_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'question_comments_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      questions: {
        Row: {
          accepted_synonyms: string[]
          bank_id: string
          blanks_config: Json
          canonical_answer: string | null
          correct_option_id: string | null
          created_at: string
          created_by: string
          deleted_at: string | null
          deleted_by: string | null
          diagram_config: Json | null
          dialog_template: string | null
          difficulty: string
          explanation_image_url: string | null
          explanation_text: string
          has_calculations: boolean
          id: string
          lo_reference: string | null
          options: Json
          ordering_items: Json
          organization_id: string
          question_image_url: string | null
          question_number: string | null
          question_text: string
          question_type: string
          status: string
          subject_id: string
          subtopic_id: string | null
          topic_id: string
          updated_at: string
          version: number
        }
        Insert: {
          accepted_synonyms?: string[]
          bank_id: string
          blanks_config?: Json
          canonical_answer?: string | null
          correct_option_id?: string | null
          created_at?: string
          created_by: string
          deleted_at?: string | null
          deleted_by?: string | null
          diagram_config?: Json | null
          dialog_template?: string | null
          difficulty: string
          explanation_image_url?: string | null
          explanation_text: string
          has_calculations?: boolean
          id?: string
          lo_reference?: string | null
          options?: Json
          ordering_items?: Json
          organization_id: string
          question_image_url?: string | null
          question_number?: string | null
          question_text: string
          question_type?: string
          status?: string
          subject_id: string
          subtopic_id?: string | null
          topic_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          accepted_synonyms?: string[]
          bank_id?: string
          blanks_config?: Json
          canonical_answer?: string | null
          correct_option_id?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          deleted_by?: string | null
          diagram_config?: Json | null
          dialog_template?: string | null
          difficulty?: string
          explanation_image_url?: string | null
          explanation_text?: string
          has_calculations?: boolean
          id?: string
          lo_reference?: string | null
          options?: Json
          ordering_items?: Json
          organization_id?: string
          question_image_url?: string | null
          question_number?: string | null
          question_text?: string
          question_type?: string
          status?: string
          subject_id?: string
          subtopic_id?: string | null
          topic_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: 'questions_bank_id_fkey'
            columns: ['bank_id']
            isOneToOne: false
            referencedRelation: 'question_banks'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_subtopic_id_fkey'
            columns: ['subtopic_id']
            isOneToOne: false
            referencedRelation: 'easa_subtopics'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'questions_topic_id_fkey'
            columns: ['topic_id']
            isOneToOne: false
            referencedRelation: 'easa_topics'
            referencedColumns: ['id']
          },
        ]
      }
      quiz_drafts: {
        Row: {
          answers: Json
          created_at: string
          current_index: number
          feedback: Json | null
          id: string
          organization_id: string
          question_ids: string[]
          session_config: Json
          student_id: string
          updated_at: string
        }
        Insert: {
          answers?: Json
          created_at?: string
          current_index?: number
          feedback?: Json | null
          id?: string
          organization_id: string
          question_ids?: string[]
          session_config?: Json
          student_id: string
          updated_at?: string
        }
        Update: {
          answers?: Json
          created_at?: string
          current_index?: number
          feedback?: Json | null
          id?: string
          organization_id?: string
          question_ids?: string[]
          session_config?: Json
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'quiz_drafts_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_drafts_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      quiz_session_answers: {
        Row: {
          answered_at: string
          blank_index: number | null
          id: string
          is_correct: boolean
          question_id: string
          response_text: string | null
          response_time_ms: number
          selected_option_id: string | null
          session_id: string
        }
        Insert: {
          answered_at?: string
          blank_index?: number | null
          id?: string
          is_correct: boolean
          question_id: string
          response_text?: string | null
          response_time_ms: number
          selected_option_id?: string | null
          session_id: string
        }
        Update: {
          answered_at?: string
          blank_index?: number | null
          id?: string
          is_correct?: boolean
          question_id?: string
          response_text?: string | null
          response_time_ms?: number
          selected_option_id?: string | null
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'quiz_session_answers_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_session_answers_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
        ]
      }
      quiz_session_progress: {
        Row: {
          answer: Json | null
          answer_device_id: string | null
          answer_seq: number | null
          answered_at: string | null
          question_id: string
          session_id: string
          student_id: string
          time_spent_ms: number
          updated_at: string
        }
        Insert: {
          answer?: Json | null
          answer_device_id?: string | null
          answer_seq?: number | null
          answered_at?: string | null
          question_id: string
          session_id: string
          student_id: string
          time_spent_ms?: number
          updated_at?: string
        }
        Update: {
          answer?: Json | null
          answer_device_id?: string | null
          answer_seq?: number | null
          answered_at?: string | null
          question_id?: string
          session_id?: string
          student_id?: string
          time_spent_ms?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'quiz_session_progress_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_session_progress_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_session_progress_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      quiz_sessions: {
        Row: {
          active_device_id: string | null
          config: Json
          correct_count: number
          created_at: string
          current_index: number
          declaration_accepted_at: string | null
          declaration_version: string | null
          deleted_at: string | null
          end_actor: string | null
          end_reason: string | null
          end_reason_text: string | null
          ended_at: string | null
          extra_seconds: number
          id: string
          mode: string
          organization_id: string
          passed: boolean | null
          pinned_question_ids: string[]
          saved_at: string | null
          score_percentage: number | null
          started_at: string
          student_id: string
          subject_id: string | null
          time_limit_seconds: number | null
          topic_id: string | null
          total_questions: number
          voided_at: string | null
        }
        Insert: {
          active_device_id?: string | null
          config?: Json
          correct_count?: number
          created_at?: string
          current_index?: number
          declaration_accepted_at?: string | null
          declaration_version?: string | null
          deleted_at?: string | null
          end_actor?: string | null
          end_reason?: string | null
          end_reason_text?: string | null
          ended_at?: string | null
          extra_seconds?: number
          id?: string
          mode: string
          organization_id: string
          passed?: boolean | null
          pinned_question_ids?: string[]
          saved_at?: string | null
          score_percentage?: number | null
          started_at?: string
          student_id: string
          subject_id?: string | null
          time_limit_seconds?: number | null
          topic_id?: string | null
          total_questions?: number
          voided_at?: string | null
        }
        Update: {
          active_device_id?: string | null
          config?: Json
          correct_count?: number
          created_at?: string
          current_index?: number
          declaration_accepted_at?: string | null
          declaration_version?: string | null
          deleted_at?: string | null
          end_actor?: string | null
          end_reason?: string | null
          end_reason_text?: string | null
          ended_at?: string | null
          extra_seconds?: number
          id?: string
          mode?: string
          organization_id?: string
          passed?: boolean | null
          pinned_question_ids?: string[]
          saved_at?: string | null
          score_percentage?: number | null
          started_at?: string
          student_id?: string
          subject_id?: string | null
          time_limit_seconds?: number | null
          topic_id?: string | null
          total_questions?: number
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'quiz_sessions_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_sessions_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_sessions_subject_id_fkey'
            columns: ['subject_id']
            isOneToOne: false
            referencedRelation: 'easa_subjects'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'quiz_sessions_topic_id_fkey'
            columns: ['topic_id']
            isOneToOne: false
            referencedRelation: 'easa_topics'
            referencedColumns: ['id']
          },
        ]
      }
      student_group_members: {
        Row: {
          added_at: string
          added_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          group_id: string
          id: string
          organization_id: string
          user_id: string
        }
        Insert: {
          added_at?: string
          added_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          group_id: string
          id?: string
          organization_id: string
          user_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          group_id?: string
          id?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'student_group_members_added_by_fkey'
            columns: ['added_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_group_members_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_group_members_group_id_organization_id_fkey'
            columns: ['group_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'student_groups'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'student_group_members_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_group_members_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      student_groups: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          description: string | null
          id: string
          name: string
          organization_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          id?: string
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          id?: string
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'student_groups_created_by_fkey'
            columns: ['created_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_groups_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_groups_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      student_responses: {
        Row: {
          blank_index: number | null
          created_at: string
          id: string
          is_correct: boolean
          organization_id: string
          question_id: string
          response_text: string | null
          response_time_ms: number
          selected_option_id: string | null
          session_id: string | null
          student_id: string
        }
        Insert: {
          blank_index?: number | null
          created_at?: string
          id?: string
          is_correct: boolean
          organization_id: string
          question_id: string
          response_text?: string | null
          response_time_ms: number
          selected_option_id?: string | null
          session_id?: string | null
          student_id: string
        }
        Update: {
          blank_index?: number | null
          created_at?: string
          id?: string
          is_correct?: boolean
          organization_id?: string
          question_id?: string
          response_text?: string | null
          response_time_ms?: number
          selected_option_id?: string | null
          session_id?: string | null
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'student_responses_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      user_consents: {
        Row: {
          accepted: boolean
          created_at: string
          document_type: string
          document_version: string
          id: string
          ip_address: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          accepted: boolean
          created_at?: string
          document_type: string
          document_version: string
          id?: string
          ip_address?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          accepted?: boolean
          created_at?: string
          document_type?: string
          document_version?: string
          id?: string
          ip_address?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'user_consents_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      user_identity_changes: {
        Row: {
          changed_by: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          field: string
          id: string
          new_value: string
          old_value: string | null
          organization_id: string
          user_id: string
        }
        Insert: {
          changed_by: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          field: string
          id?: string
          new_value: string
          old_value?: string | null
          organization_id: string
          user_id: string
        }
        Update: {
          changed_by?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          field?: string
          id?: string
          new_value?: string
          old_value?: string | null
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'user_identity_changes_changed_by_fkey'
            columns: ['changed_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'user_identity_changes_deleted_by_fkey'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'user_identity_changes_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'user_identity_changes_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      users: {
        Row: {
          created_at: string
          date_of_birth: string | null
          date_of_birth_confirmed_at: string | null
          deleted_at: string | null
          deleted_by: string | null
          email: string
          full_name: string | null
          id: string
          last_active_at: string | null
          login_instructions_sent_at: string | null
          organization_id: string
          role: string
          temp_password_expires_at: string | null
        }
        Insert: {
          created_at?: string
          date_of_birth?: string | null
          date_of_birth_confirmed_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email: string
          full_name?: string | null
          id: string
          last_active_at?: string | null
          login_instructions_sent_at?: string | null
          organization_id: string
          role: string
          temp_password_expires_at?: string | null
        }
        Update: {
          created_at?: string
          date_of_birth?: string | null
          date_of_birth_confirmed_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string
          full_name?: string | null
          id?: string
          last_active_at?: string | null
          login_instructions_sent_at?: string | null
          organization_id?: string
          role?: string
          temp_password_expires_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'fk_users_deleted_by'
            columns: ['deleted_by']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'users_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: {
      active_flagged_questions: {
        Row: {
          deleted_at: string | null
          flagged_at: string | null
          question_id: string | null
          student_id: string | null
        }
        Insert: {
          deleted_at?: string | null
          flagged_at?: string | null
          question_id?: string | null
          student_id?: string | null
        }
        Update: {
          deleted_at?: string | null
          flagged_at?: string | null
          question_id?: string | null
          student_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'flagged_questions_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'flagged_questions_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
      counted_student_responses: {
        Row: {
          blank_index: number | null
          created_at: string | null
          id: string | null
          is_correct: boolean | null
          organization_id: string | null
          question_id: string | null
          response_text: string | null
          response_time_ms: number | null
          selected_option_id: string | null
          session_id: string | null
          student_id: string | null
        }
        Insert: {
          blank_index?: number | null
          created_at?: string | null
          id?: string | null
          is_correct?: boolean | null
          organization_id?: string | null
          question_id?: string | null
          response_text?: string | null
          response_time_ms?: number | null
          selected_option_id?: string | null
          session_id?: string | null
          student_id?: string | null
        }
        Update: {
          blank_index?: number | null
          created_at?: string | null
          id?: string | null
          is_correct?: boolean | null
          organization_id?: string | null
          question_id?: string | null
          response_text?: string | null
          response_time_ms?: number | null
          selected_option_id?: string | null
          session_id?: string | null
          student_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'student_responses_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_question_id_fkey'
            columns: ['question_id']
            isOneToOne: false
            referencedRelation: 'questions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_session_id_fkey'
            columns: ['session_id']
            isOneToOne: false
            referencedRelation: 'quiz_sessions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'student_responses_student_id_fkey'
            columns: ['student_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Functions: {
      _answer_feedback: {
        Args: {
          p_answer: Json
          p_q: Database['public']['Tables']['questions']['Row']
        }
        Returns: Json
      }
      _filtered_question_pool: {
        Args: {
          p_calc_mode?: string
          p_filters: string[]
          p_has_image?: string
          p_question_type?: string
          p_subject_id: string
          p_subtopic_ids: string[]
          p_topic_ids: string[]
        }
        Returns: {
          id: string
          subtopic_id: string
          topic_id: string
        }[]
      }
      _grade_record_diagram_label: {
        Args: {
          p_diagram_config: Json
          p_label_id: string
          p_org_id: string
          p_question_id: string
          p_response_time: number
          p_session_id: string
          p_student_id: string
          p_zone_id: string
        }
        Returns: number
      }
      _grade_record_dialog_fill: {
        Args: {
          p_blank_index: number
          p_blanks_config: Json
          p_org_id: string
          p_question_id: string
          p_response_text: string
          p_response_time: number
          p_session_id: string
          p_student_id: string
        }
        Returns: number
      }
      _grade_record_mc: {
        Args: {
          p_correct_option: string
          p_options: Json
          p_org_id: string
          p_question_id: string
          p_response_time: number
          p_selected: string
          p_session_id: string
          p_student_id: string
        }
        Returns: number
      }
      _grade_record_ordering: {
        Args: {
          p_item_id: string
          p_ordering_items: Json
          p_org_id: string
          p_question_id: string
          p_response_time: number
          p_session_id: string
          p_slot: number
          p_student_id: string
        }
        Returns: number
      }
      _grade_record_short_answer: {
        Args: {
          p_canonical: string
          p_org_id: string
          p_question_id: string
          p_response_text: string
          p_response_time: number
          p_session_id: string
          p_student_id: string
          p_synonyms: string[]
        }
        Returns: number
      }
      _grade_session_progress: {
        Args: {
          p_mode: string
          p_org_id: string
          p_session_id: string
          p_student_id: string
        }
        Returns: undefined
      }
      _lock_session_for_progress: {
        Args: {
          p_check_device?: boolean
          p_device_id: string
          p_session_id: string
        }
        Returns: {
          active_device_id: string | null
          config: Json
          correct_count: number
          created_at: string
          current_index: number
          declaration_accepted_at: string | null
          declaration_version: string | null
          deleted_at: string | null
          end_actor: string | null
          end_reason: string | null
          end_reason_text: string | null
          ended_at: string | null
          extra_seconds: number
          id: string
          mode: string
          organization_id: string
          passed: boolean | null
          pinned_question_ids: string[]
          saved_at: string | null
          score_percentage: number | null
          started_at: string
          student_id: string
          subject_id: string | null
          time_limit_seconds: number | null
          topic_id: string | null
          total_questions: number
          voided_at: string | null
        }
        SetofOptions: {
          from: '*'
          to: 'quiz_sessions'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _question_is_broken: {
        Args: {
          p_blanks: Json
          p_canonical: string
          p_correct: string
          p_options: Json
          p_synonyms: string[]
          p_type: string
        }
        Returns: boolean
      }
      _save_progress_row: {
        Args: {
          p_answer: Json
          p_device_id: string
          p_question_id: string
          p_session_id: string
          p_student_id: string
          p_time_spent_ms: number
        }
        Returns: undefined
      }
      _score_graded_session: {
        Args: {
          p_config: Json
          p_mode: string
          p_session_id: string
          p_total: number
        }
        Returns: {
          answered_n: number
          correct_n: number
          p1: number
          p2: number
          p3: number
          passed_flag: boolean
          score_pct: number
        }[]
      }
      _validate_progress_answer: {
        Args: { p_answer: Json; p_question_type: string }
        Returns: boolean
      }
      _vfr_rt_exam_part_scores: {
        Args: { p_config: Json; p_session_id: string }
        Returns: {
          p1: number
          p2: number
          p3: number
        }[]
      }
      add_attempt_note: {
        Args: { p_session_id: string; p_text: string }
        Returns: undefined
      }
      add_exam_sitting_candidates: {
        Args: {
          p_group_ids?: string[]
          p_sitting_id: string
          p_user_ids?: string[]
        }
        Returns: {
          added: number
          skipped_deactivated: number
          skipped_existing: number
        }[]
      }
      add_exam_sitting_entries: {
        Args: {
          p_sitting_id: string
          p_subject_ids: string[]
          p_user_ids: string[]
        }
        Returns: {
          added: number
          skipped: Json
          skipped_attempt_running: number
          skipped_deactivated: number
          skipped_entered_elsewhere: number
          skipped_existing: number
          skipped_not_candidate: number
          skipped_not_enrolled: number
          skipped_passed: number
        }[]
      }
      add_sitting_incident: {
        Args: { p_category: string; p_sitting_id: string; p_text: string }
        Returns: undefined
      }
      add_student_group_members: {
        Args: { p_group_id: string; p_user_ids: string[] }
        Returns: number
      }
      admit_sitting_entry: { Args: { p_entry_id: string }; Returns: undefined }
      answer_matches: {
        Args: { p_candidate: string; p_norm_response: string }
        Returns: boolean
      }
      cancel_exam_sitting: {
        Args: { p_sitting_id: string }
        Returns: {
          codes_voided: number
          notify_code_ids: string[]
        }[]
      }
      check_consent_status: {
        Args: { p_privacy_version: string; p_tos_version: string }
        Returns: {
          has_privacy: boolean
          has_tos: boolean
        }[]
      }
      check_non_mc_answer: {
        Args: {
          p_blank_answers?: Json
          p_device_id?: string
          p_mapping?: Json
          p_order?: Json
          p_question_id: string
          p_response_text?: string
          p_session_id: string
          p_time_spent_ms?: number
        }
        Returns: Json
      }
      check_quiz_answer: {
        Args: {
          p_device_id?: string
          p_question_id: string
          p_selected_option_id: string
          p_session_id: string
          p_time_spent_ms?: number
        }
        Returns: Json
      }
      claim_quiz_session: {
        Args: { p_device_id: string; p_session_id: string }
        Returns: undefined
      }
      close_exam_sitting: {
        Args: { p_sitting_id: string }
        Returns: {
          absent_count: number
          attempts_running: number
          closed_at: string
          codes_voided: number
        }[]
      }
      complete_overdue_exam_session: {
        Args: { p_session_id: string }
        Returns: Json
      }
      create_exam_sitting: {
        Args: {
          p_invigilator_id: string
          p_mode: string
          p_permitted_materials?: string
          p_scheduled_at: string
        }
        Returns: {
          sitting_id: string
        }[]
      }
      create_student_group: {
        Args: { p_description?: string; p_name: string }
        Returns: string
      }
      delete_attempt_note: { Args: { p_note_id: string }; Returns: undefined }
      delete_sitting_incident: {
        Args: { p_incident_id: string }
        Returns: undefined
      }
      delete_student_group: { Args: { p_group_id: string }; Returns: undefined }
      dialog_fill_blanks_delimiter_free: {
        Args: { p_blanks: Json }
        Returns: boolean
      }
      discard_saved_quiz: { Args: { p_session_id: string }; Returns: undefined }
      edit_attempt_note: {
        Args: { p_note_id: string; p_text: string }
        Returns: undefined
      }
      edit_sitting_incident: {
        Args: { p_category: string; p_incident_id: string; p_text: string }
        Returns: undefined
      }
      end_finished_attempt_misconduct: {
        Args: { p_session_id: string; p_text: string }
        Returns: undefined
      }
      end_internal_attempt: {
        Args: { p_reason: string; p_session_id: string; p_text: string }
        Returns: undefined
      }
      extend_internal_attempt: {
        Args: { p_reason: string; p_seconds: number; p_session_id: string }
        Returns: number
      }
      finish_quiz_session: {
        Args: { p_device_id: string; p_session_id: string }
        Returns: Json
      }
      get_admin_dashboard_kpis: {
        Args: { p_range_days?: number }
        Returns: Json
      }
      get_admin_dashboard_students: {
        Args: {
          p_dir?: string
          p_limit?: number
          p_offset?: number
          p_sort?: string
          p_status?: string
        }
        Returns: {
          avg_score: number
          deleted_at: string
          email: string
          full_name: string
          id: string
          last_active_at: string
          mastery: number
          session_count: number
          total_count: number
        }[]
      }
      get_admin_report_answer_keys: {
        Args: { p_session_id: string }
        Returns: {
          answer_key: string
          blank_index: number
          question_id: string
          question_type: string
        }[]
      }
      get_admin_report_correct_options: {
        Args: { p_session_id: string }
        Returns: {
          correct_option_id: string
          question_id: string
        }[]
      }
      get_admin_weak_topics: {
        Args: { p_limit?: number }
        Returns: {
          avg_score: number
          student_count: number
          subject_name: string
          subject_short: string
          topic_id: string
          topic_name: string
        }[]
      }
      get_daily_activity: {
        Args: { p_days?: number; p_student_id: string }
        Returns: {
          correct: number
          day: string
          incorrect: number
          total: number
        }[]
      }
      get_daily_subjects: {
        Args: { p_days: number }
        Returns: {
          day: string
          subject_id: string
        }[]
      }
      get_discovery_counts: {
        Args: never
        Returns: {
          n_all: number
          n_flagged: number
          n_incorrect: number
          n_incorrect_or_flagged: number
          n_unseen: number
          subject_id: string
          subtopic_id: string
          topic_id: string
        }[]
      }
      get_exam_sitting_group_add_counts: {
        Args: { p_group_id: string; p_sitting_id: string }
        Returns: {
          active_new: number
          deactivated_new: number
        }[]
      }
      get_exam_sitting_issue_preview: {
        Args: { p_sitting_id: string; p_user_ids?: string[] }
        Returns: {
          entry_id: string
          n: number
          reason: string
          row_kind: string
          student_name: string
          subject_short: string
        }[]
      }
      get_exam_sitting_same_day_people: {
        Args: { p_sitting_id: string; p_user_ids?: string[] }
        Returns: {
          full_name: string
          scheduled_at: string
          sitting_id: string
          user_id: string
        }[]
      }
      get_exam_sitting_subject_eligibility: {
        Args: { p_sitting_id: string; p_user_ids?: string[] }
        Returns: {
          attempt_count: number
          attempt_running: number
          course_id: string
          course_name: string
          deactivated: number
          eligible: number
          elsewhere_at: string
          elsewhere_sitting_id: string
          entered_elsewhere: number
          entered_here: number
          not_enrolled: number
          passed: number
          passed_at: string
          passed_score: number
          people: number
          state: string
          subject_id: string
          subject_name: string
          subject_short: string
        }[]
      }
      get_exam_sitting_summary: {
        Args: { p_sitting_id: string }
        Returns: {
          attempts_running: number
          candidates: number
          codes_issued: number
          day_ended: boolean
          deactivated_candidates: number
          entries: number
          entries_issuable: number
          entries_not_started: number
          entries_with_attempt: number
          entries_without_code: number
          pending_removal_notices: number
          scheduled_at: string
          status: string
          students_not_started: number
        }[]
      }
      get_filtered_question_counts: {
        Args: {
          p_calc_mode?: string
          p_filters: string[]
          p_has_image?: string
          p_question_type?: string
          p_subject_id: string
          p_subtopic_ids: string[]
          p_topic_ids: string[]
        }
        Returns: {
          n: number
          subtopic_id: string
          topic_id: string
        }[]
      }
      get_identity_step: { Args: never; Returns: string }
      get_invigilation_report_answer_keys: {
        Args: { p_session_id: string }
        Returns: {
          answer_key: string
          blank_index: number
          correct_option_id: string
          question_id: string
          question_type: string
        }[]
      }
      get_invigilation_report_session: {
        Args: { p_session_id: string }
        Returns: {
          correct_count: number
          end_actor: string
          end_reason: string
          ended_at: string
          mode: string
          passed: boolean
          score_percentage: number
          session_id: string
          sitting_id: string
          started_at: string
          student_id: string
          student_name: string
          subject_code: string
          subject_id: string
          subject_name: string
          time_limit_seconds: number
          total_questions: number
          voided_at: string
        }[]
      }
      get_invigilation_sitting: {
        Args: { p_sitting_id: string }
        Returns: {
          candidates: number
          closed_at: string
          day_ended: boolean
          entries: number
          finished: number
          invigilator_name: string
          mode: string
          not_due: boolean
          permitted_materials: string
          running: number
          scheduled_at: string
          sitting_id: string
          started_at: string
          status: string
          unstarted_codes: number
        }[]
      }
      get_live_internal_exam: {
        Args: never
        Returns: {
          session_id: string
        }[]
      }
      get_own_voided_answers: {
        Args: never
        Returns: {
          answered_at: string
          blank_index: number
          question_id: string
          response_text: string
          response_time_ms: number
          row_id: string
          selected_option_id: string
          session_id: string
          source: string
        }[]
      }
      get_pending_removal_notices: {
        Args: { p_sitting_id: string }
        Returns: {
          code_id: string
          entry_id: string
          kind: string
          passed_at: string
          removed_at: string
          subject_id: string
          user_id: string
        }[]
      }
      get_question_authoring_fields: {
        Args: { p_question_id: string }
        Returns: {
          accepted_synonyms: string[]
          blanks_config: Json
          canonical_answer: string
          correct_option_id: string
          dialog_template: string
          explanation_image_url: string
          explanation_text: string
        }[]
      }
      get_question_counts: {
        Args: { p_status?: string }
        Returns: {
          n: number
          subject_id: string
          subtopic_id: string
          topic_id: string
        }[]
      }
      get_quiz_progress: { Args: { p_session_id: string }; Returns: Json }
      get_quiz_questions: {
        Args: { p_question_ids: string[] }
        Returns: {
          blanks_safe: Json
          diagram_config_public: Json
          dialog_template: string
          difficulty: string
          explanation_image_url: string
          explanation_text: string
          id: string
          lo_reference: string
          options: Json
          ordering_items_shuffled: Json
          question_image_url: string
          question_number: string
          question_text: string
          question_type: string
          subject_code: string
          subtopic_name: string
          topic_name: string
        }[]
      }
      get_random_question_ids: {
        Args: {
          p_calc_mode?: string
          p_count: number
          p_filters: string[]
          p_has_image?: string
          p_question_type?: string
          p_subject_id: string
          p_subtopic_ids: string[]
          p_topic_ids: string[]
        }
        Returns: {
          id: string
        }[]
      }
      get_report_answer_keys: {
        Args: { p_session_id: string }
        Returns: {
          answer_key: string
          blank_index: number
          question_id: string
          question_type: string
        }[]
      }
      get_report_correct_options: {
        Args: { p_session_id: string }
        Returns: {
          correct_option_id: string
          question_id: string
        }[]
      }
      get_report_explanations: {
        Args: { p_session_id: string }
        Returns: {
          explanation_image_url: string
          explanation_text: string
          question_id: string
        }[]
      }
      get_restored_feedback: { Args: { p_session_id: string }; Returns: Json }
      get_session_reports: {
        Args: {
          p_dir?: string
          p_limit?: number
          p_offset?: number
          p_sort?: string
        }
        Returns: {
          correct_count: number
          ended_at: string
          id: string
          mode: string
          score_percentage: number
          started_at: string
          subject_code: string
          subject_id: string
          subject_name: string
          total_count: number
          total_questions: number
        }[]
      }
      get_sitting_birth_dates: {
        Args: { p_sitting_id: string }
        Returns: {
          date_of_birth: string
          date_of_birth_confirmed_at: string
          role: string
          user_id: string
        }[]
      }
      get_student_groups_with_counts: {
        Args: never
        Returns: {
          active_count: number
          created_at: string
          deactivated_count: number
          description: string
          id: string
          name: string
        }[]
      }
      get_student_last_practiced: {
        Args: never
        Returns: {
          last_practiced_at: string
          subject_id: string
        }[]
      }
      get_student_mastery_stats: {
        Args: never
        Returns: {
          correct: number
          subject_id: string
          topic_id: string
          total: number
        }[]
      }
      get_student_streak: {
        Args: never
        Returns: {
          best_streak: number
          current_streak: number
        }[]
      }
      get_subject_scores: {
        Args: { p_limit?: number; p_student_id: string }
        Returns: {
          avg_score: number
          session_count: number
          subject_id: string
          subject_name: string
          subject_short: string
        }[]
      }
      get_vfr_rt_exam_questions: {
        Args: { p_session_id: string }
        Returns: {
          blanks_safe: Json
          diagram_config_public: Json
          dialog_template: string
          difficulty: string
          id: string
          options: Json
          ordering_items_shuffled: Json
          question_image_url: string
          question_number: string
          question_text: string
          question_type: string
          subject_code: string
          subtopic_code: string
          topic_code: string
        }[]
      }
      get_vfr_rt_exam_results: { Args: { p_session_id: string }; Returns: Json }
      is_admin: { Args: never; Returns: boolean }
      is_valid_diagram_config: { Args: { p_config: Json }; Returns: boolean }
      is_valid_ordering_items: { Args: { p_items: Json }; Returns: boolean }
      issue_sitting_exam_codes: {
        Args: {
          p_entry_ids?: string[]
          p_sitting_id: string
          p_user_ids?: string[]
        }
        Returns: {
          issued: number
          reissued_after_expiry: number
          skipped_already_issued: number
          skipped_attempt_taken: number
          skipped_deactivated: number
          skipped_no_config: number
          skipped_not_enrolled: number
          skipped_passed: number
        }[]
      }
      list_attempt_notes: {
        Args: { p_session_id: string }
        Returns: {
          author_id: string
          author_name: string
          created_at: string
          edited_at: string
          edited_by_name: string
          id: string
          note: string
          total_count: number
        }[]
      }
      list_exam_sitting_people: {
        Args: {
          p_course_id?: string
          p_group_id?: string
          p_limit?: number
          p_offset?: number
          p_q?: string
          p_sitting_id: string
          p_status?: string
        }
        Returns: {
          courses: string
          deactivated: boolean
          email: string
          full_name: string
          groups: string
          total_count: number
          user_id: string
        }[]
      }
      list_exam_sitting_removed_entries: {
        Args: { p_sitting_id: string }
        Returns: {
          entry_id: string
          no_notice: boolean
          notice_sent: boolean
          passed_at: string
          removed_at: string
          student_name: string
          subject_short: string
          total_count: number
          user_id: string
        }[]
      }
      list_exam_sitting_roster: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_q?: string
          p_show?: string
          p_sitting_id: string
        }
        Returns: {
          deactivated: boolean
          email: string
          entries: Json
          full_name: string
          has_attempt: boolean
          total_count: number
          user_id: string
        }[]
      }
      list_exam_sittings: {
        Args: { p_limit?: number; p_offset?: number; p_scope: string }
        Returns: {
          candidates: number
          closed_at: string
          ended_automatically: boolean
          entries: number
          entries_absent: number
          entries_ended: number
          entries_finished: number
          entries_without_code: number
          id: string
          invigilator_active: boolean
          invigilator_id: string
          invigilator_name: string
          mode: string
          permitted_materials: string
          scheduled_at: string
          started_at: string
          status: string
          total_count: number
        }[]
      }
      list_invigilation_report_answers: {
        Args: { p_session_id: string }
        Returns: {
          answered_at: string
          blank_index: number
          id: string
          is_correct: boolean
          question_id: string
          response_text: string
          response_time_ms: number
          selected_option_id: string
        }[]
      }
      list_invigilation_report_extensions: {
        Args: { p_session_id: string }
        Returns: {
          added_seconds: number
          created_at: string
          granted_by_name: string
          id: string
          reason: string
        }[]
      }
      list_invigilation_report_questions: {
        Args: { p_question_ids: string[]; p_session_id: string }
        Returns: {
          explanation_image_url: string
          explanation_text: string
          id: string
          options: Json
          question_image_url: string
          question_number: string
          question_text: string
          question_type: string
        }[]
      }
      list_invigilation_roster: {
        Args: { p_limit: number; p_offset: number; p_sitting_id: string }
        Returns: {
          admitted_at: string
          answered_count: number
          code: string
          code_emailed_at: string
          code_expires_at: string
          email: string
          end_actor: string
          end_reason: string
          end_reason_text: string
          ended_at: string
          entry_id: string
          extra_seconds: number
          full_name: string
          id_checked_at: string
          last_activity: string
          note_count: number
          passed: boolean
          score: number
          session_id: string
          started_at: string
          status: string
          subject_name: string
          subject_short: string
          time_limit_seconds: number
          total_count: number
          total_questions: number
          user_id: string
        }[]
      }
      list_my_active_internal_exam_codes: {
        Args: never
        Returns: {
          admitted: boolean
          expires_at: string
          id: string
          issued_at: string
          permitted_materials: string
          sitting_id: string
          sitting_mode: string
          sitting_scheduled_at: string
          sitting_status: string
          subject_id: string
          subject_name: string
          subject_short: string
        }[]
      }
      list_my_internal_exam_history: {
        Args: never
        Returns: {
          answered_count: number
          attempt_number: number
          end_actor: string
          end_reason: string
          ended_at: string
          id: string
          passed: boolean
          score_percentage: number
          started_at: string
          subject_id: string
          subject_name: string
          subject_short: string
          total_questions: number
          voided_at: string
        }[]
      }
      list_my_invigilation_sittings: {
        Args: { p_limit: number; p_offset: number; p_scope: string }
        Returns: {
          candidates: number
          entries: number
          finished: number
          invigilator_name: string
          mode: string
          running: number
          scheduled_at: string
          sitting_id: string
          status: string
          total_count: number
          unstarted_codes: number
        }[]
      }
      list_sitting_incidents: {
        Args: { p_sitting_id: string }
        Returns: {
          author_id: string
          author_name: string
          category: string
          created_at: string
          edited_at: string
          edited_by_name: string
          id: string
          incident_text: string
          total_count: number
        }[]
      }
      normalize_answer: { Args: { '': string }; Returns: string }
      ordering_item_id: { Args: { p_text: string }; Returns: string }
      record_auth_event: {
        Args: { p_event_type: string; p_metadata?: Json; p_resource_id: string }
        Returns: undefined
      }
      record_consent: {
        Args: {
          p_accepted: boolean
          p_document_type: string
          p_document_version: string
          p_ip_address?: string
          p_user_agent?: string
        }
        Returns: undefined
      }
      record_exam_sitting_notice: {
        Args: {
          p_code_ids?: string[]
          p_entry_ids?: string[]
          p_kind: string
          p_sitting_id: string
        }
        Returns: number
      }
      record_internal_exam_code_emailed: {
        Args: { p_code_id: string }
        Returns: undefined
      }
      record_login: { Args: never; Returns: undefined }
      record_login_instructions_sent: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      remove_exam_sitting_candidates: {
        Args: { p_sitting_id: string; p_user_ids: string[] }
        Returns: {
          codes_voided: number
          entries_removed: number
          removed: number
        }[]
      }
      remove_exam_sitting_entries: {
        Args: { p_entry_ids: string[]; p_sitting_id: string }
        Returns: {
          codes_voided: number
          removed: number
        }[]
      }
      remove_student_group_members: {
        Args: { p_group_id: string; p_user_ids: string[] }
        Returns: number
      }
      resume_saved_quiz: {
        Args: { p_device_id: string; p_session_id: string }
        Returns: undefined
      }
      save_quiz_answer: {
        Args: {
          p_answer: Json
          p_device_id: string
          p_question_id: string
          p_seq?: number
          p_session_id: string
          p_time_spent_ms: number
        }
        Returns: string
      }
      save_quiz_for_later: {
        Args: { p_device_id: string; p_session_id: string }
        Returns: undefined
      }
      save_quiz_position: {
        Args: {
          p_current_index: number
          p_device_id: string
          p_pinned_question_ids: string[]
          p_question_id?: string
          p_session_id: string
          p_time_spent_ms?: number
        }
        Returns: undefined
      }
      set_user_enrolments: {
        Args: { p_course_ids?: string[]; p_user_id: string }
        Returns: undefined
      }
      set_user_identity: {
        Args: {
          p_date_of_birth?: string
          p_full_name?: string
          p_user_id: string
        }
        Returns: undefined
      }
      soft_delete_syllabus_item: {
        Args: { p_id: string; p_table: string }
        Returns: undefined
      }
      start_discovery: {
        Args: {
          p_calc_mode?: string
          p_count: number
          p_filters: string[]
          p_has_image?: string
          p_subject_id: string
          p_subtopic_ids: string[]
          p_topic_ids: string[]
        }
        Returns: Json
      }
      start_exam_session: { Args: { p_subject_id: string }; Returns: Json }
      start_exam_sitting: {
        Args: { p_sitting_id: string }
        Returns: {
          codes_restamped: number
          entries_without_code: number
          invigilator_active: boolean
          started_at: string
        }[]
      }
      start_internal_exam_session: {
        Args: { p_code: string; p_declaration_version?: string }
        Returns: {
          pass_mark: number
          question_ids: string[]
          session_id: string
          started_at: string
          time_limit_seconds: number
          total_questions: number
        }[]
      }
      start_practice_quiz: {
        Args: {
          p_calc_mode?: string
          p_count: number
          p_filters: string[]
          p_has_image?: string
          p_subject_id: string
          p_subtopic_ids: string[]
          p_topic_ids: string[]
        }
        Returns: Json
      }
      start_quiz_session: {
        Args: {
          p_mode: string
          p_question_ids: string[]
          p_subject_id: string
          p_topic_id: string
        }
        Returns: string
      }
      start_vfr_rt_exam_session: {
        Args: { p_subject_id: string }
        Returns: Json
      }
      update_exam_sitting: {
        Args: {
          p_invigilator_id?: string
          p_mode?: string
          p_permitted_materials?: string
          p_scheduled_at?: string
          p_sitting_id: string
        }
        Returns: {
          changed: boolean
          codes_restamped: number
          new_mode: string
          new_scheduled_at: string
          notify_code_ids: string[]
          old_mode: string
          old_scheduled_at: string
        }[]
      }
      update_student_group: {
        Args: { p_description?: string; p_group_id: string; p_name: string }
        Returns: undefined
      }
      upsert_exam_config: {
        Args: {
          p_distributions: Json
          p_enabled: boolean
          p_pass_mark: number
          p_subject_id: string
          p_time_limit_seconds: number
          p_total_questions: number
        }
        Returns: string
      }
      void_internal_exam_code: {
        Args: { p_code_id: string; p_reason: string }
        Returns: {
          code_id: string
          session_ended: boolean
          session_id: string
        }[]
      }
      void_sitting_code: {
        Args: { p_code_id: string; p_reason: string; p_sitting_id: string }
        Returns: {
          code_id: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
