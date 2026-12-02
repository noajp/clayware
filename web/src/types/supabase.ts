// Generated from the live database schema by Supabase (generate_typescript_types).
// Do not edit by hand: regenerate with `npm run gen:types` after a migration.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      activity_space_members: {
        Row: {
          activity_space_id: string
          created_at: string
          role: string
          user_id: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          role?: string
          user_id: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_space_members_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_spaces: {
        Row: {
          ai_monthly_budget_usd: number
          approval_mode: string
          heartbeat_cadence_minutes: number
          heartbeat_enabled: boolean
          heartbeat_last_tick_at: string | null
          heartbeat_last_wake_at: string | null
          heartbeat_monthly_budget_usd: number
          heartbeat_next_at: string | null
          heartbeat_notify_after_hours: number
          heartbeat_owner_id: string | null
          heartbeat_quiet_end: string | null
          heartbeat_quiet_start: string | null
          heartbeat_timezone: string
          color: string | null
          created_at: string
          created_by: string
          default_definition_id: string | null
          id: string
          identifier: string | null
          logo: string | null
          memory_auto_capture: boolean
          name: string
          nouns: Json
          order_index: number
          plan: string
          scope: string
          updated_at: string
        }
        Insert: {
          ai_monthly_budget_usd?: number
          approval_mode?: string
          heartbeat_cadence_minutes?: number
          heartbeat_enabled?: boolean
          heartbeat_last_tick_at?: string | null
          heartbeat_last_wake_at?: string | null
          heartbeat_monthly_budget_usd?: number
          heartbeat_next_at?: string | null
          heartbeat_notify_after_hours?: number
          heartbeat_owner_id?: string | null
          heartbeat_quiet_end?: string | null
          heartbeat_quiet_start?: string | null
          heartbeat_timezone?: string
          color?: string | null
          created_at?: string
          created_by?: string
          default_definition_id?: string | null
          id?: string
          identifier?: string | null
          logo?: string | null
          memory_auto_capture?: boolean
          name: string
          nouns?: Json
          order_index?: number
          plan?: string
          scope?: string
          updated_at?: string
        }
        Update: {
          ai_monthly_budget_usd?: number
          approval_mode?: string
          heartbeat_cadence_minutes?: number
          heartbeat_enabled?: boolean
          heartbeat_last_tick_at?: string | null
          heartbeat_last_wake_at?: string | null
          heartbeat_monthly_budget_usd?: number
          heartbeat_next_at?: string | null
          heartbeat_notify_after_hours?: number
          heartbeat_owner_id?: string | null
          heartbeat_quiet_end?: string | null
          heartbeat_quiet_start?: string | null
          heartbeat_timezone?: string
          color?: string | null
          created_at?: string
          created_by?: string
          default_definition_id?: string | null
          id?: string
          identifier?: string | null
          logo?: string | null
          memory_auto_capture?: boolean
          name?: string
          nouns?: Json
          order_index?: number
          plan?: string
          scope?: string
          updated_at?: string
        }
        Relationships: []
      }
      agent_actions: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          decision_source: string | null
          element_id: string | null
          expires_at: string | null
          id: string
          input: Json
          input_hash: string
          integration_id: string | null
          policy_mode: string | null
          result: Json | null
          run_id: string
          status: string
          summary: string
          tool: string
          tool_use_id: string
        }
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_source?: string | null
          element_id?: string | null
          expires_at?: string | null
          id?: string
          input?: Json
          input_hash: string
          integration_id?: string | null
          policy_mode?: string | null
          result?: Json | null
          run_id: string
          status?: string
          summary: string
          tool: string
          tool_use_id: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_source?: string | null
          element_id?: string | null
          expires_at?: string | null
          id?: string
          input?: Json
          input_hash?: string
          integration_id?: string | null
          policy_mode?: string | null
          result?: Json | null
          run_id?: string
          status?: string
          summary?: string
          tool?: string
          tool_use_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_actions_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_actions_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_artifacts: {
        Row: {
          author_name: string | null
          content: string
          created_at: string
          created_by: string | null
          element_id: string
          format: string
          id: string
          run_id: string | null
          title: string
          updated_at: string
        }
        Insert: {
          author_name?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          element_id: string
          format?: string
          id?: string
          run_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          author_name?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          element_id?: string
          format?: string
          id?: string
          run_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_artifacts_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_artifacts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_run_steps: {
        Row: {
          created_at: string
          detail: string | null
          id: string
          idx: number
          run_id: string
          title: string
          type: string
        }
        Insert: {
          created_at?: string
          detail?: string | null
          id?: string
          idx: number
          run_id: string
          title: string
          type: string
        }
        Update: {
          created_at?: string
          detail?: string | null
          id?: string
          idx?: number
          run_id?: string
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_run_steps_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_runs: {
        Row: {
          activity_space_id: string | null
          ai_session_id: string | null
          approval_mode: string | null
          continuation_count: number
          continuation_token: string | null
          cost_usd: number
          created_at: string
          domain_id: string | null
          element_id: string | null
          strategy_id: string | null
          error: string | null
          finished_at: string | null
          id: string
          input_tokens: number
          integration_draft_id: string | null
          mode: string
          model: string | null
          output_tokens: number
          plan_mode: boolean
          promotion_draft_id: string | null
          prompt: string | null
          proposed_readings: Json | null
          rehearsal: boolean
          reply_to: string | null
          result: string | null
          started_at: string | null
          status: string
          step_count: number
          summary: string | null
          transcript: Json | null
          triggered_by: string | null
          triggered_from: string | null
          verdict: Json | null
          worker_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          ai_session_id?: string | null
          approval_mode?: string | null
          continuation_count?: number
          continuation_token?: string | null
          cost_usd?: number
          created_at?: string
          domain_id?: string | null
          element_id?: string | null
          strategy_id?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          integration_draft_id?: string | null
          mode?: string
          model?: string | null
          output_tokens?: number
          plan_mode?: boolean
          promotion_draft_id?: string | null
          prompt?: string | null
          proposed_readings?: Json | null
          rehearsal?: boolean
          reply_to?: string | null
          result?: string | null
          started_at?: string | null
          status?: string
          step_count?: number
          summary?: string | null
          transcript?: Json | null
          triggered_by?: string | null
          triggered_from?: string | null
          verdict?: Json | null
          worker_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          ai_session_id?: string | null
          approval_mode?: string | null
          continuation_count?: number
          continuation_token?: string | null
          cost_usd?: number
          created_at?: string
          domain_id?: string | null
          element_id?: string | null
          strategy_id?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          integration_draft_id?: string | null
          mode?: string
          model?: string | null
          output_tokens?: number
          plan_mode?: boolean
          promotion_draft_id?: string | null
          prompt?: string | null
          proposed_readings?: Json | null
          rehearsal?: boolean
          reply_to?: string | null
          result?: string | null
          started_at?: string | null
          status?: string
          step_count?: number
          summary?: string | null
          transcript?: Json | null
          triggered_by?: string | null
          triggered_from?: string | null
          verdict?: Json | null
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_runs_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_table_reads: {
        Row: {
          element_id: string
          read_at: string
          run_id: string | null
          table_id: string
        }
        Insert: {
          element_id: string
          read_at?: string
          run_id?: string | null
          table_id: string
        }
        Update: {
          element_id?: string
          read_at?: string
          run_id?: string | null
          table_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_table_reads_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_table_reads_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_folders: {
        Row: {
          activity_space_id: string
          created_at: string
          id: string
          name: string
          user_id: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          id?: string
          name: string
          user_id?: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_sessions: {
        Row: {
          activity_space_id: string | null
          created_at: string
          folder_id: string | null
          id: string
          is_main: boolean
          messages: Json
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          activity_space_id?: string | null
          created_at?: string
          folder_id?: string | null
          id?: string
          is_main?: boolean
          messages?: Json
          title?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          activity_space_id?: string | null
          created_at?: string
          folder_id?: string | null
          id?: string
          is_main?: boolean
          messages?: Json
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_sessions_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "ai_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      approach_assessments: {
        Row: {
          approach_id: string
          author_id: string
          condition_id: string
          created_at: string
          evidence_source: string
          id: string
          observation: string
          observed_on: string
          plan_revision: number
          reasoning: string
          result: string
        }
        Insert: {
          approach_id: string
          author_id?: string
          condition_id: string
          created_at?: string
          evidence_source: string
          id?: string
          observation: string
          observed_on: string
          plan_revision: number
          reasoning: string
          result: string
        }
        Update: {
          approach_id?: string
          author_id?: string
          condition_id?: string
          created_at?: string
          evidence_source?: string
          id?: string
          observation?: string
          observed_on?: string
          plan_revision?: number
          reasoning?: string
          result?: string
        }
        Relationships: [
          {
            foreignKeyName: "approach_assessments_approach_id_fkey"
            columns: ["approach_id"]
            isOneToOne: false
            referencedRelation: "domain_approaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approach_assessments_condition_id_approach_id_fkey"
            columns: ["condition_id", "approach_id"]
            isOneToOne: false
            referencedRelation: "approach_conditions"
            referencedColumns: ["id", "approach_id"]
          },
        ]
      }
      approach_conditions: {
        Row: {
          approach_id: string
          created_at: string
          id: string
          kind: string
          required: boolean
          review_date: string | null
          success_criteria: string
          title: string
        }
        Insert: {
          approach_id: string
          created_at?: string
          id?: string
          kind: string
          required?: boolean
          review_date?: string | null
          success_criteria: string
          title: string
        }
        Update: {
          approach_id?: string
          created_at?: string
          id?: string
          kind?: string
          required?: boolean
          review_date?: string | null
          success_criteria?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "approach_conditions_approach_id_fkey"
            columns: ["approach_id"]
            isOneToOne: false
            referencedRelation: "domain_approaches"
            referencedColumns: ["id"]
          },
        ]
      }
      approach_contributions: {
        Row: {
          approach_id: string
          condition_id: string
          id: string
          object_id: string
          rationale: string
          role: string
          sequence_note: string
        }
        Insert: {
          approach_id: string
          condition_id: string
          id?: string
          object_id: string
          rationale: string
          role: string
          sequence_note?: string
        }
        Update: {
          approach_id?: string
          condition_id?: string
          id?: string
          object_id?: string
          rationale?: string
          role?: string
          sequence_note?: string
        }
        Relationships: [
          {
            foreignKeyName: "approach_contributions_approach_id_fkey"
            columns: ["approach_id"]
            isOneToOne: false
            referencedRelation: "domain_approaches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approach_contributions_condition_id_approach_id_fkey"
            columns: ["condition_id", "approach_id"]
            isOneToOne: false
            referencedRelation: "approach_conditions"
            referencedColumns: ["id", "approach_id"]
          },
          {
            foreignKeyName: "approach_contributions_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      approach_reviews: {
        Row: {
          action: string
          approach_id: string
          author_id: string
          changes: string
          created_at: string
          expected_revision: number
          id: string
          next_review_date: string | null
          reasoning: string
          snapshot: Json
        }
        Insert: {
          action: string
          approach_id: string
          author_id?: string
          changes?: string
          created_at?: string
          expected_revision: number
          id?: string
          next_review_date?: string | null
          reasoning: string
          snapshot?: Json
        }
        Update: {
          action?: string
          approach_id?: string
          author_id?: string
          changes?: string
          created_at?: string
          expected_revision?: number
          id?: string
          next_review_date?: string | null
          reasoning?: string
          snapshot?: Json
        }
        Relationships: [
          {
            foreignKeyName: "approach_reviews_approach_id_fkey"
            columns: ["approach_id"]
            isOneToOne: false
            referencedRelation: "domain_approaches"
            referencedColumns: ["id"]
          },
        ]
      }
      asset_calls: {
        Row: {
          asset_id: string
          claimed_at: string | null
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          input: Json
          result: Json | null
          run_id: string | null
          status: string
          tool: string
        }
        Insert: {
          asset_id: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          result?: Json | null
          run_id?: string | null
          status?: string
          tool: string
        }
        Update: {
          asset_id?: string
          claimed_at?: string | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          result?: Json | null
          run_id?: string | null
          status?: string
          tool?: string
        }
        Relationships: [
          {
            foreignKeyName: "asset_calls_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "asset_calls_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      asset_events: {
        Row: {
          asset_id: string
          created_at: string
          id: string
          kind: string
          occurred_at: string
          payload: Json | null
          summary: string
        }
        Insert: {
          asset_id: string
          created_at?: string
          id?: string
          kind: string
          occurred_at?: string
          payload?: Json | null
          summary: string
        }
        Update: {
          asset_id?: string
          created_at?: string
          id?: string
          kind?: string
          occurred_at?: string
          payload?: Json | null
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "asset_events_asset_id_fkey"
            columns: ["asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
        ]
      }
      assets: {
        Row: {
          activity_space_id: string
          claimed_at: string | null
          claimed_by: string | null
          created_at: string
          event_count: number
          id: string
          kind: string
          last_seen_at: string | null
          manifest: Json
          name: string
          observed: Json
          revoked_at: string | null
          status: string
          token_hash: string
          token_prefix: string
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          event_count?: number
          id?: string
          kind?: string
          last_seen_at?: string | null
          manifest?: Json
          name: string
          observed?: Json
          revoked_at?: string | null
          status?: string
          token_hash: string
          token_prefix: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          event_count?: number
          id?: string
          kind?: string
          last_seen_at?: string | null
          manifest?: Json
          name?: string
          observed?: Json
          revoked_at?: string | null
          status?: string
          token_hash?: string
          token_prefix?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assets_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_events: {
        Row: {
          activity_space_id: string
          automation_id: string
          created_at: string
          element_id: string | null
          error: string | null
          id: string
          payload: Json | null
          run_id: string | null
          source: string
          status: string
        }
        Insert: {
          activity_space_id: string
          automation_id: string
          created_at?: string
          element_id?: string | null
          error?: string | null
          id?: string
          payload?: Json | null
          run_id?: string | null
          source: string
          status?: string
        }
        Update: {
          activity_space_id?: string
          automation_id?: string
          created_at?: string
          element_id?: string | null
          error?: string | null
          id?: string
          payload?: Json | null
          run_id?: string | null
          source?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_events_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_events_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_events_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_events_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      automations: {
        Row: {
          activity_space_id: string
          created_at: string
          cron: string | null
          definition_id: string | null
          enabled: boolean
          id: string
          kind: string
          last_error: string | null
          last_fired_at: string | null
          last_status: string | null
          name: string
          next_run_at: string | null
          object_id: string
          owner_id: string
          description_template: string | null
          timezone: string
          title_template: string | null
          token_hash: string | null
          updated_at: string
          workflow: string
          workflow_graph: Json | null
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          cron?: string | null
          definition_id?: string | null
          enabled?: boolean
          id?: string
          kind: string
          last_error?: string | null
          last_fired_at?: string | null
          last_status?: string | null
          name: string
          next_run_at?: string | null
          object_id: string
          owner_id?: string
          description_template?: string | null
          timezone?: string
          title_template?: string | null
          token_hash?: string | null
          updated_at?: string
          workflow?: string
          workflow_graph?: Json | null
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          cron?: string | null
          definition_id?: string | null
          enabled?: boolean
          id?: string
          kind?: string
          last_error?: string | null
          last_fired_at?: string | null
          last_status?: string | null
          name?: string
          next_run_at?: string | null
          object_id?: string
          owner_id?: string
          description_template?: string | null
          timezone?: string
          title_template?: string | null
          token_hash?: string | null
          updated_at?: string
          workflow?: string
          workflow_graph?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "automations_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      attachment_texts: {
        Row: {
          attachment_id: string
          body: string
          extracted_at: string
          status: string
        }
        Insert: {
          attachment_id: string
          body: string
          extracted_at?: string
          status?: string
        }
        Update: {
          attachment_id?: string
          body?: string
          extracted_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "attachment_texts_attachment_id_fkey"
            columns: ["attachment_id"]
            isOneToOne: true
            referencedRelation: "attachments"
            referencedColumns: ["id"]
          },
        ]
      }
      artifact_links: {
        Row: {
          added_by: string | null
          created_at: string
          deck_id: string | null
          domain_id: string | null
          element_id: string | null
          file_id: string | null
          id: string
          note_id: string | null
          object_id: string | null
          strategy_id: string | null
          vision_id: string | null
        }
        Insert: {
          added_by?: string | null
          created_at?: string
          deck_id?: string | null
          domain_id?: string | null
          element_id?: string | null
          file_id?: string | null
          id?: string
          note_id?: string | null
          object_id?: string | null
          strategy_id?: string | null
          vision_id?: string | null
        }
        Update: {
          added_by?: string | null
          created_at?: string
          deck_id?: string | null
          domain_id?: string | null
          element_id?: string | null
          file_id?: string | null
          id?: string
          note_id?: string | null
          object_id?: string | null
          strategy_id?: string | null
          vision_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "artifact_links_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "artifact_links_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "artifact_links_deck_id_fkey"
            columns: ["deck_id"]
            isOneToOne: false
            referencedRelation: "decks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "artifact_links_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "artifact_links_vision_id_fkey"
            columns: ["vision_id"]
            isOneToOne: false
            referencedRelation: "visions"
            referencedColumns: ["id"]
          },
        ]
      }
      attachments: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          element_id: string | null
          folder_id: string | null
          id: string
          mime_type: string | null
          name: string
          object_id: string | null
          path: string
          previous_id: string | null
          size: number
          strategy_id: string | null
          uploaded_by: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          element_id?: string | null
          folder_id?: string | null
          id?: string
          mime_type?: string | null
          name: string
          object_id?: string | null
          path: string
          previous_id?: string | null
          size?: number
          strategy_id?: string | null
          uploaded_by?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          element_id?: string | null
          folder_id?: string | null
          id?: string
          mime_type?: string | null
          name?: string
          object_id?: string | null
          path?: string
          previous_id?: string | null
          size?: number
          strategy_id?: string | null
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "attachments_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attachments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attachments_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_files_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_files_previous_id_fkey"
            columns: ["previous_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id"]
          },
        ]
      }
      autonomy_changes: {
        Row: {
          action: string
          activity_space_id: string
          cause: string
          changed_by: string | null
          created_at: string
          detail: Json
          from_level: string | null
          id: string
          integration_id: string
          to_level: string
        }
        Insert: {
          action: string
          activity_space_id: string
          cause: string
          changed_by?: string | null
          created_at?: string
          detail?: Json
          from_level?: string | null
          id?: string
          integration_id: string
          to_level: string
        }
        Update: {
          action?: string
          activity_space_id?: string
          cause?: string
          changed_by?: string | null
          created_at?: string
          detail?: Json
          from_level?: string | null
          id?: string
          integration_id?: string
          to_level?: string
        }
        Relationships: [
          {
            foreignKeyName: "autonomy_changes_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autonomy_changes_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      autonomy_grants: {
        Row: {
          action: string
          activity_space_id: string
          basis: Json
          created_at: string
          granted_by: string
          id: string
          integration_id: string
          lane: number
          last_incident_at: string | null
          last_incident_kind: string | null
          level: string
          pinned: boolean
          required_clean: number
          updated_at: string
        }
        Insert: {
          action: string
          activity_space_id: string
          basis?: Json
          created_at?: string
          granted_by?: string
          id?: string
          integration_id: string
          lane: number
          last_incident_at?: string | null
          last_incident_kind?: string | null
          level?: string
          pinned?: boolean
          required_clean?: number
          updated_at?: string
        }
        Update: {
          action?: string
          activity_space_id?: string
          basis?: Json
          created_at?: string
          granted_by?: string
          id?: string
          integration_id?: string
          lane?: number
          last_incident_at?: string | null
          last_incident_kind?: string | null
          level?: string
          pinned?: boolean
          required_clean?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "autonomy_grants_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autonomy_grants_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      board_placements: {
        Row: {
          board_id: string
          default_id: string | null
          id: string
          position: number
          size: string | null
          updated_at: string
          updated_by: string | null
          widget_id: string
          zone: string
        }
        Insert: {
          board_id: string
          default_id?: string | null
          id?: string
          position: number
          size?: string | null
          updated_at?: string
          updated_by?: string | null
          widget_id: string
          zone: string
        }
        Update: {
          board_id?: string
          default_id?: string | null
          id?: string
          position?: number
          size?: string | null
          updated_at?: string
          updated_by?: string | null
          widget_id?: string
          zone?: string
        }
        Relationships: [
          {
            foreignKeyName: "board_placements_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_placements_widget_id_fkey"
            columns: ["widget_id"]
            isOneToOne: false
            referencedRelation: "widgets"
            referencedColumns: ["id"]
          },
        ]
      }
      boards: {
        Row: {
          dismissed_defaults: string[]
          id: string
          revision: number
          space_id: string | null
          subject_id: string
          subject_kind: string
          surface: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          dismissed_defaults?: string[]
          id?: string
          revision?: number
          space_id?: string | null
          subject_id: string
          subject_kind: string
          surface: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          dismissed_defaults?: string[]
          id?: string
          revision?: number
          space_id?: string | null
          subject_id?: string
          subject_kind?: string
          surface?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      calendar_event_elements: {
        Row: {
          created_at: string
          element_id: string
          event_id: string
        }
        Insert: {
          created_at?: string
          element_id: string
          event_id: string
        }
        Update: {
          created_at?: string
          element_id?: string
          event_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_event_elements_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "calendar_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_event_elements_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_events: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string
          end_date: string
          end_time: string | null
          id: string
          start_date: string
          start_time: string | null
          title: string
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string
          end_date: string
          end_time?: string | null
          id?: string
          start_date: string
          start_time?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string
          end_date?: string
          end_time?: string | null
          id?: string
          start_date?: string
          start_time?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_events_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_items: {
        Row: {
          body: string | null
          description: string
          id: string
          kind: string
          name: string
          payload: Json
          sort: number
          updated_at: string
          version: number
        }
        Insert: {
          body?: string | null
          description?: string
          id: string
          kind: string
          name: string
          payload?: Json
          sort?: number
          updated_at?: string
          version?: number
        }
        Update: {
          body?: string | null
          description?: string
          id?: string
          kind?: string
          name?: string
          payload?: Json
          sort?: number
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      command_track_records: {
        Row: {
          action: string
          activity_space_id: string
          checked_in_streak: number
          checked_passes: number
          clean_completions: number
          clean_streak: number
          id: string
          incidents: number
          integration_id: string
          last_incident_at: string | null
          updated_at: string
          verify_checked: number
          verify_green_streak: number
          verify_ok: number
          window_days: number
          window_start: string
        }
        Insert: {
          action: string
          activity_space_id: string
          checked_in_streak?: number
          checked_passes?: number
          clean_completions?: number
          clean_streak?: number
          id?: string
          incidents?: number
          integration_id: string
          last_incident_at?: string | null
          updated_at?: string
          verify_checked?: number
          verify_green_streak?: number
          verify_ok?: number
          window_days: number
          window_start: string
        }
        Update: {
          action?: string
          activity_space_id?: string
          checked_in_streak?: number
          checked_passes?: number
          clean_completions?: number
          clean_streak?: number
          id?: string
          incidents?: number
          integration_id?: string
          last_incident_at?: string | null
          updated_at?: string
          verify_checked?: number
          verify_green_streak?: number
          verify_ok?: number
          window_days?: number
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "command_track_records_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "command_track_records_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      code_change_comments: {
        Row: {
          author_id: string
          author_name: string | null
          body: string
          code_change_id: string
          created_at: string
          github_comment_id: number | null
          github_error: string | null
          head_sha: string | null
          id: string
          line: number
          path: string
          resolved: boolean
          side: string
        }
        Insert: {
          author_id?: string
          author_name?: string | null
          body: string
          code_change_id: string
          created_at?: string
          github_comment_id?: number | null
          github_error?: string | null
          head_sha?: string | null
          id?: string
          line: number
          path: string
          resolved?: boolean
          side: string
        }
        Update: {
          author_id?: string
          author_name?: string | null
          body?: string
          code_change_id?: string
          created_at?: string
          github_comment_id?: number | null
          github_error?: string | null
          head_sha?: string | null
          id?: string
          line?: number
          path?: string
          resolved?: boolean
          side?: string
        }
        Relationships: [
          {
            foreignKeyName: "code_change_comments_code_change_id_fkey"
            columns: ["code_change_id"]
            isOneToOne: false
            referencedRelation: "code_changes"
            referencedColumns: ["id"]
          },
        ]
      }
      code_change_reviews: {
        Row: {
          body: string
          code_change_id: string
          created_at: string
          github_error: string | null
          github_review_id: number | null
          head_sha: string | null
          id: string
          reviewer_id: string
          reviewer_name: string | null
          verdict: string
        }
        Insert: {
          body?: string
          code_change_id: string
          created_at?: string
          github_error?: string | null
          github_review_id?: number | null
          head_sha?: string | null
          id?: string
          reviewer_id?: string
          reviewer_name?: string | null
          verdict: string
        }
        Update: {
          body?: string
          code_change_id?: string
          created_at?: string
          github_error?: string | null
          github_review_id?: number | null
          head_sha?: string | null
          id?: string
          reviewer_id?: string
          reviewer_name?: string | null
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "code_change_reviews_code_change_id_fkey"
            columns: ["code_change_id"]
            isOneToOne: false
            referencedRelation: "code_changes"
            referencedColumns: ["id"]
          },
        ]
      }
      code_changes: {
        Row: {
          activity_space_id: string | null
          additions: number | null
          amend_exhausted_at: string | null
          amend_rounds: number
          author_login: string | null
          base_ref: string | null
          body: string | null
          changed_files: number | null
          ci_at: string | null
          ci_state: string | null
          ci_url: string | null
          created_at: string
          deletions: number | null
          element_id: string
          guide: Json | null
          head_ref: string | null
          head_sha: string | null
          id: string
          intent_check: Json | null
          linked_by: string | null
          linked_via: string
          number: number
          provider: string
          repo: string
          run_id: string | null
          state: string
          synced_at: string | null
          title: string
          updated_at: string
          url: string
        }
        Insert: {
          activity_space_id?: string | null
          additions?: number | null
          amend_exhausted_at?: string | null
          amend_rounds?: number
          author_login?: string | null
          base_ref?: string | null
          body?: string | null
          changed_files?: number | null
          ci_at?: string | null
          ci_state?: string | null
          ci_url?: string | null
          created_at?: string
          deletions?: number | null
          element_id: string
          guide?: Json | null
          head_ref?: string | null
          head_sha?: string | null
          id?: string
          intent_check?: Json | null
          linked_by?: string | null
          linked_via?: string
          number: number
          provider?: string
          repo: string
          run_id?: string | null
          state?: string
          synced_at?: string | null
          title?: string
          updated_at?: string
          url: string
        }
        Update: {
          activity_space_id?: string | null
          additions?: number | null
          amend_exhausted_at?: string | null
          amend_rounds?: number
          author_login?: string | null
          base_ref?: string | null
          body?: string | null
          changed_files?: number | null
          ci_at?: string | null
          ci_state?: string | null
          ci_url?: string | null
          created_at?: string
          deletions?: number | null
          element_id?: string
          guide?: Json | null
          head_ref?: string | null
          head_sha?: string | null
          id?: string
          intent_check?: Json | null
          linked_by?: string | null
          linked_via?: string
          number?: number
          provider?: string
          repo?: string
          run_id?: string | null
          state?: string
          synced_at?: string | null
          title?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "code_changes_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      connection_asks: {
        Row: {
          activity_space_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          entry: string
          expires_at: string
          id: string
          integration_id: string | null
          name: string
          name_key: string
          need_kind: string
          preset_key: string | null
          requested_by: string | null
          status: string
          updated_at: string
          waiting_for: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          entry: string
          expires_at?: string
          id?: string
          integration_id?: string | null
          name: string
          name_key: string
          need_kind: string
          preset_key?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
          waiting_for: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          entry?: string
          expires_at?: string
          id?: string
          integration_id?: string | null
          name?: string
          name_key?: string
          need_kind?: string
          preset_key?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
          waiting_for?: string
        }
        Relationships: [
          {
            foreignKeyName: "connection_asks_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "connection_asks_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      constraint_drafts: {
        Row: {
          activated_constraint_id: string | null
          activity_space_id: string
          binding_hash: string | null
          calibration_candidate_id: string | null
          cluster: Json
          constraint_text: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          derived_from: string
          events: Json
          evidence_outcome_ids: string[]
          expires_at: string | null
          id: string
          offered_at: string | null
          scope: string
          signature: string
          status: string
          structure_hash: string | null
          target_definition_id: string | null
          target_snapshot: string | null
          target_strategy_id: string | null
          target_version: string | null
          updated_at: string
        }
        Insert: {
          activated_constraint_id?: string | null
          activity_space_id: string
          binding_hash?: string | null
          calibration_candidate_id?: string | null
          cluster?: Json
          constraint_text?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          derived_from: string
          events?: Json
          evidence_outcome_ids?: string[]
          expires_at?: string | null
          id?: string
          offered_at?: string | null
          scope: string
          signature: string
          status?: string
          structure_hash?: string | null
          target_definition_id?: string | null
          target_snapshot?: string | null
          target_strategy_id?: string | null
          target_version?: string | null
          updated_at?: string
        }
        Update: {
          activated_constraint_id?: string | null
          activity_space_id?: string
          binding_hash?: string | null
          calibration_candidate_id?: string | null
          cluster?: Json
          constraint_text?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          derived_from?: string
          events?: Json
          evidence_outcome_ids?: string[]
          expires_at?: string | null
          id?: string
          offered_at?: string | null
          scope?: string
          signature?: string
          status?: string
          structure_hash?: string | null
          target_definition_id?: string | null
          target_snapshot?: string | null
          target_strategy_id?: string | null
          target_version?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "constraint_drafts_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constraint_drafts_target_definition_id_fkey"
            columns: ["target_definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constraint_drafts_target_strategy_id_fkey"
            columns: ["target_strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constraint_drafts_activated_fk"
            columns: ["activated_constraint_id"]
            isOneToOne: false
            referencedRelation: "planning_constraints"
            referencedColumns: ["id"]
          },
        ]
      }
      credential_requests: {
        Row: {
          activity_space_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          expires_at: string | null
          id: string
          integration_id: string | null
          kind: string
          need: Json
          origin: string | null
          requested_by: string | null
          site_credential_id: string | null
          status: string
          username_hint: string | null
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          expires_at?: string | null
          id?: string
          integration_id?: string | null
          kind: string
          need?: Json
          origin?: string | null
          requested_by?: string | null
          site_credential_id?: string | null
          status?: string
          username_hint?: string | null
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          expires_at?: string | null
          id?: string
          integration_id?: string | null
          kind?: string
          need?: Json
          origin?: string | null
          requested_by?: string | null
          site_credential_id?: string | null
          status?: string
          username_hint?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credential_requests_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credential_requests_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credential_requests_site_credential_id_fkey"
            columns: ["site_credential_id"]
            isOneToOne: false
            referencedRelation: "site_credentials"
            referencedColumns: ["id"]
          },
        ]
      }
      credential_uses: {
        Row: {
          activity_space_id: string
          actor_id: string | null
          created_at: string
          credential_kind: string
          detail: string | null
          event: string
          id: string
          integration_id: string | null
          origin: string | null
          run_id: string | null
          site_credential_id: string | null
        }
        Insert: {
          activity_space_id: string
          actor_id?: string | null
          created_at?: string
          credential_kind: string
          detail?: string | null
          event: string
          id?: string
          integration_id?: string | null
          origin?: string | null
          run_id?: string | null
          site_credential_id?: string | null
        }
        Update: {
          activity_space_id?: string
          actor_id?: string | null
          created_at?: string
          credential_kind?: string
          detail?: string | null
          event?: string
          id?: string
          integration_id?: string | null
          origin?: string | null
          run_id?: string | null
          site_credential_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credential_uses_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credential_uses_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credential_uses_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credential_uses_site_credential_id_fkey"
            columns: ["site_credential_id"]
            isOneToOne: false
            referencedRelation: "site_credentials"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_column_placements: {
        Row: {
          column_id: string
          created_at: string | null
          id: string
          object_id: string | null
          order_index: number | null
          owner_user_id: string | null
        }
        Insert: {
          column_id: string
          created_at?: string | null
          id?: string
          object_id?: string | null
          order_index?: number | null
          owner_user_id?: string | null
        }
        Update: {
          column_id?: string
          created_at?: string | null
          id?: string
          object_id?: string | null
          order_index?: number | null
          owner_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_column_placements_column_id_fkey"
            columns: ["column_id"]
            isOneToOne: false
            referencedRelation: "custom_columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_column_placements_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_column_values: {
        Row: {
          column_id: string
          created_at: string | null
          element_id: string | null
          id: string
          object_id: string | null
          updated_at: string | null
          value: Json | null
        }
        Insert: {
          column_id: string
          created_at?: string | null
          element_id?: string | null
          id?: string
          object_id?: string | null
          updated_at?: string | null
          value?: Json | null
        }
        Update: {
          column_id?: string
          created_at?: string | null
          element_id?: string | null
          id?: string
          object_id?: string | null
          updated_at?: string | null
          value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_column_values_column_id_fkey"
            columns: ["column_id"]
            isOneToOne: false
            referencedRelation: "custom_columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_column_values_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_column_values_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      custom_columns: {
        Row: {
          activity_space_id: string | null
          column_type: string
          created_at: string | null
          domain_id: string | null
          id: string
          is_visible: boolean | null
          name: string
          object_id: string | null
          options: Json | null
          order_index: number | null
          owner_user_id: string | null
          updated_at: string | null
          width: number | null
        }
        Insert: {
          activity_space_id?: string | null
          column_type: string
          created_at?: string | null
          domain_id?: string | null
          id?: string
          is_visible?: boolean | null
          name: string
          object_id?: string | null
          options?: Json | null
          order_index?: number | null
          owner_user_id?: string | null
          updated_at?: string | null
          width?: number | null
        }
        Update: {
          activity_space_id?: string | null
          column_type?: string
          created_at?: string | null
          domain_id?: string | null
          id?: string
          is_visible?: boolean | null
          name?: string
          object_id?: string | null
          options?: Json | null
          order_index?: number | null
          owner_user_id?: string | null
          updated_at?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "custom_columns_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_columns_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_columns_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      deck_folders: {
        Row: {
          activity_space_id: string
          created_by: string | null
          id: string
          name: string
          position: number
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          created_by?: string | null
          id: string
          name: string
          position?: number
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          created_by?: string | null
          id?: string
          name?: string
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "deck_folders_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      decks: {
        Row: {
          activity_space_id: string
          artifact_folder_id: string | null
          chat: Json
          created_by: string | null
          deck: Json
          folder_id: string | null
          id: string
          mix: Json
          name: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          activity_space_id: string
          artifact_folder_id?: string | null
          chat?: Json
          created_by?: string | null
          deck: Json
          folder_id?: string | null
          id: string
          mix?: Json
          name: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          activity_space_id?: string
          artifact_folder_id?: string | null
          chat?: Json
          created_by?: string | null
          deck?: Json
          folder_id?: string | null
          id?: string
          mix?: Json
          name?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "decks_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decks_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "deck_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      definition_revision_candidates: {
        Row: {
          activity_space_id: string
          created_at: string
          definition_id: string
          id: string
          pairs: number
          rate: number
          reason: string
          sample_outcome_ids: string[]
          status: string
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          definition_id: string
          id?: string
          pairs: number
          rate: number
          reason: string
          sample_outcome_ids?: string[]
          status?: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          definition_id?: string
          id?: string
          pairs?: number
          rate?: number
          reason?: string
          sample_outcome_ids?: string[]
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "definition_revision_candidates_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "definition_revision_candidates_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      definitions: {
        Row: {
          activity_space_id: string
          body: string
          created_at: string
          created_by: string | null
          enabled: boolean
          id: string
          name: string
          promoted_from_draft_id: string | null
          source_id: string | null
          source_version: number | null
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          body: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          name: string
          promoted_from_draft_id?: string | null
          source_id?: string | null
          source_version?: number | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          body?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          name?: string
          promoted_from_draft_id?: string | null
          source_id?: string | null
          source_version?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "definitions_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      definition_tests: {
        Row: {
          activity_space_id: string
          captured_at: string
          captured_by: string | null
          definition_id: string
          expected: Json
          fixture: Json
          id: string
          last_body_hash: string | null
          last_result: Json | null
          last_run_at: string | null
          last_run_id: string | null
          name: string
          source_run_id: string | null
          source_run_label: string | null
          source_run_status: string | null
          tainted: boolean
        }
        Insert: {
          activity_space_id: string
          captured_at?: string
          captured_by?: string | null
          definition_id: string
          expected: Json
          fixture: Json
          id?: string
          last_body_hash?: string | null
          last_result?: Json | null
          last_run_at?: string | null
          last_run_id?: string | null
          name: string
          source_run_id?: string | null
          source_run_label?: string | null
          source_run_status?: string | null
          tainted?: boolean
        }
        Update: {
          activity_space_id?: string
          captured_at?: string
          captured_by?: string | null
          definition_id?: string
          expected?: Json
          fixture?: Json
          id?: string
          last_body_hash?: string | null
          last_result?: Json | null
          last_run_at?: string | null
          last_run_id?: string | null
          name?: string
          source_run_id?: string | null
          source_run_label?: string | null
          source_run_status?: string | null
          tainted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "definition_tests_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "definition_tests_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "definition_tests_source_run_id_fkey"
            columns: ["source_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "definition_tests_last_run_id_fkey"
            columns: ["last_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      deployment_grant_versions: {
        Row: {
          activity_space_id: string
          changed_by: string | null
          created_at: string
          deployment_id: string
          grants: Json
          version: number
        }
        Insert: {
          activity_space_id: string
          changed_by?: string | null
          created_at?: string
          deployment_id: string
          grants: Json
          version: number
        }
        Update: {
          activity_space_id?: string
          changed_by?: string | null
          created_at?: string
          deployment_id?: string
          grants?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "deployment_grant_versions_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "workflow_deployments"
            referencedColumns: ["id"]
          },
        ]
      }
      deployment_grants: {
        Row: {
          activity_space_id: string
          connector: string
          created_at: string
          created_by: string | null
          deployment_id: string
          operation: string
        }
        Insert: {
          activity_space_id: string
          connector: string
          created_at?: string
          created_by?: string | null
          deployment_id: string
          operation: string
        }
        Update: {
          activity_space_id?: string
          connector?: string
          created_at?: string
          created_by?: string | null
          deployment_id?: string
          operation?: string
        }
        Relationships: [
          {
            foreignKeyName: "deployment_grants_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "workflow_deployments"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_control: {
        Row: {
          activity_space_id: string | null
          id: number
          max_concurrent: number
          note: string | null
          paused: boolean
          updated_at: string
        }
        Insert: {
          activity_space_id?: string | null
          id?: number
          max_concurrent?: number
          note?: string | null
          paused?: boolean
          updated_at?: string
        }
        Update: {
          activity_space_id?: string | null
          id?: number
          max_concurrent?: number
          note?: string | null
          paused?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      dev_events: {
        Row: {
          consumed_at: string | null
          created_at: string
          id: string
          kind: string
          payload: Json | null
          ref: string | null
          source: string
          title: string
          url: string | null
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          id?: string
          kind: string
          payload?: Json | null
          ref?: string | null
          source: string
          title: string
          url?: string | null
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          id?: string
          kind?: string
          payload?: Json | null
          ref?: string | null
          source?: string
          title?: string
          url?: string | null
        }
        Relationships: []
      }
      domain_approaches: {
        Row: {
          assumptions: string
          created_at: string
          created_by: string
          domain_id: string
          expected_change: string
          hypothesis: string
          id: string
          measure_id: string | null
          plan_revision: number
          review_date: string | null
          review_trigger: string
          revision: number
          strategy_id: string
          title: string
          updated_at: string
        }
        Insert: {
          assumptions?: string
          created_at?: string
          created_by?: string
          domain_id: string
          expected_change: string
          hypothesis: string
          id?: string
          measure_id?: string | null
          plan_revision?: number
          review_date?: string | null
          review_trigger?: string
          revision?: number
          strategy_id: string
          title: string
          updated_at?: string
        }
        Update: {
          assumptions?: string
          created_at?: string
          created_by?: string
          domain_id?: string
          expected_change?: string
          hypothesis?: string
          id?: string
          measure_id?: string | null
          plan_revision?: number
          review_date?: string | null
          review_trigger?: string
          revision?: number
          strategy_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "domain_approaches_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "domain_approaches_measure_id_fkey"
            columns: ["measure_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "domain_approaches_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      domain_members: {
        Row: {
          created_at: string
          domain_id: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          domain_id: string
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          domain_id?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "domain_members_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
        ]
      }
      domains: {
        Row: {
          activity_space_id: string | null
          ai_config: Json | null
          color: string | null
          created_at: string
          description: string | null
          element_type_icons: Json
          element_types: Json
          icon: string | null
          id: string
          identifier: string | null
          label_colors: Json
          name: string
          note: string | null
          object_type_icons: Json
          object_types: string[]
          order_index: number | null
          phase_defaults: Json
          privacy: string | null
          risk_thresholds: Json
          updated_at: string
          user_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          ai_config?: Json | null
          color?: string | null
          created_at?: string
          description?: string | null
          element_type_icons?: Json
          element_types?: Json
          icon?: string | null
          id?: string
          identifier?: string | null
          label_colors?: Json
          name: string
          note?: string | null
          object_type_icons?: Json
          object_types?: string[]
          order_index?: number | null
          phase_defaults?: Json
          privacy?: string | null
          risk_thresholds?: Json
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          ai_config?: Json | null
          color?: string | null
          created_at?: string
          description?: string | null
          element_type_icons?: Json
          element_types?: Json
          icon?: string | null
          id?: string
          identifier?: string | null
          label_colors?: Json
          name?: string
          note?: string | null
          object_type_icons?: Json
          object_types?: string[]
          order_index?: number | null
          phase_defaults?: Json
          privacy?: string | null
          risk_thresholds?: Json
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "domains_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      element_activity: {
        Row: {
          actor_id: string | null
          author: string
          created_at: string
          detail: string
          element_id: string
          id: string
          kind: string
        }
        Insert: {
          actor_id?: string | null
          author?: string
          created_at?: string
          detail: string
          element_id: string
          id?: string
          kind: string
        }
        Update: {
          actor_id?: string | null
          author?: string
          created_at?: string
          detail?: string
          element_id?: string
          id?: string
          kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_activity_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      element_approvals: {
        Row: {
          approver_id: string | null
          approver_name: string | null
          decided_at: string
          element_id: string
          id: string
          note: string | null
          state: string
        }
        Insert: {
          approver_id?: string | null
          approver_name?: string | null
          decided_at?: string
          element_id: string
          id?: string
          note?: string | null
          state: string
        }
        Update: {
          approver_id?: string | null
          approver_name?: string | null
          decided_at?: string
          element_id?: string
          id?: string
          note?: string | null
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_approvals_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      element_assignees: {
        Row: {
          assigned_at: string | null
          element_id: string
          id: string
          role: string | null
          worker_id: string
        }
        Insert: {
          assigned_at?: string | null
          element_id: string
          id?: string
          role?: string | null
          worker_id: string
        }
        Update: {
          assigned_at?: string | null
          element_id?: string
          id?: string
          role?: string | null
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_assignees_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_assignees_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      element_check_ins: {
        Row: {
          author_id: string
          comment_content: string
          comment_id: string
          created_at: string
          element_id: string
          expected_updated_at: string | null
          note: string
          patch: Json
          request_id: string
          result_updated_at: string
          transaction_id: unknown
        }
        Insert: {
          author_id: string
          comment_content: string
          comment_id: string
          created_at?: string
          element_id: string
          expected_updated_at?: string | null
          note: string
          patch: Json
          request_id: string
          result_updated_at: string
          transaction_id?: unknown
        }
        Update: {
          author_id?: string
          comment_content?: string
          comment_id?: string
          created_at?: string
          element_id?: string
          expected_updated_at?: string | null
          note?: string
          patch?: Json
          request_id?: string
          result_updated_at?: string
          transaction_id?: unknown
        }
        Relationships: [
          {
            foreignKeyName: "element_check_ins_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      element_comments: {
        Row: {
          author_id: string | null
          author_kind: string
          author_name: string | null
          content: string
          created_at: string
          element_id: string
          holder: string | null
          id: string
          is_pinned: boolean
          mentions: string[]
          parent_id: string | null
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content: string
          created_at?: string
          element_id: string
          holder?: string | null
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content?: string
          created_at?: string
          element_id?: string
          holder?: string | null
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_comments_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "element_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      element_deletions: {
        Row: {
          deleted_at: string
          deleted_by: string | null
          deleted_by_name: string | null
          display_id: string | null
          element_id: string
          id: string
          object_id: string | null
          owner_id: string | null
          snapshot: Json
          title: string
        }
        Insert: {
          deleted_at?: string
          deleted_by?: string | null
          deleted_by_name?: string | null
          display_id?: string | null
          element_id: string
          id?: string
          object_id?: string | null
          owner_id?: string | null
          snapshot: Json
          title: string
        }
        Update: {
          deleted_at?: string
          deleted_by?: string | null
          deleted_by_name?: string | null
          display_id?: string | null
          element_id?: string
          id?: string
          object_id?: string | null
          owner_id?: string | null
          snapshot?: Json
          title?: string
        }
        Relationships: []
      }
      element_edges: {
        Row: {
          attributes: Json | null
          created_at: string | null
          created_by: string | null
          edge_type: string
          from_element: string
          id: string
          to_element: string
        }
        Insert: {
          attributes?: Json | null
          created_at?: string | null
          created_by?: string | null
          edge_type: string
          from_element: string
          id?: string
          to_element: string
        }
        Update: {
          attributes?: Json | null
          created_at?: string | null
          created_by?: string | null
          edge_type?: string
          from_element?: string
          id?: string
          to_element?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_edges_from_element_fkey"
            columns: ["from_element"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_edges_to_element_fkey"
            columns: ["to_element"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
        ]
      }
      element_objects: {
        Row: {
          created_at: string | null
          element_id: string
          id: string
          is_primary: boolean | null
          object_id: string
          order_index: number | null
        }
        Insert: {
          created_at?: string | null
          element_id: string
          id?: string
          is_primary?: boolean | null
          object_id: string
          order_index?: number | null
        }
        Update: {
          created_at?: string | null
          element_id?: string
          id?: string
          is_primary?: boolean | null
          object_id?: string
          order_index?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "element_objects_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_objects_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      element_reactions: {
        Row: {
          comment_id: string | null
          created_at: string
          domain_id: string | null
          element_id: string | null
          emoji: string
          id: string
          object_id: string | null
          strategy_id: string | null
          user_id: string
          vision_id: string | null
        }
        Insert: {
          comment_id?: string | null
          created_at?: string
          domain_id?: string | null
          element_id?: string | null
          emoji: string
          id?: string
          object_id?: string | null
          strategy_id?: string | null
          user_id: string
          vision_id?: string | null
        }
        Update: {
          comment_id?: string | null
          created_at?: string
          domain_id?: string | null
          element_id?: string | null
          emoji?: string
          id?: string
          object_id?: string | null
          strategy_id?: string | null
          user_id?: string
          vision_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "element_reactions_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_reactions_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "element_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_reactions_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_reactions_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      element_templates: {
        Row: {
          activity_space_id: string | null
          assignee_worker_ids: Json
          created_at: string
          description: string | null
          domain_id: string | null
          estimated_hours: number | null
          id: string
          labels: Json
          name: string
          order_index: number
          priority: string | null
          status: string | null
          type: string | null
          updated_at: string
        }
        Insert: {
          activity_space_id?: string | null
          assignee_worker_ids?: Json
          created_at?: string
          description?: string | null
          domain_id?: string | null
          estimated_hours?: number | null
          id?: string
          labels?: Json
          name: string
          order_index?: number
          priority?: string | null
          status?: string | null
          type?: string | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string | null
          assignee_worker_ids?: Json
          created_at?: string
          description?: string | null
          domain_id?: string | null
          estimated_hours?: number | null
          id?: string
          labels?: Json
          name?: string
          order_index?: number
          priority?: string | null
          status?: string | null
          type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "element_templates_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "element_templates_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
        ]
      }
      elements: {
        Row: {
          action: string | null
          icon: string | null
          actual_hours: number | null
          ai_weight: string | null
          approval_state: string | null
          branch: string | null
          carried_over_count: number
          claim_expires_at: string | null
          claimed_by: string | null
          color: string | null
          created_at: string | null
          definition_id: string | null
          description: string | null
          direction: Json | null
          display_id: string | null
          due_date: string | null
          due_time: string | null
          estimated_hours: number | null
          id: string
          is_approval: boolean
          labels: Json
          note_id: string | null
          object_id: string | null
          order_index: number | null
          owner_id: string | null
          parent_id: string | null
          phase_id: string | null
          priority: string | null
          progress: number | null
          seq_number: number | null
          start_date: string | null
          start_time: string | null
          status: string | null
          status_id: string | null
          title: string
          type: string | null
          updated_at: string | null
        }
        Insert: {
          action?: string | null
          icon?: string | null
          actual_hours?: number | null
          ai_weight?: string | null
          approval_state?: string | null
          branch?: string | null
          carried_over_count?: number
          claim_expires_at?: string | null
          claimed_by?: string | null
          color?: string | null
          created_at?: string | null
          definition_id?: string | null
          description?: string | null
          direction?: Json | null
          display_id?: string | null
          due_date?: string | null
          due_time?: string | null
          estimated_hours?: number | null
          id?: string
          is_approval?: boolean
          labels?: Json
          note_id?: string | null
          object_id?: string | null
          order_index?: number | null
          owner_id?: string | null
          parent_id?: string | null
          phase_id?: string | null
          priority?: string | null
          progress?: number | null
          seq_number?: number | null
          start_date?: string | null
          start_time?: string | null
          status?: string | null
          status_id?: string | null
          title: string
          type?: string | null
          updated_at?: string | null
        }
        Update: {
          action?: string | null
          icon?: string | null
          actual_hours?: number | null
          ai_weight?: string | null
          approval_state?: string | null
          branch?: string | null
          carried_over_count?: number
          claim_expires_at?: string | null
          claimed_by?: string | null
          color?: string | null
          created_at?: string | null
          definition_id?: string | null
          description?: string | null
          direction?: Json | null
          display_id?: string | null
          due_date?: string | null
          due_time?: string | null
          estimated_hours?: number | null
          id?: string
          is_approval?: boolean
          labels?: Json
          note_id?: string | null
          object_id?: string | null
          order_index?: number | null
          owner_id?: string | null
          parent_id?: string | null
          phase_id?: string | null
          priority?: string | null
          progress?: number | null
          seq_number?: number | null
          start_date?: string | null
          start_time?: string | null
          status?: string | null
          status_id?: string | null
          title?: string
          type?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "elements_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "elements_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "elements_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "elements_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "elements_phase_id_fkey"
            columns: ["phase_id"]
            isOneToOne: false
            referencedRelation: "phases"
            referencedColumns: ["id"]
          },
        ]
      }
      folders: {
        Row: {
          activity_space_id: string
          app: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          domain_id: string | null
          id: string
          is_root: boolean
          name: string
          object_id: string | null
          owner_id: string | null
          parent_id: string | null
          position: number
          scope: string
        }
        Insert: {
          activity_space_id: string
          app?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          domain_id?: string | null
          id?: string
          is_root?: boolean
          name: string
          object_id?: string | null
          owner_id?: string | null
          parent_id?: string | null
          position?: number
          scope?: string
        }
        Update: {
          activity_space_id?: string
          app?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          domain_id?: string | null
          id?: string
          is_root?: boolean
          name?: string
          object_id?: string | null
          owner_id?: string | null
          parent_id?: string | null
          position?: number
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "folders_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "folders_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
        ]
      }
      home_pins: {
        Row: {
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          position: number
          user_id: string
        }
        Insert: {
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          position?: number
          user_id?: string
        }
        Update: {
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          position?: number
          user_id?: string
        }
        Relationships: []
      }
      integration_oauth_states: {
        Row: {
          binding_hash: string | null
          browser_nonce_hash: string | null
          code_verifier: string
          completion_expires_at: string | null
          completion_hash: string | null
          created_at: string
          expires_at: string
          id: string
          integration_id: string
          pending_account: string | null
          return_origin: string | null
          state_hash: string | null
          ticket_expires_at: string
          ticket_hash: string | null
          user_id: string
        }
        Insert: {
          binding_hash?: string | null
          browser_nonce_hash?: string | null
          code_verifier: string
          completion_expires_at?: string | null
          completion_hash?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          integration_id: string
          pending_account?: string | null
          return_origin?: string | null
          state_hash?: string | null
          ticket_expires_at?: string
          ticket_hash?: string | null
          user_id: string
        }
        Update: {
          binding_hash?: string | null
          browser_nonce_hash?: string | null
          code_verifier?: string
          completion_expires_at?: string | null
          completion_hash?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          integration_id?: string
          pending_account?: string | null
          return_origin?: string | null
          state_hash?: string | null
          ticket_expires_at?: string
          ticket_hash?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_oauth_states_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_drafts: {
        Row: {
          activated_hash: string | null
          activated_integration_id: string | null
          activated_permission_hash: string | null
          activated_structure_hash: string | null
          activity_space_id: string
          auth_header: string | null
          auth_type: string | null
          awaiting_question: string | null
          change_events: Json
          created_at: string
          created_by: string | null
          decided_at: string | null
          decided_by: string | null
          draft_run_id: string | null
          dropped_commands: Json
          endpoint: string | null
          expires_at: string | null
          failure_class: string | null
          guide: string | null
          id: string
          kind: string
          manifest: Json | null
          materialized_integration_id: string | null
          name: string
          name_key: string
          oauth_config: Json | null
          request_context: Json
          required_commands: Json
          sources: Json
          status: string
          target_integration_id: string | null
          test_inputs: Json
          test_results: Json | null
          tested_content: Json | null
          tested_hash: string | null
          tested_permission_hash: string | null
          tested_structure_hash: string | null
          updated_at: string
        }
        Insert: {
          activated_hash?: string | null
          activated_integration_id?: string | null
          activated_permission_hash?: string | null
          activated_structure_hash?: string | null
          activity_space_id: string
          auth_header?: string | null
          auth_type?: string | null
          awaiting_question?: string | null
          change_events?: Json
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          draft_run_id?: string | null
          dropped_commands?: Json
          endpoint?: string | null
          expires_at?: string | null
          failure_class?: string | null
          guide?: string | null
          id?: string
          kind?: string
          manifest?: Json | null
          materialized_integration_id?: string | null
          name: string
          name_key: string
          oauth_config?: Json | null
          request_context?: Json
          required_commands?: Json
          sources?: Json
          status?: string
          target_integration_id?: string | null
          test_inputs?: Json
          test_results?: Json | null
          tested_content?: Json | null
          tested_hash?: string | null
          tested_permission_hash?: string | null
          tested_structure_hash?: string | null
          updated_at?: string
        }
        Update: {
          activated_hash?: string | null
          activated_integration_id?: string | null
          activated_permission_hash?: string | null
          activated_structure_hash?: string | null
          activity_space_id?: string
          auth_header?: string | null
          auth_type?: string | null
          awaiting_question?: string | null
          change_events?: Json
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          draft_run_id?: string | null
          dropped_commands?: Json
          endpoint?: string | null
          expires_at?: string | null
          failure_class?: string | null
          guide?: string | null
          id?: string
          kind?: string
          manifest?: Json | null
          materialized_integration_id?: string | null
          name?: string
          name_key?: string
          oauth_config?: Json | null
          request_context?: Json
          required_commands?: Json
          sources?: Json
          status?: string
          target_integration_id?: string | null
          test_inputs?: Json
          test_results?: Json | null
          tested_content?: Json | null
          tested_hash?: string | null
          tested_permission_hash?: string | null
          tested_structure_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_drafts_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_drafts_materialized_integration_id_fkey"
            columns: ["materialized_integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_drafts_target_integration_id_fkey"
            columns: ["target_integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_drafts_activated_integration_id_fkey"
            columns: ["activated_integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          activity_space_id: string
          auth_header: string | null
          auth_type: string
          created_at: string
          created_by: string | null
          delegation: string
          description: string | null
          enabled: boolean
          endpoint: string
          external_account: string | null
          guide: string | null
          icon: string | null
          id: string
          kind: string
          last_test: Json | null
          manifest: Json | null
          name: string
          oauth_client_secret_id: string | null
          oauth_config: Json | null
          preset: string | null
          secret_id: string | null
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          auth_header?: string | null
          auth_type?: string
          created_at?: string
          created_by?: string | null
          delegation?: string
          description?: string | null
          enabled?: boolean
          endpoint: string
          external_account?: string | null
          guide?: string | null
          icon?: string | null
          id?: string
          kind: string
          last_test?: Json | null
          manifest?: Json | null
          name: string
          oauth_client_secret_id?: string | null
          oauth_config?: Json | null
          preset?: string | null
          secret_id?: string | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          auth_header?: string | null
          auth_type?: string
          created_at?: string
          created_by?: string | null
          delegation?: string
          description?: string | null
          enabled?: boolean
          endpoint?: string
          external_account?: string | null
          guide?: string | null
          icon?: string | null
          id?: string
          kind?: string
          last_test?: Json | null
          manifest?: Json | null
          name?: string
          oauth_client_secret_id?: string | null
          oauth_config?: Json | null
          preset?: string | null
          secret_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integrations_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_alignments: {
        Row: {
          body: string | null
          detected_at: string
          id: string
          intent_id: string
          involves_intent_ids: string[]
          kind: string
          metadata: Json | null
          resolved_at: string | null
          severity: string
          title: string
        }
        Insert: {
          body?: string | null
          detected_at?: string
          id?: string
          intent_id: string
          involves_intent_ids?: string[]
          kind: string
          metadata?: Json | null
          resolved_at?: string | null
          severity?: string
          title: string
        }
        Update: {
          body?: string | null
          detected_at?: string
          id?: string
          intent_id?: string
          involves_intent_ids?: string[]
          kind?: string
          metadata?: Json | null
          resolved_at?: string | null
          severity?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_alignments_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_audits: {
        Row: {
          authentic_count: number
          delta_30d: number | null
          id: string
          indeterminate_count: number
          intent_id: string
          llm_note: string | null
          ran_at: string
          score: number
          suspected_count: number
          total_elements: number
        }
        Insert: {
          authentic_count?: number
          delta_30d?: number | null
          id?: string
          indeterminate_count?: number
          intent_id: string
          llm_note?: string | null
          ran_at?: string
          score: number
          suspected_count?: number
          total_elements?: number
        }
        Update: {
          authentic_count?: number
          delta_30d?: number | null
          id?: string
          indeterminate_count?: number
          intent_id?: string
          llm_note?: string | null
          ran_at?: string
          score?: number
          suspected_count?: number
          total_elements?: number
        }
        Relationships: [
          {
            foreignKeyName: "intent_audits_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_bindings: {
        Row: {
          created_at: string
          id: string
          intent_id: string
          note: string | null
          relationship_type: string
          target_id: string
          target_type: string
        }
        Insert: {
          created_at?: string
          id?: string
          intent_id: string
          note?: string | null
          relationship_type: string
          target_id: string
          target_type: string
        }
        Update: {
          created_at?: string
          id?: string
          intent_id?: string
          note?: string | null
          relationship_type?: string
          target_id?: string
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_bindings_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_escalations: {
        Row: {
          collected_context: string | null
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          decision_owner_name: string | null
          decision_owner_role: string | null
          flagged_assumptions: string[]
          id: string
          intent_id: string
          status: string
          trigger_kind: string
          trigger_summary: string
          triggered_at: string
        }
        Insert: {
          collected_context?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_owner_name?: string | null
          decision_owner_role?: string | null
          flagged_assumptions?: string[]
          id?: string
          intent_id: string
          status?: string
          trigger_kind: string
          trigger_summary: string
          triggered_at?: string
        }
        Update: {
          collected_context?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_owner_name?: string | null
          decision_owner_role?: string | null
          flagged_assumptions?: string[]
          id?: string
          intent_id?: string
          status?: string
          trigger_kind?: string
          trigger_summary?: string
          triggered_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_escalations_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_lineage: {
        Row: {
          action_kind: string
          actor_name: string
          actor_role: string | null
          body: string
          created_at: string
          created_by: string | null
          id: string
          intent_id: string
          occurred_at: string
        }
        Insert: {
          action_kind: string
          actor_name: string
          actor_role?: string | null
          body: string
          created_at?: string
          created_by?: string | null
          id?: string
          intent_id: string
          occurred_at: string
        }
        Update: {
          action_kind?: string
          actor_name?: string
          actor_role?: string | null
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          intent_id?: string
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_lineage_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_measure_readings: {
        Row: {
          direction: string | null
          id: string
          intent_id: string
          measured_at: string | null
          previous_value: number | null
          recorded_at: string
          recorded_by: string | null
          recorded_by_name: string | null
          source: string
          target_value: number | null
          unit: string | null
          value: number | null
        }
        Insert: {
          direction?: string | null
          id?: string
          intent_id: string
          measured_at?: string | null
          previous_value?: number | null
          recorded_at?: string
          recorded_by?: string | null
          recorded_by_name?: string | null
          source?: string
          target_value?: number | null
          unit?: string | null
          value?: number | null
        }
        Update: {
          direction?: string | null
          id?: string
          intent_id?: string
          measured_at?: string | null
          previous_value?: number | null
          recorded_at?: string
          recorded_by?: string | null
          recorded_by_name?: string | null
          source?: string
          target_value?: number | null
          unit?: string | null
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "intent_measure_readings_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_next_actions: {
        Row: {
          converted_element_id: string | null
          generated_at: string
          hypothesis: string | null
          id: string
          intent_id: string
          label: string
          order_index: number
          status: string
          title: string
        }
        Insert: {
          converted_element_id?: string | null
          generated_at?: string
          hypothesis?: string | null
          id?: string
          intent_id: string
          label: string
          order_index?: number
          status?: string
          title: string
        }
        Update: {
          converted_element_id?: string | null
          generated_at?: string
          hypothesis?: string | null
          id?: string
          intent_id?: string
          label?: string
          order_index?: number
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_next_actions_converted_element_id_fkey"
            columns: ["converted_element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "intent_next_actions_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_predictions: {
        Row: {
          archived_at: string | null
          id: string
          intent_id: string
          official_report: number | null
          probability: number
          role_group: string | null
          voted_at: string
          voter_hash: string
        }
        Insert: {
          archived_at?: string | null
          id?: string
          intent_id: string
          official_report?: number | null
          probability: number
          role_group?: string | null
          voted_at?: string
          voter_hash: string
        }
        Update: {
          archived_at?: string | null
          id?: string
          intent_id?: string
          official_report?: number | null
          probability?: number
          role_group?: string | null
          voted_at?: string
          voter_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "intent_predictions_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intent_resources: {
        Row: {
          actual_share: number | null
          allocated_headcount: number | null
          breakdown: Json | null
          captured_at: string
          declared_share: number | null
          id: string
          intent_id: string
          note: string | null
          total_headcount: number | null
        }
        Insert: {
          actual_share?: number | null
          allocated_headcount?: number | null
          breakdown?: Json | null
          captured_at?: string
          declared_share?: number | null
          id?: string
          intent_id: string
          note?: string | null
          total_headcount?: number | null
        }
        Update: {
          actual_share?: number | null
          allocated_headcount?: number | null
          breakdown?: Json | null
          captured_at?: string
          declared_share?: number | null
          id?: string
          intent_id?: string
          note?: string | null
          total_headcount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "intent_resources_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      intents: {
        Row: {
          abandoned: string | null
          actual_value: number | null
          captured_dimensions: string[]
          created_at: string
          created_by: string
          decided_at: string | null
          decided_by_name: string | null
          decided_by_role: string | null
          direction: string | null
          horizon: string | null
          id: string
          kind: string
          measured_at: string | null
          order_index: number
          parent_intent_id: string | null
          slug: string | null
          status: string
          strategy_id: string
          subtitle: string | null
          superseded_by_intent_id: string | null
          verdict: string | null
          target_value: number | null
          title: string
          uncaptured_dimensions: string[]
          unit: string | null
          updated_at: string
        }
        Insert: {
          abandoned?: string | null
          actual_value?: number | null
          captured_dimensions?: string[]
          created_at?: string
          created_by?: string
          decided_at?: string | null
          decided_by_name?: string | null
          decided_by_role?: string | null
          direction?: string | null
          horizon?: string | null
          id?: string
          kind?: string
          measured_at?: string | null
          order_index?: number
          parent_intent_id?: string | null
          slug?: string | null
          status?: string
          strategy_id: string
          subtitle?: string | null
          superseded_by_intent_id?: string | null
          verdict?: string | null
          target_value?: number | null
          title: string
          uncaptured_dimensions?: string[]
          unit?: string | null
          updated_at?: string
        }
        Update: {
          abandoned?: string | null
          actual_value?: number | null
          captured_dimensions?: string[]
          created_at?: string
          created_by?: string
          decided_at?: string | null
          decided_by_name?: string | null
          decided_by_role?: string | null
          direction?: string | null
          horizon?: string | null
          id?: string
          kind?: string
          measured_at?: string | null
          order_index?: number
          parent_intent_id?: string | null
          slug?: string | null
          status?: string
          strategy_id?: string
          subtitle?: string | null
          superseded_by_intent_id?: string | null
          verdict?: string | null
          target_value?: number | null
          title?: string
          uncaptured_dimensions?: string[]
          unit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "intents_parent_intent_id_fkey"
            columns: ["parent_intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "intents_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "intents_superseded_by_intent_id_fkey"
            columns: ["superseded_by_intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_invitations: {
        Row: {
          activity_space_id: string | null
          created_at: string
          domain_id: string | null
          id: string
          invited_by: string | null
          invitee_id: string
          inviter_name: string | null
          object_id: string | null
          responded_at: string | null
          role: string
          scope_name: string
          status: string
        }
        Insert: {
          activity_space_id?: string | null
          created_at?: string
          domain_id?: string | null
          id?: string
          invited_by?: string | null
          invitee_id: string
          inviter_name?: string | null
          object_id?: string | null
          responded_at?: string | null
          role?: string
          scope_name: string
          status?: string
        }
        Update: {
          activity_space_id?: string | null
          created_at?: string
          domain_id?: string | null
          id?: string
          invited_by?: string | null
          invitee_id?: string
          inviter_name?: string | null
          object_id?: string | null
          responded_at?: string | null
          role?: string
          scope_name?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_invitations_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_invitations_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_invitations_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      memories: {
        Row: {
          activity_space_id: string | null
          body: string
          created_at: string
          created_by: string | null
          domain_id: string | null
          edited_by: string | null
          element_id: string | null
          expires_at: string | null
          fingerprint: string | null
          gist: string
          id: string
          integration_name: string | null
          kind: string
          last_used_at: string | null
          layer: string
          origin: string
          pinned: boolean
          promotion_offered_at: string | null
          scope: string
          search_text: string
          source_run_id: string | null
          source_session_id: string | null
          status: string
          strategy_id: string | null
          supersedes_id: string | null
          title: string
          topic_key: string | null
          updated_at: string
          use_count: number
          user_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          body?: string
          created_at?: string
          created_by?: string | null
          domain_id?: string | null
          edited_by?: string | null
          element_id?: string | null
          expires_at?: string | null
          fingerprint?: string | null
          gist?: string
          id?: string
          integration_name?: string | null
          kind?: string
          last_used_at?: string | null
          layer?: string
          origin?: string
          pinned?: boolean
          promotion_offered_at?: string | null
          scope: string
          source_run_id?: string | null
          source_session_id?: string | null
          status?: string
          strategy_id?: string | null
          supersedes_id?: string | null
          title: string
          topic_key?: string | null
          updated_at?: string
          use_count?: number
          user_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          body?: string
          created_at?: string
          created_by?: string | null
          domain_id?: string | null
          edited_by?: string | null
          element_id?: string | null
          expires_at?: string | null
          fingerprint?: string | null
          gist?: string
          id?: string
          integration_name?: string | null
          kind?: string
          last_used_at?: string | null
          layer?: string
          origin?: string
          pinned?: boolean
          promotion_offered_at?: string | null
          scope?: string
          source_run_id?: string | null
          source_session_id?: string | null
          status?: string
          strategy_id?: string | null
          supersedes_id?: string | null
          title?: string
          topic_key?: string | null
          updated_at?: string
          use_count?: number
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "memories_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memories_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "memories"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_uses: {
        Row: {
          created_at: string
          id: string
          memory_id: string
          run_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          memory_id: string
          run_id: string
        }
        Update: {
          created_at?: string
          id?: string
          memory_id?: string
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_uses_memory_id_fkey"
            columns: ["memory_id"]
            isOneToOne: false
            referencedRelation: "memories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memory_uses_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      note_contents: {
        Row: {
          html: string | null
          note_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          html?: string | null
          note_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          html?: string | null
          note_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "note_contents_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: true
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          color: string | null
          created_at: string
          created_by: string
          folder_id: string | null
          icon: string | null
          id: string
          linked_object_id: string | null
          name: string
          order_index: number | null
          parent_id: string | null
          type: string
          updated_at: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          created_by?: string
          folder_id?: string | null
          icon?: string | null
          id?: string
          linked_object_id?: string | null
          name?: string
          order_index?: number | null
          parent_id?: string | null
          type: string
          updated_at?: string
        }
        Update: {
          color?: string | null
          created_at?: string
          created_by?: string
          folder_id?: string | null
          icon?: string | null
          id?: string
          linked_object_id?: string | null
          name?: string
          order_index?: number | null
          parent_id?: string | null
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_linked_object_id_fkey"
            columns: ["linked_object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_email_preferences: {
        Row: {
          enabled: boolean
          kind: string
          updated_at: string
          user_id: string
        }
        Insert: {
          enabled: boolean
          kind: string
          updated_at?: string
          user_id: string
        }
        Update: {
          enabled?: boolean
          kind?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          created_at: string
          kind: string
          user_id: string
        }
        Insert: {
          created_at?: string
          kind: string
          user_id: string
        }
        Update: {
          created_at?: string
          kind?: string
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor_id: string | null
          actor_name: string | null
          agent_action_id: string | null
          agent_run_id: string | null
          body: string | null
          comment_id: string | null
          created_at: string
          element_id: string | null
          id: string
          intent_id: string | null
          invitation_id: string | null
          integration_draft_id: string | null
          is_archived: boolean
          is_read: boolean
          kind: string
          object_id: string | null
          promotion_draft_id: string | null
          definition_test_id: string | null
          question_ticket_id: string | null
          recipient_id: string
          strategy_comment_id: string | null
          strategy_id: string | null
          sustainment_norm_proposal_id: string | null
          sustainment_record_id: string | null
          title: string
          workflow_approval_id: string | null
        }
        Insert: {
          actor_id?: string | null
          actor_name?: string | null
          agent_action_id?: string | null
          agent_run_id?: string | null
          body?: string | null
          comment_id?: string | null
          created_at?: string
          element_id?: string | null
          id?: string
          intent_id?: string | null
          invitation_id?: string | null
          integration_draft_id?: string | null
          is_archived?: boolean
          is_read?: boolean
          kind: string
          object_id?: string | null
          promotion_draft_id?: string | null
          definition_test_id?: string | null
          question_ticket_id?: string | null
          recipient_id: string
          strategy_comment_id?: string | null
          strategy_id?: string | null
          sustainment_norm_proposal_id?: string | null
          sustainment_record_id?: string | null
          title: string
          workflow_approval_id?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_name?: string | null
          agent_action_id?: string | null
          agent_run_id?: string | null
          body?: string | null
          comment_id?: string | null
          created_at?: string
          element_id?: string | null
          id?: string
          intent_id?: string | null
          invitation_id?: string | null
          integration_draft_id?: string | null
          is_archived?: boolean
          is_read?: boolean
          kind?: string
          object_id?: string | null
          promotion_draft_id?: string | null
          definition_test_id?: string | null
          question_ticket_id?: string | null
          recipient_id?: string
          strategy_comment_id?: string | null
          strategy_id?: string | null
          sustainment_norm_proposal_id?: string | null
          sustainment_record_id?: string | null
          title?: string
          workflow_approval_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "element_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_intent_id_fkey"
            columns: ["intent_id"]
            isOneToOne: false
            referencedRelation: "intents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_invitation_id_fkey"
            columns: ["invitation_id"]
            isOneToOne: false
            referencedRelation: "membership_invitations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_strategy_comment_id_fkey"
            columns: ["strategy_comment_id"]
            isOneToOne: false
            referencedRelation: "strategy_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_workflow_approval_id_fkey"
            columns: ["workflow_approval_id"]
            isOneToOne: false
            referencedRelation: "workflow_approvals"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_client_access: {
        Row: {
          access: string
          client_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          access?: string
          client_id: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          access?: string
          client_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      object_comments: {
        Row: {
          author_id: string | null
          author_kind: string
          author_name: string | null
          content: string
          created_at: string
          id: string
          is_pinned: boolean
          mentions: string[]
          parent_id: string | null
          object_id: string
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content: string
          created_at?: string
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          object_id: string
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content?: string
          created_at?: string
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          object_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "object_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_comments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      object_domains: {
        Row: {
          domain_id: string
          is_primary: boolean
          object_id: string
          order_index: number | null
        }
        Insert: {
          domain_id: string
          is_primary?: boolean
          object_id: string
          order_index?: number | null
        }
        Update: {
          domain_id?: string
          is_primary?: boolean
          object_id?: string
          order_index?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "object_domains_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_domains_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      object_members: {
        Row: {
          created_at: string
          id: string
          object_id: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          object_id: string
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          object_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_members_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      canvas_skills: {
        Row: {
          activity_space_id: string
          body: string
          created_at: string
          created_by: string | null
          id: string
          kind: string
          name: string
          url: string | null
        }
        Insert: {
          activity_space_id: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          name: string
          url?: string | null
        }
        Update: {
          activity_space_id?: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          name?: string
          url?: string | null
        }
        Relationships: []
      }
      object_dependencies: {
        Row: {
          blocked_object_id: string
          blocker_object_id: string
          created_at: string
          created_by: string | null
          id: string
          kind: string
        }
        Insert: {
          blocked_object_id: string
          blocker_object_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
        }
        Update: {
          blocked_object_id?: string
          blocker_object_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_dependencies_blocked_object_id_fkey"
            columns: ["blocked_object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_dependencies_blocker_object_id_fkey"
            columns: ["blocker_object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      object_milestones: {
        Row: {
          created_at: string
          date: string
          id: string
          label: string | null
          object_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          date: string
          id?: string
          label?: string | null
          object_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          date?: string
          id?: string
          label?: string | null
          object_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "object_milestones_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      object_tabs: {
        Row: {
          content: Json | null
          created_at: string | null
          id: string
          is_pinned: boolean | null
          note_id: string | null
          object_id: string
          order_index: number
          tab_type: string
          title: string
          updated_at: string | null
        }
        Insert: {
          content?: Json | null
          created_at?: string | null
          id?: string
          is_pinned?: boolean | null
          note_id?: string | null
          object_id: string
          order_index?: number
          tab_type: string
          title: string
          updated_at?: string | null
        }
        Update: {
          content?: Json | null
          created_at?: string | null
          id?: string
          is_pinned?: boolean | null
          note_id?: string | null
          object_id?: string
          order_index?: number
          tab_type?: string
          title?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "object_tabs_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "object_tabs_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      objects: {
        Row: {
          activity_space_id: string | null
          icon: string | null
          archived_at: string | null
          archived_by: string | null
          color: string | null
          created_at: string | null
          description: string | null
          display_id: string | null
          domain_id: string | null
          due_date: string | null
          id: string
          lead_id: string | null
          name: string
          note_id: string | null
          order_index: number | null
          phase_id: string | null
          prefix: string | null
          start_date: string | null
          system_id: string | null
          type: string | null
          updated_at: string | null
          user_id: string | null
          work_stage: string
          work_status_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          icon?: string | null
          archived_at?: string | null
          archived_by?: string | null
          color?: string | null
          created_at?: string | null
          description?: string | null
          display_id?: string | null
          domain_id?: string | null
          due_date?: string | null
          id?: string
          lead_id?: string | null
          name: string
          note_id?: string | null
          order_index?: number | null
          phase_id?: string | null
          prefix?: string | null
          start_date?: string | null
          system_id?: string | null
          type?: string | null
          updated_at?: string | null
          user_id?: string | null
          work_stage?: string
          work_status_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          icon?: string | null
          archived_at?: string | null
          archived_by?: string | null
          color?: string | null
          created_at?: string | null
          description?: string | null
          display_id?: string | null
          domain_id?: string | null
          due_date?: string | null
          id?: string
          lead_id?: string | null
          name?: string
          note_id?: string | null
          order_index?: number | null
          phase_id?: string | null
          prefix?: string | null
          start_date?: string | null
          system_id?: string | null
          type?: string | null
          updated_at?: string | null
          user_id?: string | null
          work_stage?: string
          work_status_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "objects_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "objects_phase_id_fkey"
            columns: ["phase_id"]
            isOneToOne: false
            referencedRelation: "phases"
            referencedColumns: ["id"]
          },
        ]
      }
      org_unit_members: {
        Row: {
          created_at: string
          unit_id: string
          worker_id: string
        }
        Insert: {
          created_at?: string
          unit_id: string
          worker_id: string
        }
        Update: {
          created_at?: string
          unit_id?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_unit_members_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "org_unit_members_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      org_units: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          id: string
          lead_worker_id: string | null
          name: string
          parent_id: string | null
          position: number
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          lead_worker_id?: string | null
          name: string
          parent_id?: string | null
          position?: number
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          lead_worker_id?: string | null
          name?: string
          parent_id?: string | null
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "org_units_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "org_units_lead_worker_id_fkey"
            columns: ["lead_worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "org_units_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "org_units"
            referencedColumns: ["id"]
          },
        ]
      }
      personal_access_tokens: {
        Row: {
          access: string
          created_at: string
          expires_at: string | null
          id: string
          last_used_at: string | null
          last_used_client: string | null
          name: string
          revoked_at: string | null
          token_hash: string
          token_prefix: string
          user_id: string
        }
        Insert: {
          access?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          last_used_at?: string | null
          last_used_client?: string | null
          name: string
          revoked_at?: string | null
          token_hash: string
          token_prefix: string
          user_id?: string
        }
        Update: {
          access?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          last_used_at?: string | null
          last_used_client?: string | null
          name?: string
          revoked_at?: string | null
          token_hash?: string
          token_prefix?: string
          user_id?: string
        }
        Relationships: []
      }
      phases: {
        Row: {
          closed_at: string | null
          closing_note: string | null
          created_at: string
          domain_id: string
          end_date: string | null
          id: string
          name: string
          order_index: number | null
          start_date: string | null
          status: string
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          closing_note?: string | null
          created_at?: string
          domain_id: string
          end_date?: string | null
          id?: string
          name: string
          order_index?: number | null
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closing_note?: string | null
          created_at?: string
          domain_id?: string
          end_date?: string | null
          id?: string
          name?: string
          order_index?: number | null
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "phases_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
        ]
      }
      planning_constraints: {
        Row: {
          activated_at: string
          activated_by: string
          activity_space_id: string
          baseline_outcomes: number
          baseline_rate: number
          baseline_with: number
          constraint_text: string
          created_at: string
          derived_from: string
          draft_id: string
          effect: Json
          effect_status: string
          id: string
          retire_reason: string | null
          retired_at: string | null
          retired_by: string | null
          scope: string
          signature: string
          status: string
          target_definition_id: string | null
          target_strategy_id: string | null
          updated_at: string
        }
        Insert: {
          activated_at?: string
          activated_by: string
          activity_space_id: string
          baseline_outcomes: number
          baseline_rate: number
          baseline_with: number
          constraint_text: string
          created_at?: string
          derived_from: string
          draft_id: string
          effect?: Json
          effect_status?: string
          id?: string
          retire_reason?: string | null
          retired_at?: string | null
          retired_by?: string | null
          scope: string
          signature: string
          status?: string
          target_definition_id?: string | null
          target_strategy_id?: string | null
          updated_at?: string
        }
        Update: {
          activated_at?: string
          activated_by?: string
          activity_space_id?: string
          baseline_outcomes?: number
          baseline_rate?: number
          baseline_with?: number
          constraint_text?: string
          created_at?: string
          derived_from?: string
          draft_id?: string
          effect?: Json
          effect_status?: string
          id?: string
          retire_reason?: string | null
          retired_at?: string | null
          retired_by?: string | null
          scope?: string
          signature?: string
          status?: string
          target_definition_id?: string | null
          target_strategy_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "planning_constraints_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "planning_constraints_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "constraint_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "planning_constraints_target_definition_id_fkey"
            columns: ["target_definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "planning_constraints_target_strategy_id_fkey"
            columns: ["target_strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string | null
          display_name: string | null
          id: string
          memory_auto_capture: boolean
          updated_at: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string | null
          display_name?: string | null
          id: string
          memory_auto_capture?: boolean
          updated_at?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string | null
          display_name?: string | null
          id?: string
          memory_auto_capture?: boolean
          updated_at?: string | null
        }
        Relationships: []
      }
      question_tickets: {
        Row: {
          activity_space_id: string | null
          answer: string | null
          answered_at: string | null
          answered_by: string | null
          context: Json
          created_at: string
          element_id: string | null
          expires_at: string
          id: string
          options: Json
          question: string
          question_key: string
          run_id: string
          status: string
          strategy_id: string | null
          tool_use_id: string
          tried: string
          updated_at: string
        }
        Insert: {
          activity_space_id?: string | null
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          context?: Json
          created_at?: string
          element_id?: string | null
          expires_at: string
          id?: string
          options?: Json
          question: string
          question_key: string
          run_id: string
          status?: string
          strategy_id?: string | null
          tool_use_id: string
          tried: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string | null
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          context?: Json
          created_at?: string
          element_id?: string | null
          expires_at?: string
          id?: string
          options?: Json
          question?: string
          question_key?: string
          run_id?: string
          status?: string
          strategy_id?: string | null
          tool_use_id?: string
          tried?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_tickets_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_tickets_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_tickets_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_tickets_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      run_iterations: {
        Row: {
          change: string | null
          created_at: string
          element_id: string
          id: string
          kept: boolean | null
          n: number
          note: string | null
          run_id: string
          value: number | null
        }
        Insert: {
          change?: string | null
          created_at?: string
          element_id: string
          id?: string
          kept?: boolean | null
          n: number
          note?: string | null
          run_id: string
          value?: number | null
        }
        Update: {
          change?: string | null
          created_at?: string
          element_id?: string
          id?: string
          kept?: boolean | null
          n?: number
          note?: string | null
          run_id?: string
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "run_iterations_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "run_iterations_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      run_outcomes: {
        Row: {
          activity_space_id: string | null
          approvals_approved: number
          approvals_asked: number
          approvals_policy: number
          approvals_rejected: number
          cost_usd: number
          created_at: string
          definition_id: string | null
          definition_version: number | null
          driver: string
          element_id: string | null
          evidence: Json
          finished_at: string
          human_signal: string
          id: string
          outcome: string | null
          readings_applied: number
          readings_held: number
          revisions: number
          run_id: string
          signal_at: string | null
          signal_by: string | null
          signal_source: string | null
          strategy_id: string | null
          updated_at: string
          verdict_reason: string | null
          verdict_result: string | null
        }
        Insert: {
          activity_space_id?: string | null
          approvals_approved?: number
          approvals_asked?: number
          approvals_policy?: number
          approvals_rejected?: number
          cost_usd?: number
          created_at?: string
          definition_id?: string | null
          definition_version?: number | null
          driver: string
          element_id?: string | null
          evidence?: Json
          finished_at: string
          human_signal?: string
          id?: string
          outcome?: string | null
          readings_applied?: number
          readings_held?: number
          revisions?: number
          run_id: string
          signal_at?: string | null
          signal_by?: string | null
          signal_source?: string | null
          strategy_id?: string | null
          updated_at?: string
          verdict_reason?: string | null
          verdict_result?: string | null
        }
        Update: {
          activity_space_id?: string | null
          approvals_approved?: number
          approvals_asked?: number
          approvals_policy?: number
          approvals_rejected?: number
          cost_usd?: number
          created_at?: string
          definition_id?: string | null
          definition_version?: number | null
          driver?: string
          element_id?: string | null
          evidence?: Json
          finished_at?: string
          human_signal?: string
          id?: string
          outcome?: string | null
          readings_applied?: number
          readings_held?: number
          revisions?: number
          run_id?: string
          signal_at?: string | null
          signal_by?: string | null
          signal_source?: string | null
          strategy_id?: string | null
          updated_at?: string
          verdict_reason?: string | null
          verdict_result?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "run_outcomes_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      site_credentials: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          id: string
          label: string | null
          last_test: Json | null
          origin: string
          secret_id: string | null
          updated_at: string
          username: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          last_test?: Json | null
          origin: string
          secret_id?: string | null
          updated_at?: string
          username: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          last_test?: Json | null
          origin?: string
          secret_id?: string | null
          updated_at?: string
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "site_credentials_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_approval_mode_changes: {
        Row: {
          activity_space_id: string
          changed_by: string | null
          created_at: string
          from_mode: string | null
          id: string
          to_mode: string
        }
        Insert: {
          activity_space_id: string
          changed_by?: string | null
          created_at?: string
          from_mode?: string | null
          id?: string
          to_mode: string
        }
        Update: {
          activity_space_id?: string
          changed_by?: string | null
          created_at?: string
          from_mode?: string | null
          id?: string
          to_mode?: string
        }
        Relationships: [
          {
            foreignKeyName: "space_approval_mode_changes_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      space_exception_installs: {
        Row: {
          activity_space_id: string
          catalog_item_id: string
          created_at: string
          enabled: boolean
          id: string
          installed_by: string | null
          updated_at: string
          version: number
        }
        Insert: {
          activity_space_id: string
          catalog_item_id: string
          created_at?: string
          enabled?: boolean
          id?: string
          installed_by?: string | null
          updated_at?: string
          version: number
        }
        Update: {
          activity_space_id?: string
          catalog_item_id?: string
          created_at?: string
          enabled?: boolean
          id?: string
          installed_by?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "space_exception_installs_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "space_exception_installs_catalog_item_id_fkey"
            columns: ["catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["id"]
          },
        ]
      }
      space_settings: {
        Row: {
          activity_space_id: string
          element_type_icons: Json
          element_types: string[]
          label_colors: Json
          object_type_icons: Json
          object_types: string[]
          risk_thresholds: Json
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          element_type_icons?: Json
          element_types?: string[]
          label_colors?: Json
          object_type_icons?: Json
          object_types?: string[]
          risk_thresholds?: Json
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          element_type_icons?: Json
          element_types?: string[]
          label_colors?: Json
          object_type_icons?: Json
          object_types?: string[]
          risk_thresholds?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "space_settings_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: true
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      strategies: {
        Row: {
          activity_space_id: string | null
          color: string | null
          created_at: string
          created_by: string
          definition_id: string | null
          delegation: string
          description: string | null
          icon: string | null
          id: string
          name: string
          note_id: string | null
          order_index: number | null
          planner_constraints: Json
          scope: Json
          status: string | null
          updated_at: string
          vision_id: string
          work_stage: string
          work_status_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          color?: string | null
          created_at?: string
          created_by: string
          definition_id?: string | null
          delegation?: string
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          note_id?: string | null
          order_index?: number | null
          planner_constraints?: Json
          scope?: Json
          status?: string | null
          updated_at?: string
          vision_id?: string
          work_stage?: string
          work_status_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          color?: string | null
          created_at?: string
          created_by?: string
          definition_id?: string | null
          delegation?: string
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          note_id?: string | null
          order_index?: number | null
          planner_constraints?: Json
          scope?: Json
          status?: string | null
          updated_at?: string
          vision_id?: string
          work_stage?: string
          work_status_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "strategies_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategies_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_children: {
        Row: {
          child_strategy_id: string
          created_at: string
          order_index: number
          parent_strategy_id: string
        }
        Insert: {
          child_strategy_id: string
          created_at?: string
          order_index?: number
          parent_strategy_id: string
        }
        Update: {
          child_strategy_id?: string
          created_at?: string
          order_index?: number
          parent_strategy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_children_child_strategy_id_fkey"
            columns: ["child_strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategy_children_parent_strategy_id_fkey"
            columns: ["parent_strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_comments: {
        Row: {
          author_id: string | null
          author_kind: string
          author_name: string | null
          content: string
          created_at: string
          id: string
          is_pinned: boolean
          mentions: string[]
          parent_id: string | null
          strategy_id: string
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content: string
          created_at?: string
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          strategy_id: string
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          author_kind?: string
          author_name?: string | null
          content?: string
          created_at?: string
          id?: string
          is_pinned?: boolean
          mentions?: string[]
          parent_id?: string | null
          strategy_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "strategy_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategy_comments_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      promotion_drafts: {
        Row: {
          activated_automation_id: string | null
          activated_body: string | null
          activated_definition_id: string | null
          activated_binding_hash: string | null
          activated_structure_hash: string | null
          activity_space_id: string
          awaiting_question: string | null
          base_definition_hash: string | null
          binding: Json
          body: string | null
          created_at: string
          created_by: string | null
          decided_at: string | null
          decided_by: string | null
          draft_run_id: string | null
          events: Json
          expires_at: string | null
          failure_class: string | null
          id: string
          material_sources: Json
          name: string | null
          rehearsal_report: Json | null
          rehearsal_run_id: string | null
          requester_id: string | null
          source_kind: string
          source_memory_id: string | null
          source_run_id: string | null
          status: string
          target_definition_id: string | null
          tested_binding_hash: string | null
          tested_structure_hash: string | null
          updated_at: string
        }
        Insert: {
          activated_automation_id?: string | null
          activated_body?: string | null
          activated_definition_id?: string | null
          activated_binding_hash?: string | null
          activated_structure_hash?: string | null
          activity_space_id: string
          awaiting_question?: string | null
          base_definition_hash?: string | null
          binding?: Json
          body?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          draft_run_id?: string | null
          events?: Json
          expires_at?: string | null
          failure_class?: string | null
          id?: string
          material_sources?: Json
          name?: string | null
          rehearsal_report?: Json | null
          rehearsal_run_id?: string | null
          requester_id?: string | null
          source_kind: string
          source_memory_id?: string | null
          source_run_id?: string | null
          status?: string
          target_definition_id?: string | null
          tested_binding_hash?: string | null
          tested_structure_hash?: string | null
          updated_at?: string
        }
        Update: {
          activated_automation_id?: string | null
          activated_body?: string | null
          activated_definition_id?: string | null
          activated_binding_hash?: string | null
          activated_structure_hash?: string | null
          activity_space_id?: string
          awaiting_question?: string | null
          base_definition_hash?: string | null
          binding?: Json
          body?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          draft_run_id?: string | null
          events?: Json
          expires_at?: string | null
          failure_class?: string | null
          id?: string
          material_sources?: Json
          name?: string | null
          rehearsal_report?: Json | null
          rehearsal_run_id?: string | null
          requester_id?: string | null
          source_kind?: string
          source_memory_id?: string | null
          source_run_id?: string | null
          status?: string
          target_definition_id?: string | null
          tested_binding_hash?: string | null
          tested_structure_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "promotion_drafts_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "promotion_drafts_target_definition_id_fkey"
            columns: ["target_definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "promotion_drafts_activated_definition_id_fkey"
            columns: ["activated_definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_gap_checks: {
        Row: {
          activity_space_id: string | null
          checked_by: string | null
          cost_usd: number
          created_at: string
          findings: Json
          id: string
          model: string | null
          scope: Json
          strategy_id: string
          summary: string
          uncovered: Json
        }
        Insert: {
          activity_space_id?: string | null
          checked_by?: string | null
          cost_usd?: number
          created_at?: string
          findings?: Json
          id?: string
          model?: string | null
          scope?: Json
          strategy_id: string
          summary?: string
          uncovered?: Json
        }
        Update: {
          activity_space_id?: string | null
          checked_by?: string | null
          cost_usd?: number
          created_at?: string
          findings?: Json
          id?: string
          model?: string | null
          scope?: Json
          strategy_id?: string
          summary?: string
          uncovered?: Json
        }
        Relationships: [
          {
            foreignKeyName: "strategy_gap_checks_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_domains: {
        Row: {
          created_at: string
          domain_id: string
          strategy_id: string
        }
        Insert: {
          created_at?: string
          domain_id: string
          strategy_id: string
        }
        Update: {
          created_at?: string
          domain_id?: string
          strategy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_domains_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategy_domains_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_objects: {
        Row: {
          created_at: string
          id: string
          object_id: string
          strategy_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          object_id: string
          strategy_id: string
        }
        Update: {
          created_at?: string
          id?: string
          object_id?: string
          strategy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_objects_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "strategy_objects_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      sustainment_functions: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          definition: Json
          differences: string | null
          icon: string | null
          id: string
          name: string
          order_index: number | null
          published_at: string | null
          status: string
          sustainment_id: string
          template_key: string | null
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          definition?: Json
          differences?: string | null
          icon?: string | null
          id?: string
          name: string
          order_index?: number | null
          published_at?: string | null
          status?: string
          sustainment_id: string
          template_key?: string | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          definition?: Json
          differences?: string | null
          icon?: string | null
          id?: string
          name?: string
          order_index?: number | null
          published_at?: string | null
          status?: string
          sustainment_id?: string
          template_key?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sustainment_functions_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sustainment_functions_sustainment_id_fkey"
            columns: ["sustainment_id"]
            isOneToOne: false
            referencedRelation: "sustainments"
            referencedColumns: ["id"]
          },
        ]
      }
      sustainment_intake_seen: {
        Row: {
          activity_space_id: string
          created_at: string
          detail: string | null
          outcome: string
          record_ids: string[]
          ref: string
          trigger_id: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          detail?: string | null
          outcome: string
          record_ids?: string[]
          ref: string
          trigger_id: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          detail?: string | null
          outcome?: string
          record_ids?: string[]
          ref?: string
          trigger_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sustainment_intake_seen_trigger_id_fkey"
            columns: ["trigger_id"]
            isOneToOne: false
            referencedRelation: "sustainment_intake_triggers"
            referencedColumns: ["id"]
          },
        ]
      }
      sustainment_intake_triggers: {
        Row: {
          activity_space_id: string
          calls: number
          calls_since: string | null
          config: Json
          created_at: string
          cursor_at: string
          enabled: boolean
          function_id: string
          id: string
          intake_key: string
          kind: string
          last_error: string | null
          last_error_at: string | null
          last_run_at: string | null
          next_at: string | null
          owner_id: string | null
          retired_token: boolean
          token_hash: string | null
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          calls?: number
          calls_since?: string | null
          config?: Json
          created_at?: string
          cursor_at?: string
          enabled?: boolean
          function_id: string
          id?: string
          intake_key: string
          kind: string
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          next_at?: string | null
          owner_id?: string | null
          retired_token?: boolean
          token_hash?: string | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          calls?: number
          calls_since?: string | null
          config?: Json
          created_at?: string
          cursor_at?: string
          enabled?: boolean
          function_id?: string
          id?: string
          intake_key?: string
          kind?: string
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          next_at?: string | null
          owner_id?: string | null
          retired_token?: boolean
          token_hash?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sustainment_intake_triggers_function_id_fkey"
            columns: ["function_id"]
            isOneToOne: false
            referencedRelation: "sustainment_functions"
            referencedColumns: ["id"]
          },
        ]
      }
      sustainment_records: {
        Row: {
          action: string
          activity_space_id: string
          agent: string | null
          evidence: Json | null
          fields: Json | null
          final: boolean | null
          function_id: string
          function_published_at: string
          id: string
          intake_key: string | null
          kind: string | null
          note: string | null
          occurred_on: string | null
          recorded_at: string
          recorded_by: string | null
          row_key: string | null
          seq: number
          source: string
          step: number | null
          sustainment_id: string
          target_id: string | null
          type_key: string | null
        }
        Insert: {
          action: string
          activity_space_id: string
          agent?: string | null
          evidence?: Json | null
          fields?: Json | null
          final?: boolean | null
          function_id: string
          function_published_at: string
          id?: string
          intake_key?: string | null
          kind?: string | null
          note?: string | null
          occurred_on?: string | null
          recorded_at?: string
          recorded_by?: string | null
          row_key?: string | null
          seq?: number
          source: string
          step?: number | null
          sustainment_id: string
          target_id?: string | null
          type_key?: string | null
        }
        Update: {
          action?: string
          activity_space_id?: string
          agent?: string | null
          evidence?: Json | null
          fields?: Json | null
          final?: boolean | null
          function_id?: string
          function_published_at?: string
          id?: string
          intake_key?: string | null
          kind?: string | null
          note?: string | null
          occurred_on?: string | null
          recorded_at?: string
          recorded_by?: string | null
          row_key?: string | null
          seq?: number
          source?: string
          step?: number | null
          sustainment_id?: string
          target_id?: string | null
          type_key?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sustainment_records_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sustainment_records_function_id_fkey"
            columns: ["function_id"]
            isOneToOne: false
            referencedRelation: "sustainment_functions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sustainment_records_sustainment_id_fkey"
            columns: ["sustainment_id"]
            isOneToOne: false
            referencedRelation: "sustainments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sustainment_records_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "sustainment_records"
            referencedColumns: ["id"]
          },
        ]
      }
      sustainments: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          description: string | null
          icon: string | null
          id: string
          name: string
          order_index: number | null
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          order_index?: number | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          order_index?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sustainments_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      table_cells: {
        Row: {
          column_id: string
          row_id: string
          updated_at: string
          value: Json | null
        }
        Insert: {
          column_id: string
          row_id: string
          updated_at?: string
          value?: Json | null
        }
        Update: {
          column_id?: string
          row_id?: string
          updated_at?: string
          value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "table_cells_column_id_fkey"
            columns: ["column_id"]
            isOneToOne: false
            referencedRelation: "table_columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "table_cells_row_id_fkey"
            columns: ["row_id"]
            isOneToOne: false
            referencedRelation: "table_rows"
            referencedColumns: ["id"]
          },
        ]
      }
      table_columns: {
        Row: {
          created_at: string
          id: string
          name: string
          options: Json | null
          order_index: number
          table_id: string
          type: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          options?: Json | null
          order_index?: number
          table_id: string
          type: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          options?: Json | null
          order_index?: number
          table_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_columns_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      table_rows: {
        Row: {
          created_at: string
          id: string
          order_index: number
          table_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          order_index?: number
          table_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          order_index?: number
          table_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_rows_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
        ]
      }
      tables: {
        Row: {
          activity_space_id: string | null
          color: string | null
          created_at: string
          created_by: string
          description: string | null
          domain_id: string | null
          folder_id: string | null
          icon: string | null
          id: string
          name: string
          order_index: number | null
          status: string
          strategy_id: string | null
          updated_at: string
        }
        Insert: {
          activity_space_id?: string | null
          color?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          domain_id?: string | null
          folder_id?: string | null
          icon?: string | null
          id?: string
          name: string
          order_index?: number | null
          status?: string
          strategy_id?: string | null
          updated_at?: string
        }
        Update: {
          activity_space_id?: string | null
          color?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          domain_id?: string | null
          folder_id?: string | null
          icon?: string | null
          id?: string
          name?: string
          order_index?: number | null
          status?: string
          strategy_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tables_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tables_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          clay_tone: string
          convert_emoticons: boolean
          created_at: string
          display_names: string
          first_day_of_week: string
          home_view: string
          list_layouts: Json
          send_comment_shortcut: string
          timeline_months_ahead: number
          timeline_months_back: number
          timeline_progress_fill: boolean
          timeline_scale: string
          timeline_today_marker: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          clay_tone?: string
          convert_emoticons?: boolean
          created_at?: string
          display_names?: string
          first_day_of_week?: string
          home_view?: string
          list_layouts?: Json
          send_comment_shortcut?: string
          timeline_months_ahead?: number
          timeline_months_back?: number
          timeline_progress_fill?: boolean
          timeline_scale?: string
          timeline_today_marker?: boolean
          updated_at?: string
          user_id?: string
        }
        Update: {
          clay_tone?: string
          convert_emoticons?: boolean
          created_at?: string
          display_names?: string
          first_day_of_week?: string
          home_view?: string
          list_layouts?: Json
          send_comment_shortcut?: string
          timeline_months_ahead?: number
          timeline_months_back?: number
          timeline_progress_fill?: boolean
          timeline_scale?: string
          timeline_today_marker?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      verifier_calibration: {
        Row: {
          activity_space_id: string
          agree_fail: number
          agree_pass: number
          definition_id: string
          false_fail: number
          false_pass: number
          id: string
          pairs: number
          updated_at: string
          window_days: number
          window_start: string
        }
        Insert: {
          activity_space_id: string
          agree_fail?: number
          agree_pass?: number
          definition_id: string
          false_fail?: number
          false_pass?: number
          id?: string
          pairs?: number
          updated_at?: string
          window_days: number
          window_start: string
        }
        Update: {
          activity_space_id?: string
          agree_fail?: number
          agree_pass?: number
          definition_id?: string
          false_fail?: number
          false_pass?: number
          id?: string
          pairs?: number
          updated_at?: string
          window_days?: number
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "verifier_calibration_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "verifier_calibration_definition_id_fkey"
            columns: ["definition_id"]
            isOneToOne: false
            referencedRelation: "definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      vision_members: {
        Row: {
          created_at: string
          role: string
          user_id: string
          vision_id: string
        }
        Insert: {
          created_at?: string
          role: string
          user_id: string
          vision_id: string
        }
        Update: {
          created_at?: string
          role?: string
          user_id?: string
          vision_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vision_members_vision_id_fkey"
            columns: ["vision_id"]
            isOneToOne: false
            referencedRelation: "visions"
            referencedColumns: ["id"]
          },
        ]
      }
      visions: {
        Row: {
          activity_space_id: string
          color: string | null
          created_at: string
          created_by: string | null
          description: string | null
          icon: string | null
          id: string
          name: string
          order_index: number | null
          privacy: string
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          order_index?: number | null
          privacy?: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          order_index?: number | null
          privacy?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "visions_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      widget_boards: {
        Row: {
          board_key: string
          id: string
          layout: Json
          owner_id: string
          revision: number
          updated_at: string
        }
        Insert: {
          board_key: string
          id?: string
          layout: Json
          owner_id?: string
          revision?: number
          updated_at?: string
        }
        Update: {
          board_key?: string
          id?: string
          layout?: Json
          owner_id?: string
          revision?: number
          updated_at?: string
        }
        Relationships: []
      }
      widget_documents: {
        Row: {
          part: string
          revision: number
          updated_at: string
          updated_by: string | null
          value: Json
          widget_id: string
        }
        Insert: {
          part: string
          revision?: number
          updated_at?: string
          updated_by?: string | null
          value?: Json
          widget_id: string
        }
        Update: {
          part?: string
          revision?: number
          updated_at?: string
          updated_by?: string | null
          value?: Json
          widget_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "widget_documents_widget_id_fkey"
            columns: ["widget_id"]
            isOneToOne: false
            referencedRelation: "widgets"
            referencedColumns: ["id"]
          },
        ]
      }
      widget_viewer_state: {
        Row: {
          updated_at: string
          user_id: string
          value: Json
          widget_id: string
        }
        Insert: {
          updated_at?: string
          user_id?: string
          value?: Json
          widget_id: string
        }
        Update: {
          updated_at?: string
          user_id?: string
          value?: Json
          widget_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "widget_viewer_state_widget_id_fkey"
            columns: ["widget_id"]
            isOneToOne: false
            referencedRelation: "widgets"
            referencedColumns: ["id"]
          },
        ]
      }
      widgets: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          kind: string
          origin_id: string
          origin_kind: string
          params: Json
          revision: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          origin_id: string
          origin_kind: string
          params?: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          origin_id?: string
          origin_kind?: string
          params?: Json
          revision?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      work_import_receipts: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string
          id: string
          object_id: string | null
          outcome: string
          request: Json
          result: Json
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by: string
          id: string
          object_id?: string | null
          outcome?: string
          request: Json
          result: Json
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string
          id?: string
          object_id?: string | null
          outcome?: string
          request?: Json
          result?: Json
        }
        Relationships: [
          {
            foreignKeyName: "work_import_receipts_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      worker_availability: {
        Row: {
          capacity_hours_per_day: number
          created_at: string
          end_date: string
          id: string
          kind: string
          note: string | null
          start_date: string
          updated_at: string
          worker_id: string
        }
        Insert: {
          capacity_hours_per_day?: number
          created_at?: string
          end_date: string
          id?: string
          kind?: string
          note?: string | null
          start_date: string
          updated_at?: string
          worker_id: string
        }
        Update: {
          capacity_hours_per_day?: number
          created_at?: string
          end_date?: string
          id?: string
          kind?: string
          note?: string | null
          start_date?: string
          updated_at?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "worker_availability_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      worker_skill_evidence: {
        Row: {
          created_at: string
          element_id: string
          skill_id: string
        }
        Insert: {
          created_at?: string
          element_id: string
          skill_id: string
        }
        Update: {
          created_at?: string
          element_id?: string
          skill_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "worker_skill_evidence_element_id_fkey"
            columns: ["element_id"]
            isOneToOne: false
            referencedRelation: "elements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_skill_evidence_skill_id_fkey"
            columns: ["skill_id"]
            isOneToOne: false
            referencedRelation: "worker_skills"
            referencedColumns: ["id"]
          },
        ]
      }
      worker_skills: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          level: number
          name: string
          updated_at: string
          worker_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          level?: number
          name: string
          updated_at?: string
          worker_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          level?: number
          name?: string
          updated_at?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "worker_skills_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      work_statuses: {
        Row: {
          activity_space_id: string
          builtin: boolean
          color: string | null
          created_at: string
          created_by: string | null
          icon: string | null
          id: string
          name: string
          order_index: number
          scope: string
          stage: string
          updated_at: string
        }
        Insert: {
          activity_space_id: string
          builtin?: boolean
          color?: string | null
          created_at?: string
          created_by?: string | null
          icon?: string | null
          id?: string
          name: string
          order_index?: number
          scope: string
          stage: string
          updated_at?: string
        }
        Update: {
          activity_space_id?: string
          builtin?: boolean
          color?: string | null
          created_at?: string
          created_by?: string | null
          icon?: string | null
          id?: string
          name?: string
          order_index?: number
          scope?: string
          stage?: string
          updated_at?: string
        }
        Relationships: []
      }
      workers: {
        Row: {
          activity_space_id: string | null
          ai_config: Json | null
          ai_model: string | null
          avatar_url: string | null
          capacity_hours_per_day: number | null
          created_at: string | null
          display_id: string | null
          email: string | null
          id: string
          name: string
          object_id: string | null
          role: string | null
          seq_number: number | null
          status: string | null
          type: string
          updated_at: string | null
          user_id: string | null
        }
        Insert: {
          activity_space_id?: string | null
          ai_config?: Json | null
          ai_model?: string | null
          avatar_url?: string | null
          capacity_hours_per_day?: number | null
          created_at?: string | null
          display_id?: string | null
          email?: string | null
          id?: string
          name: string
          object_id?: string | null
          role?: string | null
          seq_number?: number | null
          status?: string | null
          type: string
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          activity_space_id?: string | null
          ai_config?: Json | null
          ai_model?: string | null
          avatar_url?: string | null
          capacity_hours_per_day?: number | null
          created_at?: string | null
          display_id?: string | null
          email?: string | null
          id?: string
          name?: string
          object_id?: string | null
          role?: string | null
          seq_number?: number | null
          status?: string | null
          type?: string
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workers_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workers_new_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_approvals: {
        Row: {
          activity_space_id: string
          connector: string
          consumed_at: string | null
          decided_at: string | null
          decided_by: string | null
          decided_by_name: string | null
          decision_note: string | null
          deployment_id: string
          expires_at: string
          gateway_key_id: string
          id: string
          input_hash: string
          operation: string
          request_id: string
          requested_at: string
          run_external_id: string
          status: string
          summary: string
        }
        Insert: {
          activity_space_id: string
          connector: string
          consumed_at?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          decision_note?: string | null
          deployment_id: string
          expires_at: string
          gateway_key_id: string
          id?: string
          input_hash: string
          operation: string
          request_id: string
          requested_at?: string
          run_external_id: string
          status?: string
          summary: string
        }
        Update: {
          activity_space_id?: string
          connector?: string
          consumed_at?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          decision_note?: string | null
          deployment_id?: string
          expires_at?: string
          gateway_key_id?: string
          id?: string
          input_hash?: string
          operation?: string
          request_id?: string
          requested_at?: string
          run_external_id?: string
          status?: string
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_approvals_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "workflow_deployments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_approvals_gateway_key_id_fkey"
            columns: ["gateway_key_id"]
            isOneToOne: false
            referencedRelation: "workflow_gateway_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_deployments: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          domain_id: string | null
          id: string
          minutes_per_item: number | null
          name: string
          object_id: string | null
          state: string
          template_id: string
          updated_at: string
          worker_id: string | null
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          domain_id?: string | null
          id?: string
          minutes_per_item?: number | null
          name: string
          object_id?: string | null
          state?: string
          template_id: string
          updated_at?: string
          worker_id?: string | null
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          domain_id?: string | null
          id?: string
          minutes_per_item?: number | null
          name?: string
          object_id?: string | null
          state?: string
          template_id?: string
          updated_at?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workflow_deployments_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_deployments_domain_id_fkey"
            columns: ["domain_id"]
            isOneToOne: false
            referencedRelation: "domains"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_deployments_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_deployments_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "workflow_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_deployments_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "workers"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_gateway_keys: {
        Row: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          public_key: string
          revoked_at: string | null
        }
        Insert: {
          activity_space_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          public_key: string
          revoked_at?: string | null
        }
        Update: {
          activity_space_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          public_key?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workflow_gateway_keys_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_intake_batches: {
        Row: {
          activity_space_id: string
          batch_id: string
          body_digest: string
          gateway_key_id: string
          id: string
          reason: string | null
          received_at: string
          runs_added: number
          status: string
          steps_added: number
        }
        Insert: {
          activity_space_id: string
          batch_id: string
          body_digest: string
          gateway_key_id: string
          id?: string
          reason?: string | null
          received_at?: string
          runs_added?: number
          status: string
          steps_added?: number
        }
        Update: {
          activity_space_id?: string
          batch_id?: string
          body_digest?: string
          gateway_key_id?: string
          id?: string
          reason?: string | null
          received_at?: string
          runs_added?: number
          status?: string
          steps_added?: number
        }
        Relationships: [
          {
            foreignKeyName: "workflow_intake_batches_activity_space_id_fkey"
            columns: ["activity_space_id"]
            isOneToOne: false
            referencedRelation: "activity_spaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_intake_batches_gateway_key_id_fkey"
            columns: ["gateway_key_id"]
            isOneToOne: false
            referencedRelation: "workflow_gateway_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_run_steps: {
        Row: {
          activity_space_id: string
          actor_kind: string
          actor_name: string | null
          connector: string | null
          deployment_id: string
          duration_ms: number | null
          event_id: string | null
          gateway_digest: string | null
          gateway_key_id: string | null
          grants_version: number | null
          hash: string
          id: string
          kind: string
          occurred_at: string
          operation: string
          outside_grant: boolean
          prev_hash: string
          reason: string | null
          received_at: string
          result: string
          run_id: string
          seq: number
          step_key: string
        }
        Insert: {
          activity_space_id: string
          actor_kind: string
          actor_name?: string | null
          connector?: string | null
          deployment_id: string
          duration_ms?: number | null
          event_id?: string | null
          gateway_digest?: string | null
          gateway_key_id?: string | null
          grants_version?: number | null
          hash: string
          id?: string
          kind: string
          occurred_at: string
          operation?: string
          outside_grant?: boolean
          prev_hash: string
          reason?: string | null
          received_at?: string
          result: string
          run_id: string
          seq: number
          step_key: string
        }
        Update: {
          activity_space_id?: string
          actor_kind?: string
          actor_name?: string | null
          connector?: string | null
          deployment_id?: string
          duration_ms?: number | null
          event_id?: string | null
          gateway_digest?: string | null
          gateway_key_id?: string | null
          grants_version?: number | null
          hash?: string
          id?: string
          kind?: string
          occurred_at?: string
          operation?: string
          outside_grant?: boolean
          prev_hash?: string
          reason?: string | null
          received_at?: string
          result?: string
          run_id?: string
          seq?: number
          step_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_run_steps_gateway_key_id_fkey"
            columns: ["gateway_key_id"]
            isOneToOne: false
            referencedRelation: "workflow_gateway_keys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_run_steps_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "workflow_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_runs: {
        Row: {
          activity_space_id: string
          deployment_id: string
          external_id: string
          id: string
          received_at: string
          started_at: string
          subject_digest: string | null
          subject_ref: string | null
          template_version: number
        }
        Insert: {
          activity_space_id: string
          deployment_id: string
          external_id: string
          id?: string
          received_at?: string
          started_at: string
          subject_digest?: string | null
          subject_ref?: string | null
          template_version: number
        }
        Update: {
          activity_space_id?: string
          deployment_id?: string
          external_id?: string
          id?: string
          received_at?: string
          started_at?: string
          subject_digest?: string | null
          subject_ref?: string | null
          template_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workflow_runs_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "workflow_deployments"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_templates: {
        Row: {
          created_at: string
          id: string
          key: string
          name: string
          purpose: string
          steps: Json
          version: number
        }
        Insert: {
          created_at?: string
          id?: string
          key: string
          name: string
          purpose?: string
          steps?: Json
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          key?: string
          name?: string
          purpose?: string
          steps?: Json
          version?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_asset: { Args: { p_asset_id: string }; Returns: undefined }
      append_sustainment_records: {
        Args: { p_after_seq?: number; p_agent?: string; p_function_id: string; p_records: Json }
        Returns: Json
      }
      change_space_types: {
        Args: {
          p_add: string
          p_kind: string
          p_remove: string
          p_space_id: string
        }
        Returns: string[]
      }
      get_space_guest_object_members: {
        Args: { p_space_id: string }
        Returns: {
          object_id: string
          object_name: string
          object_role: string
          user_id: string
        }[]
      }
      issue_sustainment_intake_token: {
        Args: { p_function_id: string; p_intake: string }
        Returns: Json
      }
      activate_integration_draft: { Args: { p_draft_id: string }; Returns: string }
      activate_promotion_draft: { Args: { p_draft_id: string }; Returns: string }
      accept_unverifiable_promotion: { Args: { p_draft_id: string }; Returns: boolean }
      activate_constraint_draft: {
        Args: { p_draft_id: string }
        Returns: string
      }
      add_widget: {
        Args: {
          p_board_id: string
          p_kind: string
          p_params?: Json
          p_personal?: boolean
          p_position?: number
          p_singleton?: boolean
          p_size?: string
          p_zone: string
        }
        Returns: string
      }
      alcon_restoring: { Args: never; Returns: boolean }
      announce_asset: {
        Args: {
          p_kind: string
          p_manifest: Json
          p_name: string
          p_observed: Json
          p_space: string
          p_token_hash: string
          p_token_prefix: string
        }
        Returns: string
      }
      archive_object: { Args: { p_object: string }; Returns: string }
      attachment_owner_visible: {
        Args: { kind: string; owner: string }
        Returns: boolean
      }
      attachment_version_prunable: { Args: { p_id: string }; Returns: boolean }
      attachments_to_index: {
        Args: { p_limit?: number; p_space: string }
        Returns: {
          id: string
          mime_type: string
          name: string
          path: string
          size: number
        }[]
      }
      audit_ledger_runs: {
        Args: { _limit?: number; _since: string; _space_id: string }
        Returns: Json
      }
      board_presence_allowed: { Args: { p_topic: string }; Returns: boolean }
      automation_tick_ok: { Args: { p_token: string }; Returns: boolean }
      can_edit_domain_approaches: {
        Args: { p_domain_id: string }
        Returns: boolean
      }
      cancel_invite: { Args: { p_invitation: string }; Returns: undefined }
      check_in_element: {
        Args: {
          p_element_id: string
          p_expected_updated_at: string
          p_note?: string
          p_patch?: Json
          p_request_id: string
        }
        Returns: Json
      }
      claim_element: {
        Args: { p_branch?: string; p_element_id: string; p_holder: string }
        Returns: boolean
      }
      coordination_element_in_space: {
        Args: { p_element_id: string; p_space_id: string }
        Returns: boolean
      }
      complete_credential_request: {
        Args: { p_request_id: string }
        Returns: string
      }
      copy_integration_secret: {
        Args: { p_from_id: string; p_to_id: string }
        Returns: boolean
      }
      create_personal_access_token: {
        Args: { p_access?: string; p_expires_days?: number; p_name: string }
        Returns: Json
      }
      create_sustainment: {
        Args: {
          p_description: string | null
          p_functions?: Json
          p_icon: string | null
          p_name: string
          p_space_id: string
        }
        Returns: {
          activity_space_id: string
          created_at: string
          created_by: string | null
          description: string | null
          icon: string | null
          id: string
          name: string
          order_index: number | null
          updated_at: string
        }
      }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      deactivate_planning_constraint: {
        Args: { p_constraint_id: string; p_reason?: string }
        Returns: boolean
      }
      decide_workflow_approval: {
        Args: { _approval_id: string; _approve: boolean; _note?: string }
        Returns: Json
      }
      decline_credential_request: {
        Args: { p_request_id: string }
        Returns: string
      }
      describe_function: { Args: { fn_name: string }; Returns: string }
      dismiss_connection_ask: {
        Args: { p_ask_id: string }
        Returns: undefined
      }
      edit_approach_plan_item: {
        Args: {
          p_id: string
          p_kind: string
          p_patch: Json
          p_revision: number
        }
        Returns: undefined
      }
      element_lease_ttl: { Args: never; Returns: string }
      element_space: { Args: { p_element_id: string }; Returns: string }
      ensure_board: {
        Args: {
          p_instances?: Json
          p_space_id?: string
          p_subject_id?: string
          p_subject_kind: string
          p_surface: string
        }
        Returns: string
      }
      file_presence_allowed: { Args: { p_topic: string }; Returns: boolean }
      generate_due_soon_notifications: { Args: never; Returns: undefined }
      generate_prefix: { Args: { name: string }; Returns: string }
      generate_review_due_notifications: { Args: never; Returns: undefined }
      get_element_activity: {
        Args: { p_element_ids: string[] }
        Returns: {
          comment_count: number
          element_id: string
          last_comment_at: string
        }[]
      }
      get_explorer_data: {
        Args: { p_domain_id?: string; p_object_id?: string }
        Returns: Json
      }
      get_integration_oauth_client_secret: {
        Args: { p_integration_id: string }
        Returns: string
      }
      get_integration_secret: {
        Args: { p_integration_id: string }
        Returns: string
      }
      get_site_credential: {
        Args: { p_site_credential_id: string }
        Returns: string
      }
      get_my_elements: { Args: never; Returns: Json }
      get_now_work: { Args: { p_space_id: string }; Returns: Json }
      get_space_explorer_data: { Args: { p_space_id: string }; Returns: Json }
      get_space_guest_domain_members: {
        Args: { p_space_id: string }
        Returns: {
          domain_id: string
          domain_name: string
          domain_role: string
          user_id: string
        }[]
      }
      import_existing_work: {
        Args: {
          p_batch_id: string
          p_domain_id: string
          p_object_id: string
          p_project_name: string
          p_rows: Json
          p_space_id: string
        }
        Returns: Json
      }
      install_catalog_exception: {
        Args: { p_item_id: string; p_space_id: string }
        Returns: string
      }
      intent_measure_format: {
        Args: { p_unit: string; p_value: number }
        Returns: string
      }
      intent_measure_state: {
        Args: { p_direction: string; p_target: number; p_value: number }
        Returns: string
      }
      invite_member: {
        Args: {
          p_role?: string
          p_scope: string
          p_scope_id: string
          p_user: string
        }
        Returns: string
      }
      is_activity_space_member: { Args: { p_space: string }; Returns: boolean }
      is_activity_space_owner: { Args: { p_space: string }; Returns: boolean }
      is_delegated_request: { Args: never; Returns: boolean }
      list_assignable_workers: {
        Args: {
          p_domain_id?: string
          p_element_id?: string
          p_include_inactive?: boolean
          p_space_id?: string
        }
        Returns: {
          activity_space_id: string | null
          ai_config: Json | null
          ai_model: string | null
          avatar_url: string | null
          capacity_hours_per_day: number | null
          created_at: string | null
          display_id: string | null
          email: string | null
          id: string
          name: string
          object_id: string | null
          role: string | null
          seq_number: number | null
          status: string | null
          type: string
          updated_at: string | null
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "workers"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_object_workers: {
        Args: { p_object_id: string }
        Returns: {
          activity_space_id: string | null
          ai_config: Json | null
          ai_model: string | null
          avatar_url: string | null
          capacity_hours_per_day: number | null
          created_at: string | null
          display_id: string | null
          email: string | null
          id: string
          name: string
          object_id: string | null
          role: string | null
          seq_number: number | null
          status: string | null
          type: string
          updated_at: string | null
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "workers"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_table_policies: {
        Args: { target_table: string }
        Returns: {
          cmd: string
          permissive: string
          policy_name: string
          qual: string
          roles: string[]
          with_check: string
        }[]
      }
      list_table_triggers: {
        Args: { target_table: string }
        Returns: {
          events: string
          function_name: string
          trigger_name: string
          when: string
        }[]
      }
      merge_domain_label_colors: {
        Args: { p_domain_id: string; p_remove: string[]; p_set: Json }
        Returns: Json
      }
      merge_space_setting: {
        Args: {
          p_key: string
          p_remove: string[]
          p_set: Json
          p_space_id: string
        }
        Returns: Json
      }
      merge_widget_document: {
        Args: {
          p_part: string
          p_set?: Json
          p_unset?: string[]
          p_widget_id: string
        }
        Returns: {
          part: string
          revision: number
          updated_at: string
          updated_by: string | null
          value: Json
          widget_id: string
        }
        SetofOptions: {
          from: "*"
          to: "widget_documents"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      merge_widget_params: {
        Args: { p_patch: Json; p_widget_id: string }
        Returns: Json
      }
      normalize_site_origin: {
        Args: { p_origin: string }
        Returns: string
      }
      note_presence_allowed: { Args: { p_topic: string }; Returns: boolean }
      notify_about_element: {
        Args: { p_element_id: string; p_kind: string; p_worker_id?: string }
        Returns: number
      }
      record_asset_events: {
        Args: { p_asset_id: string; p_events: Json }
        Returns: number
      }
      reject_constraint_draft: { Args: { p_draft_id: string }; Returns: boolean }
      reject_integration_draft: { Args: { p_draft_id: string }; Returns: boolean }
      reject_promotion_draft: { Args: { p_draft_id: string }; Returns: boolean }
      rollback_promoted_definition: { Args: { p_draft_id: string }; Returns: boolean }
      release_element: {
        Args: { p_element_id: string; p_holder: string }
        Returns: boolean
      }
      rename_object_prefix: {
        Args: { p_new_prefix: string; p_object_id: string }
        Returns: {
          archived_at: string | null
          archived_by: string | null
          color: string | null
          created_at: string | null
          description: string | null
          display_id: string | null
          domain_id: string | null
          due_date: string | null
          id: string
          lead_id: string | null
          name: string
          note_id: string | null
          order_index: number | null
          phase_id: string | null
          prefix: string | null
          start_date: string | null
          system_id: string | null
          type: string | null
          updated_at: string | null
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "objects"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reset_board: { Args: { p_board_id: string }; Returns: undefined }
      resolve_asset_token: {
        Args: { p_hash: string }
        Returns: {
          activity_space_id: string
          claimed_at: string
          id: string
          name: string
          status: string
        }[]
      }
      resolve_oauth_caller: {
        Args: { p_client_id: string; p_user_id: string }
        Returns: {
          access: string
          client_name: string
        }[]
      }
      resolve_personal_access_token: {
        Args: { p_client?: string; p_hash: string }
        Returns: {
          access: string
          id: string
          name: string
          user_id: string
        }[]
      }
      resolve_revision_candidate: {
        Args: { p_candidate_id: string; p_status: string }
        Returns: string
      }
      resolve_work_import: {
        Args: { p_batch_id: string; p_space_id: string }
        Returns: Json
      }
      respond_to_invite: {
        Args: { p_accept: boolean; p_invitation: string }
        Returns: string
      }
      restore_element: { Args: { p_deletion: string }; Returns: string }
      restore_object: { Args: { p_object: string }; Returns: undefined }
      revoke_asset: { Args: { p_asset_id: string }; Returns: undefined }
      revoke_personal_access_token: {
        Args: { p_id: string }
        Returns: undefined
      }
      search_attachments: {
        Args: { p_limit?: number; p_query: string; p_space: string }
        Returns: {
          domain_id: string
          element_id: string
          element_display_id: string
          element_object_id: string
          folder_id: string
          id: string
          mime_type: string
          name: string
          object_id: string
          owner_label: string
          snippet: string
          strategy_id: string
        }[]
      }
      search_memories: {
        Args: {
          p_element_id?: string | null
          p_limit?: number
          p_query: string
          p_space_id?: string | null
        }
        Returns: {
          activity_space_id: string | null
          body: string
          created_at: string
          created_by: string | null
          domain_id: string | null
          element_id: string | null
          gist: string
          id: string
          integration_name: string | null
          kind: string
          last_used_at: string | null
          layer: string
          origin: string
          pinned: boolean
          score: number
          scope: string
          status: string
          strategy_id: string | null
          title: string
          topic_key: string | null
          use_count: number
          user_id: string | null
        }[]
      }
      set_catalog_exception_enabled: {
        Args: { p_enabled: boolean; p_item_id: string; p_space_id: string }
        Returns: boolean
      }
      set_domain_member_role: {
        Args: { p_domain: string; p_role: string; p_user: string }
        Returns: string
      }
      set_element_dependency: {
        Args: {
          p_downstream_id: string
          p_remove?: boolean
          p_space_id: string
          p_upstream_id: string
        }
        Returns: Json
      }
      set_integration_oauth_client_secret: {
        Args: { p_integration_id: string; p_secret: string }
        Returns: undefined
      }
      set_integration_secret: {
        Args: { p_integration_id: string; p_secret: string }
        Returns: undefined
      }
      set_list_layout: {
        Args: { p_key: string; p_layout: Json }
        Returns: undefined
      }
      set_oauth_client_access: {
        Args: { p_access: string; p_client_id: string }
        Returns: undefined
      }
      set_object_member_role: {
        Args: { p_object: string; p_role: string; p_user: string }
        Returns: string
      }
      set_site_credential: {
        Args: { p_password: string; p_request_id: string; p_username: string }
        Returns: string
      }
      set_site_credential_by_origin: {
        Args: {
          p_activity_space_id: string
          p_force?: boolean
          p_label?: string | null
          p_origin: string
          p_password: string
          p_username: string
        }
        Returns: string
      }
      set_space_approval_mode: {
        Args: { p_mode: string; p_space_id: string }
        Returns: string
      }
      set_autonomy_pin: {
        Args: {
          p_action: string
          p_integration_id: string
          p_level: string | null
          p_space_id: string
        }
        Returns: string
      }
      set_space_heartbeat: {
        Args: {
          p_cadence_minutes: number
          p_enabled: boolean
          p_monthly_budget_usd: number
          p_notify_after_hours: number
          p_quiet_end: string | null
          p_quiet_start: string | null
          p_space_id: string
          p_timezone: string
        }
        Returns: boolean
      }
      space_ai_spend_this_month: {
        Args: { p_space_id: string }
        Returns: number
      }
      space_attachments: {
        Args: { p_space: string; p_trashed?: boolean }
        Returns: {
          created_at: string
          deleted_at: string
          domain_id: string
          element_id: string
          element_display_id: string
          element_object_id: string
          folder_id: string
          id: string
          mime_type: string
          name: string
          object_id: string
          owner_label: string
          path: string
          previous_id: string
          size: number
          strategy_id: string
          uploaded_by: string
          versions: number
        }[]
      }
      stash_credential_once: {
        Args: { p_request_id: string; p_username: string; p_value: string }
        Returns: string
      }
      stash_integration_oauth_pending: {
        Args: {
          p_account: string
          p_completion_hash: string
          p_flow_id: string
          p_secret: string
        }
        Returns: undefined
      }
      store_integration_oauth_token: {
        Args: {
          p_expected_refresh_hash?: string
          p_integration_id: string
          p_secret: string
        }
        Returns: boolean
      }
      strategy_object_visible: {
        Args: { _strategy_id: string }
        Returns: boolean
      }
      table_row_counts: {
        Args: { p_table_ids: string[] }
        Returns: {
          row_count: number
          table_id: string
        }[]
      }
      take_integration_oauth_pending: {
        Args: { p_completion_hash: string }
        Returns: {
          account: string
          flow_expires_at: string
          flow_integration_id: string
          flow_user_id: string
          token_set: string
        }[]
      }
      touch_asset: {
        Args: { p_asset_id: string; p_manifest: Json; p_observed: Json }
        Returns: undefined
      }
      uninstall_catalog_exception: {
        Args: { p_item_id: string; p_space_id: string }
        Returns: boolean
      }
      user_can_decide_approval: {
        Args: { p_element: string }
        Returns: boolean
      }
      user_can_manage_approval: {
        Args: { p_element: string }
        Returns: boolean
      }
      user_can_read_domain: { Args: { _domain_id: string }; Returns: boolean }
      user_can_read_element: { Args: { _element_id: string }; Returns: boolean }
      user_can_read_object: { Args: { _object_id: string }; Returns: boolean }
      user_can_read_strategy: {
        Args: { _strategy_id: string }
        Returns: boolean
      }
      user_can_read_widget_subject: {
        Args: { _id: string; _kind: string }
        Returns: boolean
      }
      user_can_see_code_change: {
        Args: { p_code_change_id: string }
        Returns: boolean
      }
      user_can_see_deployment: {
        Args: { _deployment_id: string }
        Returns: boolean
      }
      user_can_see_domain: { Args: { _domain_id: string }; Returns: boolean }
      user_can_see_element: { Args: { _element_id: string }; Returns: boolean }
      user_can_see_note: { Args: { _note_id: string }; Returns: boolean }
      user_can_see_object: { Args: { _object_id: string }; Returns: boolean }
      user_can_see_strategy: {
        Args: { _strategy_id: string }
        Returns: boolean
      }
      user_can_see_widget_subject: {
        Args: { _id: string; _kind: string }
        Returns: boolean
      }
      user_has_domain_role: {
        Args: { _domain_id: string; _roles: string[] }
        Returns: boolean
      }
      user_has_object_role: {
        Args: { _object_id: string; _roles: string[] }
        Returns: boolean
      }
      user_is_domain_member: { Args: { _domain_id: string }; Returns: boolean }
      user_is_object_member: { Args: { _object_id: string }; Returns: boolean }
      user_owns_intent: { Args: { p_intent_id: string }; Returns: boolean }
      widget_is_placed: { Args: { _widget_id: string }; Returns: boolean }
      worker_assignable: {
        Args: { p_element: string; p_worker: string }
        Returns: boolean
      }
      workflow_approval_redeem: {
        Args: { _approval_id: string; _input_hash: string; _key_id: string }
        Returns: Json
      }
      workflow_approval_request: {
        Args: {
          _connector: string
          _deployment_id: string
          _input_hash: string
          _key_id: string
          _operation: string
          _request_id: string
          _run_external_id: string
          _summary: string
          _valid_minutes: number
        }
        Returns: Json
      }
      workflow_chain_field: { Args: { _value: string }; Returns: string }
      workflow_grants_table: { Args: { _key_id: string }; Returns: Json }
      workflow_intake: {
        Args: {
          _batch_id: string
          _body_digest: string
          _key_id: string
          _runs: Json
          _steps: Json
        }
        Returns: Json
      }
      workflow_intake_reject: {
        Args: {
          _batch_id: string
          _body_digest: string
          _key_id: string
          _reason: string
        }
        Returns: undefined
      }
      workflow_step_outside_grant: {
        Args: {
          _connector: string
          _deployment_id: string
          _occurred_at: string
          _operation: string
          _version: number
        }
        Returns: boolean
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
