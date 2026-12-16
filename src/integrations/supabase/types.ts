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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_context: {
        Row: {
          account_id: string
          audience_notes: string | null
          brand_brief: string | null
          competitor_notes: string | null
          creative_rules: Json | null
          offer_history: Json | null
          onboarding_checklist: Json | null
          scoring_config: Json | null
          transition_log: Json
          updated_at: string | null
          updated_by: string | null
        }
        Insert: {
          account_id: string
          audience_notes?: string | null
          brand_brief?: string | null
          competitor_notes?: string | null
          creative_rules?: Json | null
          offer_history?: Json | null
          onboarding_checklist?: Json | null
          scoring_config?: Json | null
          transition_log?: Json
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          audience_notes?: string | null
          brand_brief?: string | null
          competitor_notes?: string | null
          creative_rules?: Json | null
          offer_history?: Json | null
          onboarding_checklist?: Json | null
          scoring_config?: Json | null
          transition_log?: Json
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_context_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      account_creative_types: {
        Row: {
          account_id: string
          active: boolean
          created_at: string
          creative_type_id: string
          id: string
          sort_order: number
        }
        Insert: {
          account_id: string
          active?: boolean
          created_at?: string
          creative_type_id: string
          id?: string
          sort_order?: number
        }
        Update: {
          account_id?: string
          active?: boolean
          created_at?: string
          creative_type_id?: string
          id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "account_creative_types_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_creative_types_creative_type_id_fkey"
            columns: ["creative_type_id"]
            isOneToOne: false
            referencedRelation: "creative_type_menu"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_accounts: {
        Row: {
          attribution_model: string | null
          attribution_notes: string | null
          click_window: number | null
          client_responsiveness: string | null
          client_start_date: string | null
          company_description: string | null
          company_pdf_url: string | null
          created_at: string
          creative_analysis_prompt: string | null
          creative_count: number
          date_range_days: number
          id: string
          industry_category: string | null
          insights_prompt: string | null
          is_active: boolean
          iteration_spend_threshold: number
          kill_scale_kpi: string
          kill_scale_kpi_direction: string
          kill_threshold: number
          last_data_sync: string | null
          last_media_sync: string | null
          last_scheduled_report_at: string | null
          last_synced_at: string | null
          logo_url: string | null
          name: string
          next_sync_at: string | null
          optimization_goal: string
          portfolio_cta_url: string | null
          portfolio_enabled: boolean
          portfolio_headline: string | null
          portfolio_results: string[] | null
          portfolio_slug: string | null
          primary_kpi: string | null
          report_schedule: string
          scale_threshold: number
          secondary_kpis: string | null
          sync_frequency: string | null
          sync_hour: number | null
          sync_timezone: string | null
          target_cpa: number | null
          target_monthly_spend: number | null
          target_roas: number | null
          tiktok_access_token: string | null
          tiktok_advertiser_id: string | null
          untagged_count: number
          updated_at: string
          view_window: number | null
          winner_kpi: string
          winner_kpi_direction: string
          winner_kpi_threshold: number
          winner_roas_threshold: number
        }
        Insert: {
          attribution_model?: string | null
          attribution_notes?: string | null
          click_window?: number | null
          client_responsiveness?: string | null
          client_start_date?: string | null
          company_description?: string | null
          company_pdf_url?: string | null
          created_at?: string
          creative_analysis_prompt?: string | null
          creative_count?: number
          date_range_days?: number
          id: string
          industry_category?: string | null
          insights_prompt?: string | null
          is_active?: boolean
          iteration_spend_threshold?: number
          kill_scale_kpi?: string
          kill_scale_kpi_direction?: string
          kill_threshold?: number
          last_data_sync?: string | null
          last_media_sync?: string | null
          last_scheduled_report_at?: string | null
          last_synced_at?: string | null
          logo_url?: string | null
          name: string
          next_sync_at?: string | null
          optimization_goal?: string
          portfolio_cta_url?: string | null
          portfolio_enabled?: boolean
          portfolio_headline?: string | null
          portfolio_results?: string[] | null
          portfolio_slug?: string | null
          primary_kpi?: string | null
          report_schedule?: string
          scale_threshold?: number
          secondary_kpis?: string | null
          sync_frequency?: string | null
          sync_hour?: number | null
          sync_timezone?: string | null
          target_cpa?: number | null
          target_monthly_spend?: number | null
          target_roas?: number | null
          tiktok_access_token?: string | null
          tiktok_advertiser_id?: string | null
          untagged_count?: number
          updated_at?: string
          view_window?: number | null
          winner_kpi?: string
          winner_kpi_direction?: string
          winner_kpi_threshold?: number
          winner_roas_threshold?: number
        }
        Update: {
          attribution_model?: string | null
          attribution_notes?: string | null
          click_window?: number | null
          client_responsiveness?: string | null
          client_start_date?: string | null
          company_description?: string | null
          company_pdf_url?: string | null
          created_at?: string
          creative_analysis_prompt?: string | null
          creative_count?: number
          date_range_days?: number
          id?: string
          industry_category?: string | null
          insights_prompt?: string | null
          is_active?: boolean
          iteration_spend_threshold?: number
          kill_scale_kpi?: string
          kill_scale_kpi_direction?: string
          kill_threshold?: number
          last_data_sync?: string | null
          last_media_sync?: string | null
          last_scheduled_report_at?: string | null
          last_synced_at?: string | null
          logo_url?: string | null
          name?: string
          next_sync_at?: string | null
          optimization_goal?: string
          portfolio_cta_url?: string | null
          portfolio_enabled?: boolean
          portfolio_headline?: string | null
          portfolio_results?: string[] | null
          portfolio_slug?: string | null
          primary_kpi?: string | null
          report_schedule?: string
          scale_threshold?: number
          secondary_kpis?: string | null
          sync_frequency?: string | null
          sync_hour?: number | null
          sync_timezone?: string | null
          target_cpa?: number | null
          target_monthly_spend?: number | null
          target_roas?: number | null
          tiktok_access_token?: string | null
          tiktok_advertiser_id?: string | null
          untagged_count?: number
          updated_at?: string
          view_window?: number | null
          winner_kpi?: string
          winner_kpi_direction?: string
          winner_kpi_threshold?: number
          winner_roas_threshold?: number
        }
        Relationships: []
      }
      ad_library_ad_tags: {
        Row: {
          ad_id: string
          tag_id: string
        }
        Insert: {
          ad_id: string
          tag_id: string
        }
        Update: {
          ad_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_library_ad_tags_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "ad_library_saved_ads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_library_ad_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "ad_library_tags"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_library_board_ads: {
        Row: {
          ad_id: string
          added_at: string
          board_id: string
          id: string
          position: number | null
        }
        Insert: {
          ad_id: string
          added_at?: string
          board_id: string
          id?: string
          position?: number | null
        }
        Update: {
          ad_id?: string
          added_at?: string
          board_id?: string
          id?: string
          position?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_library_board_ads_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "ad_library_saved_ads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_library_board_ads_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "ad_library_boards"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_library_boards: {
        Row: {
          cover_image_url: string | null
          created_at: string
          description: string | null
          folder_id: string | null
          id: string
          is_public: boolean | null
          name: string
          share_token: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          cover_image_url?: string | null
          created_at?: string
          description?: string | null
          folder_id?: string | null
          id?: string
          is_public?: boolean | null
          name: string
          share_token?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          cover_image_url?: string | null
          created_at?: string
          description?: string | null
          folder_id?: string | null
          id?: string
          is_public?: boolean | null
          name?: string
          share_token?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_library_boards_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "ad_library_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_library_folders: {
        Row: {
          color: string | null
          created_at: string
          description: string | null
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ad_library_saved_ads: {
        Row: {
          ad_format: string | null
          ad_id: string | null
          ad_status: string | null
          advertiser_name: string | null
          advertiser_page_id: string | null
          body_text: string | null
          country_targeting: string[] | null
          created_at: string
          cta_text: string | null
          headline: string | null
          id: string
          landing_page_url: string | null
          media_urls: string[] | null
          notes: string | null
          platform: string | null
          raw_data: Json | null
          source_url: string
          started_running: string | null
          stored_media: Json
          thumbnail_url: string | null
          transcript: string | null
          transcript_status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          ad_format?: string | null
          ad_id?: string | null
          ad_status?: string | null
          advertiser_name?: string | null
          advertiser_page_id?: string | null
          body_text?: string | null
          country_targeting?: string[] | null
          created_at?: string
          cta_text?: string | null
          headline?: string | null
          id?: string
          landing_page_url?: string | null
          media_urls?: string[] | null
          notes?: string | null
          platform?: string | null
          raw_data?: Json | null
          source_url: string
          started_running?: string | null
          stored_media?: Json
          thumbnail_url?: string | null
          transcript?: string | null
          transcript_status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          ad_format?: string | null
          ad_id?: string | null
          ad_status?: string | null
          advertiser_name?: string | null
          advertiser_page_id?: string | null
          body_text?: string | null
          country_targeting?: string[] | null
          created_at?: string
          cta_text?: string | null
          headline?: string | null
          id?: string
          landing_page_url?: string | null
          media_urls?: string[] | null
          notes?: string | null
          platform?: string | null
          raw_data?: Json | null
          source_url?: string
          started_running?: string | null
          stored_media?: Json
          thumbnail_url?: string | null
          transcript?: string | null
          transcript_status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ad_library_tags: {
        Row: {
          color: string | null
          id: string
          name: string
          user_id: string
        }
        Insert: {
          color?: string | null
          id?: string
          name: string
          user_id: string
        }
        Update: {
          color?: string | null
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_conversations: {
        Row: {
          account_id: string | null
          context: Json | null
          created_at: string | null
          id: string
          messages: Json
          updated_at: string | null
          user_id: string
        }
        Insert: {
          account_id?: string | null
          context?: Json | null
          created_at?: string | null
          id?: string
          messages?: Json
          updated_at?: string | null
          user_id: string
        }
        Update: {
          account_id?: string | null
          context?: Json | null
          created_at?: string | null
          id?: string
          messages?: Json
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      ai_insights: {
        Row: {
          account_id: string | null
          analysis: string
          created_at: string
          creative_count: number
          date_range_end: string | null
          date_range_start: string | null
          id: string
          title: string
          total_spend: number
          user_id: string
        }
        Insert: {
          account_id?: string | null
          analysis: string
          created_at?: string
          creative_count?: number
          date_range_end?: string | null
          date_range_start?: string | null
          id?: string
          title?: string
          total_spend?: number
          user_id: string
        }
        Update: {
          account_id?: string | null
          analysis?: string
          created_at?: string
          creative_count?: number
          date_range_end?: string | null
          date_range_start?: string | null
          id?: string
          title?: string
          total_spend?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_insights_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      angle_clusters: {
        Row: {
          account_id: string
          archived_at: string | null
          created_at: string
          customer_language: string[]
          desires: string[]
          id: string
          label: string | null
          objections: string[]
          pains: string[]
          score: number | null
          source: string
          summary: string | null
          supporting_review_ids: string[]
          test_status: string | null
          theme: string | null
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          created_at?: string
          customer_language?: string[]
          desires?: string[]
          id?: string
          label?: string | null
          objections?: string[]
          pains?: string[]
          score?: number | null
          source?: string
          summary?: string | null
          supporting_review_ids?: string[]
          test_status?: string | null
          theme?: string | null
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          created_at?: string
          customer_language?: string[]
          desires?: string[]
          id?: string
          label?: string | null
          objections?: string[]
          pains?: string[]
          score?: number | null
          source?: string
          summary?: string | null
          supporting_review_ids?: string[]
          test_status?: string | null
          theme?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "angle_clusters_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      annotations: {
        Row: {
          account_id: string
          ad_id: string
          created_at: string | null
          created_by: string
          id: string
          image_path: string
          note: string | null
        }
        Insert: {
          account_id: string
          ad_id: string
          created_at?: string | null
          created_by: string
          id?: string
          image_path: string
          note?: string | null
        }
        Update: {
          account_id?: string
          ad_id?: string
          created_at?: string | null
          created_by?: string
          id?: string
          image_path?: string
          note?: string | null
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          created_at: string | null
          expires_at: string | null
          id: string
          is_active: boolean | null
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          permissions: string[] | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          permissions?: string[] | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          permissions?: string[] | null
          user_id?: string
        }
        Relationships: []
      }
      api_rate_limit_counters: {
        Row: {
          key_id: string
          request_count: number
          window_start: string
        }
        Insert: {
          key_id: string
          request_count?: number
          window_start: string
        }
        Update: {
          key_id?: string
          request_count?: number
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_rate_limit_counters_key_id_fkey"
            columns: ["key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      board_items: {
        Row: {
          added_at: string
          board_id: string
          id: string
          item_id: string
          note: string | null
        }
        Insert: {
          added_at?: string
          board_id: string
          id?: string
          item_id: string
          note?: string | null
        }
        Update: {
          added_at?: string
          board_id?: string
          id?: string
          item_id?: string
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "board_items_board_id_fkey"
            columns: ["board_id"]
            isOneToOne: false
            referencedRelation: "boards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "board_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      boards: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          user_id: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      brief_templates: {
        Row: {
          account_id: string | null
          created_at: string | null
          created_by: string | null
          format: string | null
          id: string
          name: string
          sections: Json | null
        }
        Insert: {
          account_id?: string | null
          created_at?: string | null
          created_by?: string | null
          format?: string | null
          id?: string
          name: string
          sections?: Json | null
        }
        Update: {
          account_id?: string | null
          created_at?: string | null
          created_by?: string | null
          format?: string | null
          id?: string
          name?: string
          sections?: Json | null
        }
        Relationships: []
      }
      briefs: {
        Row: {
          account_id: string
          assignee_name: string | null
          content: Json | null
          created_at: string | null
          created_by: string | null
          due_date: string | null
          generation_key: string | null
          id: string
          name: string
          reference_ad_ids: string[] | null
          share_token: string | null
          status: string
          template_id: string | null
        }
        Insert: {
          account_id: string
          assignee_name?: string | null
          content?: Json | null
          created_at?: string | null
          created_by?: string | null
          due_date?: string | null
          generation_key?: string | null
          id?: string
          name: string
          reference_ad_ids?: string[] | null
          share_token?: string | null
          status?: string
          template_id?: string | null
        }
        Update: {
          account_id?: string
          assignee_name?: string | null
          content?: Json | null
          created_at?: string | null
          created_by?: string | null
          due_date?: string | null
          generation_key?: string | null
          id?: string
          name?: string
          reference_ad_ids?: string[] | null
          share_token?: string | null
          status?: string
          template_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "briefs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "brief_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      client_ad_accounts: {
        Row: {
          account_id: string
          client_slug: string
          created_at: string
          created_by: string | null
        }
        Insert: {
          account_id: string
          client_slug: string
          created_at?: string
          created_by?: string | null
        }
        Update: {
          account_id?: string
          client_slug?: string
          created_at?: string
          created_by?: string | null
        }
        Relationships: []
      }
      client_highlights: {
        Row: {
          account_id: string
          created_at: string
          draft_text: string | null
          id: string
          period: string
          published_at: string | null
          published_text: string | null
          status: string
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          draft_text?: string | null
          id?: string
          period: string
          published_at?: string | null
          published_text?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          draft_text?: string | null
          id?: string
          period?: string
          published_at?: string | null
          published_text?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_highlights_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      client_members: {
        Row: {
          client_slug: string
          created_at: string
          created_by: string | null
          user_id: string
        }
        Insert: {
          client_slug: string
          created_at?: string
          created_by?: string | null
          user_id: string
        }
        Update: {
          client_slug?: string
          created_at?: string
          created_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      client_timeline_events: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          event_date: string
          event_type: string
          id: string
          metadata: Json | null
          notes: string | null
          title: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          event_date?: string
          event_type: string
          id?: string
          metadata?: Json | null
          notes?: string | null
          title: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          event_date?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          notes?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_timeline_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      client_transitions: {
        Row: {
          account_added: boolean
          account_id: string
          brief_templates_setup: boolean
          client_user_created: boolean
          contract_signed_at: string | null
          first_report_at: string | null
          first_sync_completed: boolean
          historical_data_notes: string | null
          historical_data_reviewed: boolean
          kickoff_call_at: string | null
          meta_access_granted: boolean
          thirty_day_checkin_at: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_added?: boolean
          account_id: string
          brief_templates_setup?: boolean
          client_user_created?: boolean
          contract_signed_at?: string | null
          first_report_at?: string | null
          first_sync_completed?: boolean
          historical_data_notes?: string | null
          historical_data_reviewed?: boolean
          kickoff_call_at?: string | null
          meta_access_granted?: boolean
          thirty_day_checkin_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_added?: boolean
          account_id?: string
          brief_templates_setup?: boolean
          client_user_created?: boolean
          contract_signed_at?: string | null
          first_report_at?: string | null
          first_sync_completed?: boolean
          historical_data_notes?: string | null
          historical_data_reviewed?: boolean
          kickoff_call_at?: string | null
          meta_access_granted?: boolean
          thirty_day_checkin_at?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_transitions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      competitor_ads: {
        Row: {
          ad_archive_id: string | null
          ad_creative_body: string | null
          competitor_id: string | null
          id: string
          is_active: boolean | null
          platforms: string[] | null
          saved_at: string | null
          started_running: string | null
          thumbnail_url: string | null
          video_url: string | null
        }
        Insert: {
          ad_archive_id?: string | null
          ad_creative_body?: string | null
          competitor_id?: string | null
          id?: string
          is_active?: boolean | null
          platforms?: string[] | null
          saved_at?: string | null
          started_running?: string | null
          thumbnail_url?: string | null
          video_url?: string | null
        }
        Update: {
          ad_archive_id?: string | null
          ad_creative_body?: string | null
          competitor_id?: string | null
          id?: string
          is_active?: boolean | null
          platforms?: string[] | null
          saved_at?: string | null
          started_running?: string | null
          thumbnail_url?: string | null
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "competitor_ads_competitor_id_fkey"
            columns: ["competitor_id"]
            isOneToOne: false
            referencedRelation: "competitors"
            referencedColumns: ["id"]
          },
        ]
      }
      competitors: {
        Row: {
          account_id: string
          brand_name: string
          created_at: string | null
          facebook_page_id: string | null
          facebook_page_name: string | null
          id: string
          notes: string | null
        }
        Insert: {
          account_id: string
          brand_name: string
          created_at?: string | null
          facebook_page_id?: string | null
          facebook_page_name?: string | null
          id?: string
          notes?: string | null
        }
        Update: {
          account_id?: string
          brand_name?: string
          created_at?: string | null
          facebook_page_id?: string | null
          facebook_page_name?: string | null
          id?: string
          notes?: string | null
        }
        Relationships: []
      }
      creative_comments: {
        Row: {
          account_id: string
          ad_id: string
          body: string
          created_at: string | null
          id: string
          is_resolved: boolean | null
          mentions: string[] | null
          parent_id: string | null
          reactions: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          account_id: string
          ad_id: string
          body: string
          created_at?: string | null
          id?: string
          is_resolved?: boolean | null
          mentions?: string[] | null
          parent_id?: string | null
          reactions?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          account_id?: string
          ad_id?: string
          body?: string
          created_at?: string | null
          id?: string
          is_resolved?: boolean | null
          mentions?: string[] | null
          parent_id?: string | null
          reactions?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "creative_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "creative_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      creative_daily_metrics: {
        Row: {
          account_id: string
          ad_id: string
          adds_to_cart: number | null
          clicks: number | null
          cost_per_add_to_cart: number | null
          cpa: number | null
          cpc: number | null
          cpm: number | null
          created_at: string
          ctr: number | null
          date: string
          frequency: number | null
          hold_rate: number | null
          impressions: number | null
          platform: string
          purchase_value: number | null
          purchases: number | null
          roas: number | null
          spend: number | null
          thumb_stop_rate: number | null
          video_avg_play_time: number | null
          video_views: number | null
        }
        Insert: {
          account_id: string
          ad_id: string
          adds_to_cart?: number | null
          clicks?: number | null
          cost_per_add_to_cart?: number | null
          cpa?: number | null
          cpc?: number | null
          cpm?: number | null
          created_at?: string
          ctr?: number | null
          date: string
          frequency?: number | null
          hold_rate?: number | null
          impressions?: number | null
          platform?: string
          purchase_value?: number | null
          purchases?: number | null
          roas?: number | null
          spend?: number | null
          thumb_stop_rate?: number | null
          video_avg_play_time?: number | null
          video_views?: number | null
        }
        Update: {
          account_id?: string
          ad_id?: string
          adds_to_cart?: number | null
          clicks?: number | null
          cost_per_add_to_cart?: number | null
          cpa?: number | null
          cpc?: number | null
          cpm?: number | null
          created_at?: string
          ctr?: number | null
          date?: string
          frequency?: number | null
          hold_rate?: number | null
          impressions?: number | null
          platform?: string
          purchase_value?: number | null
          purchases?: number | null
          roas?: number | null
          spend?: number | null
          thumb_stop_rate?: number | null
          video_avg_play_time?: number | null
          video_views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "creative_daily_metrics_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "creatives"
            referencedColumns: ["ad_id"]
          },
        ]
      }
      creative_type_menu: {
        Row: {
          created_at: string
          id: string
          lane: string
          sort_order: number
          type_name: string
        }
        Insert: {
          created_at?: string
          id?: string
          lane: string
          sort_order?: number
          type_name: string
        }
        Update: {
          created_at?: string
          id?: string
          lane?: string
          sort_order?: number
          type_name?: string
        }
        Relationships: []
      }
      creatives: {
        Row: {
          account_id: string
          ad_id: string
          ad_name: string
          ad_post_url: string | null
          ad_status: string | null
          ad_type: string | null
          adds_to_cart: number | null
          adset_name: string | null
          ai_analysis: string | null
          ai_cta_notes: string | null
          ai_hook_analysis: string | null
          ai_visual_notes: string | null
          analysis_status: string | null
          analysis_error: string | null
          analyzed_at: string | null
          video_length_seconds: number | null
          pain_point: string | null
          promise: string | null
          pain_promise_checked_at: string | null
          campaign_name: string | null
          clicks: number | null
          cost_per_add_to_cart: number | null
          cost_per_result: number
          cpa: number | null
          cpc: number | null
          cpm: number | null
          created_at: string
          created_time: string | null
          creator_id: string | null
          ctr: number | null
          frequency: number | null
          full_res_url: string | null
          hold_rate: number | null
          hook: string | null
          impressions: number | null
          notes: string | null
          parent_ad_id: string | null
          person: string | null
          platform: string
          play_curve: Json | null
          preview_url: string | null
          prior_roas: number | null
          product: string | null
          purchase_value: number | null
          purchases: number | null
          result_count: number
          result_type: string | null
          retention_p100: number | null
          retention_p25: number | null
          retention_p50: number | null
          retention_p75: number | null
          roas: number | null
          scheduled_launch_date: string | null
          spend: number | null
          style: string | null
          tag_source: string
          theme: string | null
          thumb_retry_after: string | null
          thumb_retry_count: number
          thumb_stop_rate: number | null
          thumbnail_storage_path: string | null
          thumbnail_url: string | null
          unique_code: string | null
          updated_at: string
          version: number | null
          video_avg_play_time: number | null
          video_retry_after: string | null
          video_retry_count: number
          video_url: string | null
          video_views: number | null
          ad_format: string | null
          brand_name: string | null
          copywriting_framework: string | null
          cta_formula: string | null
          cta_type: string | null
          fill_in_blank_script: string | null
          framework_json: Json | null
          hook_formula: string | null
          hook_text: string | null
          hook_text_saved: boolean
          hook_type: string | null
          hook_verbal: string | null
          hook_verbal_saved: boolean
          hook_visual: string | null
          hook_visual_saved: boolean
          industry: string | null
          target_audience: string | null
          transcript: string | null
          transcript_status: string
          value_structure: string | null
          angle_id: string | null
          body: string | null
          creative_lane: string | null
          creative_type: string | null
        }
        Insert: {
          account_id: string
          ad_id: string
          ad_name: string
          ad_post_url?: string | null
          ad_status?: string | null
          ad_type?: string | null
          adds_to_cart?: number | null
          adset_name?: string | null
          ai_analysis?: string | null
          ai_cta_notes?: string | null
          ai_hook_analysis?: string | null
          ai_visual_notes?: string | null
          analysis_status?: string | null
          analysis_error?: string | null
          analyzed_at?: string | null
          video_length_seconds?: number | null
          pain_point?: string | null
          promise?: string | null
          pain_promise_checked_at?: string | null
          campaign_name?: string | null
          clicks?: number | null
          cost_per_add_to_cart?: number | null
          cost_per_result?: number
          cpa?: number | null
          cpc?: number | null
          cpm?: number | null
          created_at?: string
          created_time?: string | null
          creator_id?: string | null
          ctr?: number | null
          frequency?: number | null
          full_res_url?: string | null
          hold_rate?: number | null
          hook?: string | null
          impressions?: number | null
          notes?: string | null
          parent_ad_id?: string | null
          person?: string | null
          platform?: string
          play_curve?: Json | null
          preview_url?: string | null
          prior_roas?: number | null
          product?: string | null
          purchase_value?: number | null
          purchases?: number | null
          result_count?: number
          result_type?: string | null
          retention_p100?: number | null
          retention_p25?: number | null
          retention_p50?: number | null
          retention_p75?: number | null
          roas?: number | null
          scheduled_launch_date?: string | null
          spend?: number | null
          style?: string | null
          tag_source?: string
          theme?: string | null
          thumb_retry_after?: string | null
          thumb_retry_count?: number
          thumb_stop_rate?: number | null
          thumbnail_storage_path?: string | null
          thumbnail_url?: string | null
          unique_code?: string | null
          updated_at?: string
          version?: number | null
          video_avg_play_time?: number | null
          video_retry_after?: string | null
          video_retry_count?: number
          video_url?: string | null
          video_views?: number | null
          ad_format?: string | null
          brand_name?: string | null
          copywriting_framework?: string | null
          cta_formula?: string | null
          cta_type?: string | null
          fill_in_blank_script?: string | null
          framework_json?: Json | null
          hook_formula?: string | null
          hook_text?: string | null
          hook_text_saved?: boolean
          hook_type?: string | null
          hook_verbal?: string | null
          hook_verbal_saved?: boolean
          hook_visual?: string | null
          hook_visual_saved?: boolean
          industry?: string | null
          target_audience?: string | null
          transcript?: string | null
          transcript_status?: string
          value_structure?: string | null
          angle_id?: string | null
          body?: string | null
          creative_lane?: string | null
          creative_type?: string | null
        }
        Update: {
          account_id?: string
          ad_id?: string
          ad_name?: string
          ad_post_url?: string | null
          ad_status?: string | null
          ad_type?: string | null
          adds_to_cart?: number | null
          adset_name?: string | null
          ai_analysis?: string | null
          ai_cta_notes?: string | null
          ai_hook_analysis?: string | null
          ai_visual_notes?: string | null
          analysis_status?: string | null
          analysis_error?: string | null
          analyzed_at?: string | null
          video_length_seconds?: number | null
          pain_point?: string | null
          promise?: string | null
          pain_promise_checked_at?: string | null
          campaign_name?: string | null
          clicks?: number | null
          cost_per_add_to_cart?: number | null
          cost_per_result?: number
          cpa?: number | null
          cpc?: number | null
          cpm?: number | null
          created_at?: string
          created_time?: string | null
          creator_id?: string | null
          ctr?: number | null
          frequency?: number | null
          full_res_url?: string | null
          hold_rate?: number | null
          hook?: string | null
          impressions?: number | null
          notes?: string | null
          parent_ad_id?: string | null
          person?: string | null
          platform?: string
          play_curve?: Json | null
          preview_url?: string | null
          prior_roas?: number | null
          product?: string | null
          purchase_value?: number | null
          purchases?: number | null
          result_count?: number
          result_type?: string | null
          retention_p100?: number | null
          retention_p25?: number | null
          retention_p50?: number | null
          retention_p75?: number | null
          roas?: number | null
          scheduled_launch_date?: string | null
          spend?: number | null
          style?: string | null
          tag_source?: string
          theme?: string | null
          thumb_retry_after?: string | null
          thumb_retry_count?: number
          thumb_stop_rate?: number | null
          thumbnail_storage_path?: string | null
          thumbnail_url?: string | null
          unique_code?: string | null
          updated_at?: string
          version?: number | null
          video_avg_play_time?: number | null
          video_retry_after?: string | null
          video_retry_count?: number
          video_url?: string | null
          video_views?: number | null
          ad_format?: string | null
          brand_name?: string | null
          copywriting_framework?: string | null
          cta_formula?: string | null
          cta_type?: string | null
          fill_in_blank_script?: string | null
          framework_json?: Json | null
          hook_formula?: string | null
          hook_text?: string | null
          hook_text_saved?: boolean
          hook_type?: string | null
          hook_verbal?: string | null
          hook_verbal_saved?: boolean
          hook_visual?: string | null
          hook_visual_saved?: boolean
          industry?: string | null
          target_audience?: string | null
          transcript?: string | null
          transcript_status?: string
          value_structure?: string | null
          angle_id?: string | null
          body?: string | null
          creative_lane?: string | null
          creative_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creatives_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creatives_angle_id_fkey"
            columns: ["angle_id"]
            isOneToOne: false
            referencedRelation: "angle_clusters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creatives_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "creators"
            referencedColumns: ["id"]
          },
        ]
      }
      creators: {
        Row: {
          account_id: string
          contract_end: string | null
          contract_start: string | null
          created_at: string | null
          deal_type: string | null
          handle: string | null
          id: string
          name: string
          notes: string | null
          platform: string | null
          rate: string | null
          type: string | null
          wl_page_id: string | null
          wl_page_name: string | null
          wl_status: string | null
        }
        Insert: {
          account_id: string
          contract_end?: string | null
          contract_start?: string | null
          created_at?: string | null
          deal_type?: string | null
          handle?: string | null
          id?: string
          name: string
          notes?: string | null
          platform?: string | null
          rate?: string | null
          type?: string | null
          wl_page_id?: string | null
          wl_page_name?: string | null
          wl_status?: string | null
        }
        Update: {
          account_id?: string
          contract_end?: string | null
          contract_start?: string | null
          created_at?: string | null
          deal_type?: string | null
          handle?: string | null
          id?: string
          name?: string
          notes?: string | null
          platform?: string | null
          rate?: string | null
          type?: string | null
          wl_page_id?: string | null
          wl_page_name?: string | null
          wl_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creators_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_reviews: {
        Row: {
          account_id: string
          author: string | null
          created_at: string
          id: string
          rating: number | null
          raw: Json | null
          review_text: string | null
          reviewed_at: string | null
          source: string | null
          source_identifier: string | null
          source_url: string | null
        }
        Insert: {
          account_id: string
          author?: string | null
          created_at?: string
          id?: string
          rating?: number | null
          raw?: Json | null
          review_text?: string | null
          reviewed_at?: string | null
          source?: string | null
          source_identifier?: string | null
          source_url?: string | null
        }
        Update: {
          account_id?: string
          author?: string | null
          created_at?: string
          id?: string
          rating?: number | null
          raw?: Json | null
          review_text?: string | null
          reviewed_at?: string | null
          source?: string | null
          source_identifier?: string | null
          source_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_reviews_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      durable_jobs: {
        Row: {
          attempts: number
          available_at: string
          client_slug: string | null
          created_at: string
          dedupe_key: string
          engagement_id: string | null
          fence: number
          id: string
          kind: string
          last_error: string | null
          lease_owner: string | null
          lease_until: string | null
          max_attempts: number
          payload: Json
          receipt: Json | null
          send_started_fence: number | null
          state: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          available_at?: string
          client_slug?: string | null
          created_at?: string
          dedupe_key: string
          engagement_id?: string | null
          fence?: number
          id?: string
          kind: string
          last_error?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          max_attempts?: number
          payload?: Json
          receipt?: Json | null
          send_started_fence?: number | null
          state?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          available_at?: string
          client_slug?: string | null
          created_at?: string
          dedupe_key?: string
          engagement_id?: string | null
          fence?: number
          id?: string
          kind?: string
          last_error?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          max_attempts?: number
          payload?: Json
          receipt?: Json | null
          send_started_fence?: number | null
          state?: string
          updated_at?: string
        }
        Relationships: []
      }
      engagement_notes: {
        Row: {
          engagement_id: string
          notes: string | null
          purchase_reference: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          engagement_id: string
          notes?: string | null
          purchase_reference?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          engagement_id?: string
          notes?: string | null
          purchase_reference?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      engagements: {
        Row: {
          client_slug: string
          created_at: string
          created_by: string | null
          cycle_number: number
          day30_date: string | null
          day45_date: string | null
          engagement_type: string
          id: string
          start_date: string | null
          status: string
          updated_at: string
        }
        Insert: {
          client_slug: string
          created_at?: string
          created_by?: string | null
          cycle_number: number
          engagement_type?: string
          id?: string
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          client_slug?: string
          created_at?: string
          created_by?: string | null
          cycle_number?: number
          engagement_type?: string
          id?: string
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      goodo_os_workspace_users: {
        Row: {
          active: boolean
          auth_subject: string | null
          client_ids: string[]
          display_name: string | null
          email: string | null
          id: string
          imported_at: string
          role: string
        }
        Insert: {
          active?: boolean
          auth_subject?: string | null
          client_ids?: string[]
          display_name?: string | null
          email?: string | null
          id: string
          imported_at?: string
          role: string
        }
        Update: {
          active?: boolean
          auth_subject?: string | null
          client_ids?: string[]
          display_name?: string | null
          email?: string | null
          id?: string
          imported_at?: string
          role?: string
        }
        Relationships: []
      }
      growth_dashboard_data: {
        Row: {
          data: Json
          key: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          data?: Json
          key: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          data?: Json
          key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      health_checks: {
        Row: {
          checked_at: string
          duration_ms: number | null
          findings: Json
          id: number
          status: string
          summary: Json
        }
        Insert: {
          checked_at?: string
          duration_ms?: number | null
          findings?: Json
          id?: never
          status?: string
          summary?: Json
        }
        Update: {
          checked_at?: string
          duration_ms?: number | null
          findings?: Json
          id?: never
          status?: string
          summary?: Json
        }
        Relationships: []
      }
      hooks: {
        Row: {
          account_id: string | null
          avg_hook_rate: number | null
          category: string
          created_at: string | null
          created_by: string | null
          hook_text: string
          id: string
          source_ad_id: string | null
          tags: string[] | null
          usage_count: number | null
        }
        Insert: {
          account_id?: string | null
          avg_hook_rate?: number | null
          category: string
          created_at?: string | null
          created_by?: string | null
          hook_text: string
          id?: string
          source_ad_id?: string | null
          tags?: string[] | null
          usage_count?: number | null
        }
        Update: {
          account_id?: string | null
          avg_hook_rate?: number | null
          category?: string
          created_at?: string | null
          created_by?: string | null
          hook_text?: string
          id?: string
          source_ad_id?: string | null
          tags?: string[] | null
          usage_count?: number | null
        }
        Relationships: []
      }
      inspiration_frameworks: {
        Row: {
          copywriting_framework: string | null
          created_at: string
          cta_formula: string | null
          cta_type: string | null
          fill_in_blank_script: string | null
          framework_json: Json | null
          hook_formula: string | null
          hook_text: string | null
          hook_type: string | null
          hook_verbal: string | null
          hook_visual: string | null
          id: string
          item_id: string
          value_structure: string | null
        }
        Insert: {
          copywriting_framework?: string | null
          created_at?: string
          cta_formula?: string | null
          cta_type?: string | null
          fill_in_blank_script?: string | null
          framework_json?: Json | null
          hook_formula?: string | null
          hook_text?: string | null
          hook_type?: string | null
          hook_verbal?: string | null
          hook_visual?: string | null
          id?: string
          item_id: string
          value_structure?: string | null
        }
        Update: {
          copywriting_framework?: string | null
          created_at?: string
          cta_formula?: string | null
          cta_type?: string | null
          fill_in_blank_script?: string | null
          framework_json?: Json | null
          hook_formula?: string | null
          hook_text?: string | null
          hook_type?: string | null
          hook_verbal?: string | null
          hook_visual?: string | null
          id?: string
          item_id?: string
          value_structure?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inspiration_frameworks_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      inspiration_items: {
        Row: {
          ad_archive_id: string | null
          ad_body_text: string | null
          ad_format: string | null
          brand_name: string | null
          created_at: string
          creator_handle: string | null
          error_message: string | null
          file_path: string | null
          hook_text_saved: boolean
          hook_verbal_saved: boolean
          hook_visual_saved: boolean
          id: string
          industry: string | null
          is_featured: boolean
          performance_snapshot: Json | null
          platform: string | null
          saved_by: string | null
          script_analysis: string | null
          share_token: string | null
          shared_at: string | null
          source_account_id: string | null
          source_ad_id: string | null
          source_url: string | null
          status: string
          target_audience: string | null
          thumbnail_path: string | null
          thumbnail_url: string | null
          title: string | null
          user_id: string
          video_url: string | null
          visual_analysis: string | null
        }
        Insert: {
          ad_archive_id?: string | null
          ad_body_text?: string | null
          ad_format?: string | null
          brand_name?: string | null
          created_at?: string
          creator_handle?: string | null
          error_message?: string | null
          file_path?: string | null
          hook_text_saved?: boolean
          hook_verbal_saved?: boolean
          hook_visual_saved?: boolean
          id?: string
          industry?: string | null
          is_featured?: boolean
          performance_snapshot?: Json | null
          platform?: string | null
          saved_by?: string | null
          script_analysis?: string | null
          share_token?: string | null
          shared_at?: string | null
          source_account_id?: string | null
          source_ad_id?: string | null
          source_url?: string | null
          status?: string
          target_audience?: string | null
          thumbnail_path?: string | null
          thumbnail_url?: string | null
          title?: string | null
          user_id: string
          video_url?: string | null
          visual_analysis?: string | null
        }
        Update: {
          ad_archive_id?: string | null
          ad_body_text?: string | null
          ad_format?: string | null
          brand_name?: string | null
          created_at?: string
          creator_handle?: string | null
          error_message?: string | null
          file_path?: string | null
          hook_text_saved?: boolean
          hook_verbal_saved?: boolean
          hook_visual_saved?: boolean
          id?: string
          industry?: string | null
          is_featured?: boolean
          performance_snapshot?: Json | null
          platform?: string | null
          saved_by?: string | null
          script_analysis?: string | null
          share_token?: string | null
          shared_at?: string | null
          source_account_id?: string | null
          source_ad_id?: string | null
          source_url?: string | null
          status?: string
          target_audience?: string | null
          thumbnail_path?: string | null
          thumbnail_url?: string | null
          title?: string | null
          user_id?: string
          video_url?: string | null
          visual_analysis?: string | null
        }
        Relationships: []
      }
      inspiration_tags: {
        Row: {
          item_id: string
          tag: string
        }
        Insert: {
          item_id: string
          tag: string
        }
        Update: {
          item_id?: string
          tag?: string
        }
        Relationships: [
          {
            foreignKeyName: "inspiration_tags_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      inspiration_transcripts: {
        Row: {
          cleaned_script: string | null
          created_at: string
          duration_seconds: number | null
          id: string
          item_id: string
          raw_transcript: string | null
          word_count: number | null
        }
        Insert: {
          cleaned_script?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          item_id: string
          raw_transcript?: string | null
          word_count?: number | null
        }
        Update: {
          cleaned_script?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          item_id?: string
          raw_transcript?: string | null
          word_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inspiration_transcripts_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      item_embeddings: {
        Row: {
          created_at: string
          embedding: string | null
          item_id: string
          model: string
        }
        Insert: {
          created_at?: string
          embedding?: string | null
          item_id: string
          model?: string
        }
        Update: {
          created_at?: string
          embedding?: string | null
          item_id?: string
          model?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_embeddings_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      job_audit: {
        Row: {
          action: string
          actor: string
          created_at: string
          detail: Json
          fence: number
          id: number
          job_id: string
        }
        Insert: {
          action: string
          actor: string
          created_at?: string
          detail?: Json
          fence: number
          job_id: string
        }
        Update: {
          action?: string
          actor?: string
          created_at?: string
          detail?: Json
          fence?: number
          job_id?: string
        }
        Relationships: []
      }
      media_refresh_logs: {
        Row: {
          account_id: string
          api_errors: string | null
          completed_at: string | null
          current_phase: number
          duration_ms: number | null
          id: number
          started_at: string
          status: string
          thumbs_cached: number | null
          thumbs_failed: number | null
          thumbs_total: number | null
          videos_cached: number | null
          videos_failed: number | null
          videos_total: number | null
        }
        Insert: {
          account_id?: string
          api_errors?: string | null
          completed_at?: string | null
          current_phase?: number
          duration_ms?: number | null
          id?: never
          started_at?: string
          status?: string
          thumbs_cached?: number | null
          thumbs_failed?: number | null
          thumbs_total?: number | null
          videos_cached?: number | null
          videos_failed?: number | null
          videos_total?: number | null
        }
        Update: {
          account_id?: string
          api_errors?: string | null
          completed_at?: string | null
          current_phase?: number
          duration_ms?: number | null
          id?: never
          started_at?: string
          status?: string
          thumbs_cached?: number | null
          thumbs_failed?: number | null
          thumbs_total?: number | null
          videos_cached?: number | null
          videos_failed?: number | null
          videos_total?: number | null
        }
        Relationships: []
      }
      meeting_recap_items: {
        Row: {
          citations: Json
          created_at: string
          date_status: string
          date_text: string | null
          date_value: string | null
          id: string
          item_hash: string
          kind: string
          missing_information: Json
          position: number
          proposed_action: string | null
          recap_id: string
          summary: string
        }
        Insert: {
          citations: Json
          created_at?: string
          date_status: string
          date_text?: string | null
          date_value?: string | null
          id?: string
          item_hash: string
          kind: string
          missing_information?: Json
          position: number
          proposed_action?: string | null
          recap_id: string
          summary: string
        }
        Update: {
          citations?: Json
          created_at?: string
          date_status?: string
          date_text?: string | null
          date_value?: string | null
          id?: string
          item_hash?: string
          kind?: string
          missing_information?: Json
          position?: number
          proposed_action?: string | null
          recap_id?: string
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "meeting_recap_items_recap_id_fkey"
            columns: ["recap_id"]
            isOneToOne: false
            referencedRelation: "meeting_recaps"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_recap_reviews: {
        Row: {
          confirmed_item_hash: string
          created_at: string
          decision: string
          id: string
          item_id: string
          note: string
          reviewer_id: string
        }
        Insert: {
          confirmed_item_hash: string
          created_at?: string
          decision: string
          id?: string
          item_id: string
          note: string
          reviewer_id?: string
        }
        Update: {
          confirmed_item_hash?: string
          created_at?: string
          decision?: string
          id?: string
          item_id?: string
          note?: string
          reviewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meeting_recap_reviews_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "meeting_recap_items"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_recaps: {
        Row: {
          clean_excerpts: number
          client_slug: string
          created_at: string
          engagement_id: string | null
          evidence_status: string | null
          id: string
          limitation: string | null
          meeting_started_at: string | null
          model: string | null
          rejected_candidates: number
          requested_by: string
          source_version: string | null
          status: string
          transcript_id: string
          withheld_excerpts: number
        }
        Insert: {
          clean_excerpts?: number
          client_slug: string
          created_at?: string
          engagement_id?: string | null
          evidence_status?: string | null
          id?: string
          limitation?: string | null
          meeting_started_at?: string | null
          model?: string | null
          rejected_candidates?: number
          requested_by: string
          source_version?: string | null
          status: string
          transcript_id: string
          withheld_excerpts?: number
        }
        Update: {
          clean_excerpts?: number
          client_slug?: string
          created_at?: string
          engagement_id?: string | null
          evidence_status?: string | null
          id?: string
          limitation?: string | null
          meeting_started_at?: string | null
          model?: string | null
          rejected_candidates?: number
          requested_by?: string
          source_version?: string | null
          status?: string
          transcript_id?: string
          withheld_excerpts?: number
        }
        Relationships: [
          {
            foreignKeyName: "meeting_recaps_client_slug_fkey"
            columns: ["client_slug"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "meeting_recaps_engagement_id_fkey"
            columns: ["engagement_id"]
            isOneToOne: false
            referencedRelation: "engagements"
            referencedColumns: ["id"]
          },
        ]
      }
      moodboard_items: {
        Row: {
          ad_id: string | null
          caption: string | null
          competitor_ad_id: string | null
          created_at: string | null
          id: string
          moodboard_id: string
          position: number | null
          thumbnail_url: string | null
          type: string
          url: string | null
        }
        Insert: {
          ad_id?: string | null
          caption?: string | null
          competitor_ad_id?: string | null
          created_at?: string | null
          id?: string
          moodboard_id: string
          position?: number | null
          thumbnail_url?: string | null
          type: string
          url?: string | null
        }
        Update: {
          ad_id?: string | null
          caption?: string | null
          competitor_ad_id?: string | null
          created_at?: string | null
          id?: string
          moodboard_id?: string
          position?: number | null
          thumbnail_url?: string | null
          type?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "moodboard_items_moodboard_id_fkey"
            columns: ["moodboard_id"]
            isOneToOne: false
            referencedRelation: "moodboards"
            referencedColumns: ["id"]
          },
        ]
      }
      moodboards: {
        Row: {
          account_id: string | null
          created_at: string | null
          created_by: string
          description: string | null
          id: string
          is_shared: boolean | null
          name: string
          share_token: string | null
        }
        Insert: {
          account_id?: string | null
          created_at?: string | null
          created_by: string
          description?: string | null
          id?: string
          is_shared?: boolean | null
          name: string
          share_token?: string | null
        }
        Update: {
          account_id?: string | null
          created_at?: string | null
          created_by?: string
          description?: string | null
          id?: string
          is_shared?: boolean | null
          name?: string
          share_token?: string | null
        }
        Relationships: []
      }
      name_mappings: {
        Row: {
          account_id: string
          ad_name: string | null
          ad_type: string | null
          created_at: string
          created_by: string | null
          hook: string | null
          id: string
          person: string | null
          product: string | null
          source: string
          style: string | null
          theme: string | null
          unique_code: string
          updated_at: string
        }
        Insert: {
          account_id: string
          ad_name?: string | null
          ad_type?: string | null
          created_at?: string
          created_by?: string | null
          hook?: string | null
          id?: string
          person?: string | null
          product?: string | null
          source?: string
          style?: string | null
          theme?: string | null
          unique_code: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          ad_name?: string | null
          ad_type?: string | null
          created_at?: string
          created_by?: string | null
          hook?: string | null
          id?: string
          person?: string | null
          product?: string | null
          source?: string
          style?: string | null
          theme?: string | null
          unique_code?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "name_mappings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      naming_convention_segments: {
        Row: {
          convention_id: string
          created_at: string
          created_by: string | null
          dimension: string
          id: string
          position: number
          required: boolean
          updated_at: string
        }
        Insert: {
          convention_id: string
          created_at?: string
          dimension: string
          id?: string
          position: number
          required?: boolean
          updated_at?: string
        }
        Update: {
          convention_id?: string
          created_at?: string
          dimension?: string
          id?: string
          position?: number
          required?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "naming_convention_segments_convention_id_fkey"
            columns: ["convention_id"]
            isOneToOne: false
            referencedRelation: "naming_conventions"
            referencedColumns: ["id"]
          },
        ]
      }
      naming_convention_vocab: {
        Row: {
          aliases: string[]
          canonical: string
          convention_id: string
          created_at: string
          dimension: string
          id: string
          updated_at: string
        }
        Insert: {
          aliases?: string[]
          canonical: string
          convention_id: string
          created_at?: string
          dimension: string
          id?: string
          updated_at?: string
        }
        Update: {
          aliases?: string[]
          canonical?: string
          convention_id?: string
          created_at?: string
          dimension?: string
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "naming_convention_vocab_convention_id_fkey"
            columns: ["convention_id"]
            isOneToOne: false
            referencedRelation: "naming_conventions"
            referencedColumns: ["id"]
          },
        ]
      }
      naming_conventions: {
        Row: {
          account_id: string | null
          created_at: string
          id: string
          separator: string
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          created_at?: string
          id?: string
          separator?: string
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          created_at?: string
          id?: string
          separator?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "naming_conventions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          account_id: string | null
          body: string | null
          created_at: string | null
          id: string
          read: boolean | null
          title: string
          type: string | null
          user_id: string
        }
        Insert: {
          account_id?: string | null
          body?: string | null
          created_at?: string | null
          id?: string
          read?: boolean | null
          title: string
          type?: string | null
          user_id: string
        }
        Update: {
          account_id?: string | null
          body?: string | null
          created_at?: string | null
          id?: string
          read?: boolean | null
          title?: string
          type?: string | null
          user_id?: string
        }
        Relationships: []
      }
      outbound_switches: {
        Row: {
          enabled: boolean
          name: string
          note: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          enabled?: boolean
          name: string
          note?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          name?: string
          note?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      performance_changelog: {
        Row: {
          account_id: string
          ad_id: string | null
          created_at: string | null
          created_by: string | null
          description: string
          event_type: string
          id: string
          metadata: Json | null
          new_value: number | null
          old_value: number | null
        }
        Insert: {
          account_id: string
          ad_id?: string | null
          created_at?: string | null
          created_by?: string | null
          description: string
          event_type: string
          id?: string
          metadata?: Json | null
          new_value?: number | null
          old_value?: number | null
        }
        Update: {
          account_id?: string
          ad_id?: string | null
          created_at?: string | null
          created_by?: string | null
          description?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          new_value?: number | null
          old_value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "performance_changelog_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "performance_changelog_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "creatives"
            referencedColumns: ["ad_id"]
          },
        ]
      }
      performance_stories: {
        Row: {
          account_id: string
          content: string
          created_at: string
          id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          content?: string
          created_at?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          content?: string
          created_at?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "performance_stories_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      pipeline_tasks: {
        Row: {
          account_id: string | null
          clickup_task_id: string
          client_slug: string
          content_type: string | null
          due_date: string | null
          id: string
          stage: string
          synced_at: string
          task_name: string | null
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          clickup_task_id: string
          client_slug: string
          content_type?: string | null
          due_date?: string | null
          id?: string
          stage: string
          synced_at?: string
          task_name?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          clickup_task_id?: string
          client_slug?: string
          content_type?: string | null
          due_date?: string | null
          id?: string
          stage?: string
          synced_at?: string
          task_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_tasks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pipeline_tasks_client_slug_fkey"
            columns: ["client_slug"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["slug"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      reminders: {
        Row: {
          body: string
          cancel_reason: string | null
          client_slug: string | null
          created_at: string
          created_by: string | null
          dedupe_key: string | null
          destination_id: string
          due_at: string
          engagement_id: string | null
          id: string
          job_id: string | null
          kind: string
          state: string
          updated_at: string
        }
        Insert: {
          body: string
          cancel_reason?: string | null
          client_slug?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          destination_id: string
          due_at: string
          engagement_id?: string | null
          id?: string
          job_id?: string | null
          kind: string
          state?: string
          updated_at?: string
        }
        Update: {
          body?: string
          cancel_reason?: string | null
          client_slug?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          destination_id?: string
          due_at?: string
          engagement_id?: string | null
          id?: string
          job_id?: string | null
          kind?: string
          state?: string
          updated_at?: string
        }
        Relationships: []
      }
      report_schedules: {
        Row: {
          account_id: string
          cadence: string
          created_at: string
          date_range_days: number
          deliver_to_app: boolean
          deliver_to_slack: boolean
          enabled: boolean
          id: string
          report_name_template: string
          updated_at: string
        }
        Insert: {
          account_id: string
          cadence: string
          created_at?: string
          date_range_days?: number
          deliver_to_app?: boolean
          deliver_to_slack?: boolean
          enabled?: boolean
          id?: string
          report_name_template?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          cadence?: string
          created_at?: string
          date_range_days?: number
          deliver_to_app?: boolean
          deliver_to_slack?: boolean
          enabled?: boolean
          id?: string
          report_name_template?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_schedules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      report_templates: {
        Row: {
          created_at: string | null
          created_by: string | null
          description: string | null
          id: string
          is_default: boolean | null
          name: string
          sections: Json
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_default?: boolean | null
          name: string
          sections?: Json
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          id?: string
          is_default?: boolean | null
          name?: string
          sections?: Json
        }
        Relationships: []
      }
      reports: {
        Row: {
          account_id: string | null
          average_cpa: number | null
          average_ctr: number | null
          blended_roas: number | null
          bottom_performers: string | null
          created_at: string
          creative_count: number | null
          date_range_days: number | null
          date_range_end: string | null
          date_range_start: string | null
          diag_all_weak: number
          diag_landing_page: number
          diag_total_diagnosed: number
          diag_weak_body: number
          diag_weak_cta: number
          diag_weak_cta_image: number
          diag_weak_hook: number
          diag_weak_hook_body: number
          id: string
          is_public: boolean
          iteration_suggestions: string | null
          portfolio_account_ids: string[] | null
          report_name: string
          report_type: string
          sections: Json | null
          snapshot: Json | null
          tags_csv_count: number | null
          tags_manual_count: number | null
          tags_parsed_count: number | null
          tags_untagged_count: number | null
          top_performers: string | null
          total_spend: number | null
          win_rate: number | null
          win_rate_bof: number | null
          win_rate_mof: number | null
          win_rate_tof: number | null
        }
        Insert: {
          account_id?: string | null
          average_cpa?: number | null
          average_ctr?: number | null
          blended_roas?: number | null
          bottom_performers?: string | null
          created_at?: string
          creative_count?: number | null
          date_range_days?: number | null
          date_range_end?: string | null
          date_range_start?: string | null
          diag_all_weak?: number
          diag_landing_page?: number
          diag_total_diagnosed?: number
          diag_weak_body?: number
          diag_weak_cta?: number
          diag_weak_cta_image?: number
          diag_weak_hook?: number
          diag_weak_hook_body?: number
          id?: string
          is_public?: boolean
          iteration_suggestions?: string | null
          portfolio_account_ids?: string[] | null
          report_name: string
          report_type?: string
          sections?: Json | null
          snapshot?: Json | null
          tags_csv_count?: number | null
          tags_manual_count?: number | null
          tags_parsed_count?: number | null
          tags_untagged_count?: number | null
          top_performers?: string | null
          total_spend?: number | null
          win_rate?: number | null
          win_rate_bof?: number | null
          win_rate_mof?: number | null
          win_rate_tof?: number | null
        }
        Update: {
          account_id?: string | null
          average_cpa?: number | null
          average_ctr?: number | null
          blended_roas?: number | null
          bottom_performers?: string | null
          created_at?: string
          creative_count?: number | null
          date_range_days?: number | null
          date_range_end?: string | null
          date_range_start?: string | null
          diag_all_weak?: number
          diag_landing_page?: number
          diag_total_diagnosed?: number
          diag_weak_body?: number
          diag_weak_cta?: number
          diag_weak_cta_image?: number
          diag_weak_hook?: number
          diag_weak_hook_body?: number
          id?: string
          is_public?: boolean
          iteration_suggestions?: string | null
          portfolio_account_ids?: string[] | null
          report_name?: string
          report_type?: string
          sections?: Json | null
          snapshot?: Json | null
          tags_csv_count?: number | null
          tags_manual_count?: number | null
          tags_parsed_count?: number | null
          tags_untagged_count?: number | null
          top_performers?: string | null
          total_spend?: number | null
          win_rate?: number | null
          win_rate_bof?: number | null
          win_rate_mof?: number | null
          win_rate_tof?: number | null
        }
        Relationships: []
      }
      saved_views: {
        Row: {
          config: Json
          created_at: string
          description: string | null
          id: string
          is_shared: boolean | null
          name: string
          pinned: boolean | null
          sort_order: number
          updated_at: string
          user_id: string
        }
        Insert: {
          config?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_shared?: boolean | null
          name: string
          pinned?: boolean | null
          sort_order?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          config?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_shared?: boolean | null
          name?: string
          pinned?: boolean | null
          sort_order?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      score_history: {
        Row: {
          account_id: string
          ad_id: string
          ctr_component: number | null
          fatigue_component: number | null
          hook_rate_component: number | null
          id: string
          momentum_component: number | null
          recorded_at: string | null
          roas_component: number | null
          score: number
          spend_efficiency_component: number | null
        }
        Insert: {
          account_id: string
          ad_id: string
          ctr_component?: number | null
          fatigue_component?: number | null
          hook_rate_component?: number | null
          id?: string
          momentum_component?: number | null
          recorded_at?: string | null
          roas_component?: number | null
          score: number
          spend_efficiency_component?: number | null
        }
        Update: {
          account_id?: string
          ad_id?: string
          ctr_component?: number | null
          fatigue_component?: number | null
          hook_rate_component?: number | null
          id?: string
          momentum_component?: number | null
          recorded_at?: string | null
          roas_component?: number | null
          score?: number
          spend_efficiency_component?: number | null
        }
        Relationships: []
      }
      segments: {
        Row: {
          account_id: string | null
          color: string | null
          created_at: string | null
          created_by: string
          description: string | null
          filter_config: Json
          id: string
          is_shared: boolean | null
          name: string
        }
        Insert: {
          account_id?: string | null
          color?: string | null
          created_at?: string | null
          created_by: string
          description?: string | null
          filter_config?: Json
          id?: string
          is_shared?: boolean | null
          name: string
        }
        Update: {
          account_id?: string | null
          color?: string | null
          created_at?: string | null
          created_by?: string
          description?: string | null
          filter_config?: Json
          id?: string
          is_shared?: boolean | null
          name?: string
        }
        Relationships: []
      }
      settings: {
        Row: {
          key: string
          updated_at: string
          value: string | null
        }
        Insert: {
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
      slack_connections: {
        Row: {
          bot_token: string
          created_at: string
          id: string
          signing_secret: string
          team_id: string
          team_name: string
          user_id: string
        }
        Insert: {
          bot_token: string
          created_at?: string
          id?: string
          signing_secret: string
          team_id: string
          team_name: string
          user_id: string
        }
        Update: {
          bot_token?: string
          created_at?: string
          id?: string
          signing_secret?: string
          team_id?: string
          team_name?: string
          user_id?: string
        }
        Relationships: []
      }
      slack_destinations: {
        Row: {
          active: boolean
          channel_id: string
          client_slug: string | null
          created_at: string
          created_by: string | null
          id: string
          label: string
          owner_confirmed: boolean
          purpose: string
          quiet_end_minute: number
          quiet_start_minute: number
          quiet_timezone: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          channel_id: string
          client_slug?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          label: string
          owner_confirmed?: boolean
          purpose: string
          quiet_end_minute?: number
          quiet_start_minute?: number
          quiet_timezone?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          channel_id?: string
          client_slug?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string
          owner_confirmed?: boolean
          purpose?: string
          quiet_end_minute?: number
          quiet_start_minute?: number
          quiet_timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      source_mappings: {
        Row: {
          active: boolean
          client_slug: string
          created_at: string
          created_by: string | null
          engagement_id: string | null
          external_id: string
          id: string
          kind: string
          label: string | null
          provider: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          client_slug: string
          created_at?: string
          created_by?: string | null
          engagement_id?: string | null
          external_id: string
          id?: string
          kind: string
          label?: string | null
          provider: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          client_slug?: string
          created_at?: string
          created_by?: string | null
          engagement_id?: string | null
          external_id?: string
          id?: string
          kind?: string
          label?: string | null
          provider?: string
          updated_at?: string
        }
        Relationships: []
      }
      split_test_variants: {
        Row: {
          ad_id: string
          id: string
          label: string
          test_id: string
        }
        Insert: {
          ad_id: string
          id?: string
          label: string
          test_id: string
        }
        Update: {
          ad_id?: string
          id?: string
          label?: string
          test_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "split_test_variants_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "split_tests"
            referencedColumns: ["id"]
          },
        ]
      }
      split_tests: {
        Row: {
          account_id: string
          created_at: string | null
          end_date: string | null
          hypothesis: string | null
          id: string
          minimum_spend: number | null
          name: string
          notes: string | null
          start_date: string | null
          status: string | null
          variable_tested: string | null
          winner_ad_id: string | null
        }
        Insert: {
          account_id: string
          created_at?: string | null
          end_date?: string | null
          hypothesis?: string | null
          id?: string
          minimum_spend?: number | null
          name: string
          notes?: string | null
          start_date?: string | null
          status?: string | null
          variable_tested?: string | null
          winner_ad_id?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string | null
          end_date?: string | null
          hypothesis?: string | null
          id?: string
          minimum_spend?: number | null
          name?: string
          notes?: string | null
          start_date?: string | null
          status?: string | null
          variable_tested?: string | null
          winner_ad_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "split_tests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_logs: {
        Row: {
          account_id: string
          api_errors: string | null
          completed_at: string | null
          creatives_fetched: number | null
          creatives_upserted: number | null
          current_phase: number
          date_range_end: string | null
          date_range_start: string | null
          duration_ms: number | null
          id: number
          meta_api_calls: number | null
          started_at: string
          status: string
          sync_state: Json
          sync_type: string
          tags_csv_matched: number | null
          tags_manual_preserved: number | null
          tags_parsed: number | null
          tags_untagged: number | null
        }
        Insert: {
          account_id: string
          api_errors?: string | null
          completed_at?: string | null
          creatives_fetched?: number | null
          creatives_upserted?: number | null
          current_phase?: number
          date_range_end?: string | null
          date_range_start?: string | null
          duration_ms?: number | null
          id?: never
          meta_api_calls?: number | null
          started_at?: string
          status?: string
          sync_state?: Json
          sync_type?: string
          tags_csv_matched?: number | null
          tags_manual_preserved?: number | null
          tags_parsed?: number | null
          tags_untagged?: number | null
        }
        Update: {
          account_id?: string
          api_errors?: string | null
          completed_at?: string | null
          creatives_fetched?: number | null
          creatives_upserted?: number | null
          current_phase?: number
          date_range_end?: string | null
          date_range_start?: string | null
          duration_ms?: number | null
          id?: never
          meta_api_calls?: number | null
          started_at?: string
          status?: string
          sync_state?: Json
          sync_type?: string
          tags_csv_matched?: number | null
          tags_manual_preserved?: number | null
          tags_parsed?: number | null
          tags_untagged?: number | null
        }
        Relationships: []
      }
      user_accounts: {
        Row: {
          account_id: string
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          alerts_config: Json | null
          dashboard_layout: Json | null
          digest_accounts: string[] | null
          digest_day: string | null
          digest_enabled: boolean | null
          first_login: boolean
          last_digest_sent_at: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          alerts_config?: Json | null
          dashboard_layout?: Json | null
          digest_accounts?: string[] | null
          digest_day?: string | null
          digest_enabled?: boolean | null
          first_login?: boolean
          last_digest_sent_at?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          alerts_config?: Json | null
          dashboard_layout?: Json | null
          digest_accounts?: string[] | null
          digest_day?: string | null
          digest_enabled?: boolean | null
          first_login?: boolean
          last_digest_sent_at?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      viral_feed_items: {
        Row: {
          category: string | null
          creator_handle: string | null
          description: string | null
          fetched_at: string
          first_seen_at: string
          id: string
          is_saved: boolean
          like_count: number | null
          platform: string
          saved_item_id: string | null
          search_query: string
          share_count: number | null
          source_url: string
          thumbnail_url: string | null
          title: string | null
          view_count: number | null
        }
        Insert: {
          category?: string | null
          creator_handle?: string | null
          description?: string | null
          fetched_at?: string
          first_seen_at?: string
          id?: string
          is_saved?: boolean
          like_count?: number | null
          platform: string
          saved_item_id?: string | null
          search_query?: string
          share_count?: number | null
          source_url: string
          thumbnail_url?: string | null
          title?: string | null
          view_count?: number | null
        }
        Update: {
          category?: string | null
          creator_handle?: string | null
          description?: string | null
          fetched_at?: string
          first_seen_at?: string
          id?: string
          is_saved?: boolean
          like_count?: number | null
          platform?: string
          saved_item_id?: string | null
          search_query?: string
          share_count?: number | null
          source_url?: string
          thumbnail_url?: string | null
          title?: string | null
          view_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "viral_feed_items_saved_item_id_fkey"
            columns: ["saved_item_id"]
            isOneToOne: false
            referencedRelation: "inspiration_items"
            referencedColumns: ["id"]
          },
        ]
      }
      webhooks: {
        Row: {
          account_ids: string[] | null
          created_at: string | null
          created_by: string | null
          events: string[]
          id: string
          is_active: boolean | null
          last_status_code: number | null
          last_triggered_at: string | null
          name: string
          secret: string | null
          url: string
        }
        Insert: {
          account_ids?: string[] | null
          created_at?: string | null
          created_by?: string | null
          events: string[]
          id?: string
          is_active?: boolean | null
          last_status_code?: number | null
          last_triggered_at?: string | null
          name: string
          secret?: string | null
          url: string
        }
        Update: {
          account_ids?: string[] | null
          created_at?: string | null
          created_by?: string | null
          events?: string[]
          id?: string
          is_active?: boolean | null
          last_status_code?: number | null
          last_triggered_at?: string | null
          name?: string
          secret?: string | null
          url?: string
        }
        Relationships: []
      }
      whitelisting_deals: {
        Row: {
          access_expires_at: string | null
          access_granted_at: string | null
          account_id: string
          created_at: string | null
          creator_id: string | null
          creator_name: string
          id: string
          notes: string | null
          platform: string | null
          spend_to_date: number | null
          status: string | null
        }
        Insert: {
          access_expires_at?: string | null
          access_granted_at?: string | null
          account_id: string
          created_at?: string | null
          creator_id?: string | null
          creator_name: string
          id?: string
          notes?: string | null
          platform?: string | null
          spend_to_date?: number | null
          status?: string | null
        }
        Update: {
          access_expires_at?: string | null
          access_granted_at?: string | null
          account_id?: string
          created_at?: string | null
          creator_id?: string | null
          creator_name?: string
          id?: string
          notes?: string | null
          platform?: string | null
          spend_to_date?: number | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whitelisting_deals_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whitelisting_deals_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "creators"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      client_highlights_published: {
        Row: {
          account_id: string | null
          created_at: string | null
          id: string | null
          period: string | null
          published_at: string | null
          published_text: string | null
          updated_at: string | null
        }
        Insert: {
          account_id?: string | null
          created_at?: string | null
          id?: string | null
          period?: string | null
          published_at?: string | null
          published_text?: string | null
          updated_at?: string | null
        }
        Update: {
          account_id?: string | null
          created_at?: string | null
          id?: string | null
          period?: string | null
          published_at?: string | null
          published_text?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_highlights_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      ad_is_on_public_board: { Args: { _ad_id: string }; Returns: boolean }
      apply_goodo_os_user_role_mapping: { Args: never; Returns: Json }
      board_is_public: { Args: { _board_id: string }; Returns: boolean }
      bulk_update_creative_metadata: {
        Args: { payload: Json }
        Returns: number
      }
      bulk_update_creative_metrics: { Args: { payload: Json }; Returns: number }
      claim_ad_code: { Args: never; Returns: number }
      claim_and_save_ad_name: {
        Args: { p_account_id: string; p_name_tail: string; p_tags: Json }
        Returns: Json
      }
      check_api_rate_limit: {
        Args: { p_key_id: string; p_limit?: number; p_window_seconds?: number }
        Returns: boolean
      }
      claim_due_sync_accounts: {
        Args: { cutoff: string }
        Returns: {
          id: string
          last_synced_at: string
          name: string
          next_sync_at: string
          sync_frequency: string
          sync_hour: number
          sync_timezone: string
        }[]
      }
      claim_sync_continue: {
        Args: { p_new_claim: string; p_old_claim: string; p_sync_id: number }
        Returns: {
          account_id: string
          api_errors: string | null
          completed_at: string | null
          creatives_fetched: number | null
          creatives_upserted: number | null
          current_phase: number
          date_range_end: string | null
          date_range_start: string | null
          duration_ms: number | null
          id: number
          meta_api_calls: number | null
          started_at: string
          status: string
          sync_state: Json
          sync_type: string
          tags_csv_matched: number | null
          tags_manual_preserved: number | null
          tags_parsed: number | null
          tags_untagged: number | null
        }[]
        SetofOptions: {
          from: "*"
          to: "sync_logs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      create_api_key: {
        Args: { api_key: string; key_name: string }
        Returns: string
      }
      get_account_metrics: { Args: { p_account_id?: string }; Returns: Json }
      get_agency_dashboard_summary: {
        Args: {
          p_from?: string
          p_prior_from?: string
          p_prior_to?: string
          p_to?: string
        }
        Returns: {
          account_id: string
          active_ad_count: number
          ad_frequency_impressions: number
          ad_frequency_weighted: number
          ad_id: string
          ad_impressions: number
          ad_name: string
          ad_purchase_value: number
          ad_spend: number
          period_revenue: number
          period_spend: number
          prior_spend: number
          thumbnail_url: string
        }[]
      }
      get_convention: { Args: { p_account_id?: string }; Returns: Json }
      get_creative_window_aggregates: {
        Args: { p_account_id: string; p_from: string; p_to: string }
        Returns: {
          ad_id: string
          spend: number
          impressions: number
          clicks: number
          purchases: number
          purchase_value: number
          adds_to_cart: number
          video_views: number
          roas: number
          cpa: number
          ctr: number
          cpm: number
          cpc: number
          cost_per_add_to_cart: number
          thumb_stop_rate: number
          hold_rate: number
          video_avg_play_time: number
          frequency: number
          retention_p25: number
          retention_p50: number
          retention_p75: number
          retention_p100: number
        }[]
      }
      get_daily_trends: {
        Args: { p_account_id?: string; p_from?: string; p_to?: string }
        Returns: {
          active_ad_count: number
          adds_to_cart: number
          avg_frequency: number
          clicks: number
          impressions: number
          purchase_value: number
          purchases: number
          spend: number
          trend_date: string
          video_views: number
        }[]
      }
      get_period_metrics: {
        Args: { p_account_id?: string; p_from?: string; p_to?: string }
        Returns: {
          active_count: number
          total_adds_to_cart: number
          total_clicks: number
          total_impressions: number
          total_purchase_value: number
          total_purchases: number
          total_spend: number
          total_video_views: number
        }[]
      }
      get_user_account_ids: { Args: { _user_id: string }; Returns: string[] }
      get_user_client_slugs: { Args: never; Returns: string[] }
      get_user_role: {
        Args: { _user_id: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      goodo_os_role_to_verdanote_role: {
        Args: { p_role: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      goodo_os_user_role_mapping: {
        Args: never
        Returns: {
          action: string
          active: boolean
          client_ids: string[]
          email: string
          existing_roles: string[]
          goodo_os_role: string
          verdanote_role: Database["public"]["Enums"]["app_role"]
          verdanote_user_id: string
          workspace_user_id: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      match_items: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          item_id: string
          similarity: number
        }[]
      }
      owns_ad_library_ad: { Args: { _ad_id: string }; Returns: boolean }
      owns_ad_library_board: { Args: { _board_id: string }; Returns: boolean }
      peek_ad_code: { Args: never; Returns: number }
      replay_job: {
        Args: { p_job_id: string }
        Returns: Database["public"]["Tables"]["durable_jobs"]["Row"]
      }
      resolve_job_manually: {
        Args: { p_job_id: string; p_note: string; p_outcome: string }
        Returns: Database["public"]["Tables"]["durable_jobs"]["Row"]
      }
      rpc_account_taxonomy: {
        Args: { p_account_id: string }
        Returns: Json
      }
      rpc_hook_angle_coverage: {
        Args: { p_account_id: string; p_dimension?: string }
        Returns: {
          tag_coverage_pct: number
          tagged_spend: number
          total_spend: number
          untagged_spend: number
        }[]
      }
      rpc_hook_angle_leaderboard: {
        Args: { p_account_id: string; p_dimension?: string; p_limit?: number }
        Returns: {
          avg_ctr: number
          avg_roas: number
          is_untagged: boolean
          label: string
          n_ads: number
          total_purchase_value: number
          total_spend: number
        }[]
      }
      rpc_media_coverage: {
        Args: never
        Returns: {
          account_id: string
          cdn_only: number
          mismarked: number
          null_url: number
          playable: number
          sample_thumbs: string[]
          sentinel: number
          thumb_cdn: number
          thumb_null: number
          thumb_sentinel: number
          thumb_storage: number
          total: number
        }[]
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      snapshot_prior_roas: { Args: { _account_id: string }; Returns: number }
      trigger_media_refresh: { Args: never; Returns: undefined }
      vault_owns_board: { Args: { _board_id: string }; Returns: boolean }
      vault_visible_item_ids: { Args: never; Returns: string[] }
    }
    Enums: {
      app_role: "builder" | "employee" | "client" | "editor"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["builder", "employee", "client", "editor"],
    },
  },
} as const
