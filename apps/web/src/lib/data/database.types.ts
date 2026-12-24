
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "public": {
          Tables: {
            "catalog_creators": {
                  Row: {
                    "created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"event_freshness": {
                  Row: {
                    "content_changed_at": string | null,"content_fingerprint": string | null,"created_at": string,"event_id": string,"last_checked_at": string | null,"source_id": string | null,"source_url": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_changed_at"?: string | null,"content_fingerprint"?: string | null,"created_at"?: string,"event_id": string,"last_checked_at"?: string | null,"source_id"?: string | null,"source_url"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "content_changed_at"?: string | null,"content_fingerprint"?: string | null,"created_at"?: string,"event_id"?: string,"last_checked_at"?: string | null,"source_id"?: string | null,"source_url"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_freshness_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"event_groups": {
                  Row: {
                    "created_at": string,"event_id": string,"group_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"group_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"group_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_groups_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_groups_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"event_occurrences": {
                  Row: {
                    "canceled_at": string | null,"created_at": string,"doors_at": string | null,"ends_at": string | null,"event_id": string,"id": string,"starts_at": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "canceled_at"?: string | null,"created_at"?: string,"doors_at"?: string | null,"ends_at"?: string | null,"event_id": string,"id"?: string,"starts_at": string,"updated_at"?: string
                  }
                  Update: {
                    "canceled_at"?: string | null,"created_at"?: string,"doors_at"?: string | null,"ends_at"?: string | null,"event_id"?: string,"id"?: string,"starts_at"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_occurrences_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"event_source_key_aliases": {
                  Row: {
                    "candidate_id": string | null,"created_at": string,"event_id": string,"reviewer": string | null,"source_id": string | null,"source_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id"?: string | null,"created_at"?: string,"event_id": string,"reviewer"?: string | null,"source_id"?: string | null,"source_key": string
                  }
                  Update: {
                    "candidate_id"?: string | null,"created_at"?: string,"event_id"?: string,"reviewer"?: string | null,"source_id"?: string | null,"source_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_source_key_aliases_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "canceled_at": string | null,"created_at": string,"ends_on": string,"genre_id": string | null,"id": string,"memo": string | null,"merged_into_event_id": string | null,"owner_id": string,"source_key": string | null,"source_url": string | null,"starts_on": string,"title": string,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "canceled_at"?: string | null,"created_at"?: string,"ends_on": string,"genre_id"?: string | null,"id"?: string,"memo"?: string | null,"merged_into_event_id"?: string | null,"owner_id": string,"source_key"?: string | null,"source_url"?: string | null,"starts_on": string,"title": string,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "canceled_at"?: string | null,"created_at"?: string,"ends_on"?: string,"genre_id"?: string | null,"id"?: string,"memo"?: string | null,"merged_into_event_id"?: string | null,"owner_id"?: string,"source_key"?: string | null,"source_url"?: string | null,"starts_on"?: string,"title"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_genre_id_fkey"
      columns: ["genre_id"]
isOneToOne: false
      referencedRelation: "genres"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_merged_into_event_id_fkey"
      columns: ["merged_into_event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"genres": {
                  Row: {
                    "created_at": string,"display_name": string,"id": string,"key": string,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"id"?: string,"key": string,"sort_order": number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"id"?: string,"key"?: string,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"google_calendar_targets": {
                  Row: {
                    "calendar_id": string,"created_at": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_id": string,"created_at"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "calendar_id"?: string,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"groups": {
                  Row: {
                    "created_at": string,"display_name": string,"id": string,"key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"id"?: string,"key": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"id"?: string,"key"?: string,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"official_import_candidates": {
                  Row: {
                    "active_apply_attempt_token": string | null,"active_apply_lease_expires_at": string | null,"applied_at": string | null,"apply_status": string,"candidate_kind": string,"canonical_url": string,"content_hash": string,"created_at": string,"deterministic_match_status": string,"dismissed_at": string | null,"dismissed_by": string | null,"etag": string | null,"evidence_locator": NonNullable<Json>,"failure_classification": string | null,"id": string,"jev_decision_evidence": Json | null,"last_modified": string | null,"observed_at": string,"official_external_id": string | null,"plan_fingerprint": string,"plan_summary": NonNullable<Json>,"proposal": NonNullable<Json>,"proposal_version": string,"recovery_hold_run_id": string | null,"recovery_review_required": boolean,"resolved_event_id": string | null,"resolved_ticket_opportunity_id": string | null,"review_status": string,"reviewed_at": string | null,"reviewer": string | null,"run_id": string,"semantic_match_status": string,"source_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_apply_attempt_token"?: string | null,"active_apply_lease_expires_at"?: string | null,"applied_at"?: string | null,"apply_status"?: string,"candidate_kind": string,"canonical_url": string,"content_hash": string,"created_at"?: string,"deterministic_match_status"?: string,"dismissed_at"?: string | null,"dismissed_by"?: string | null,"etag"?: string | null,"evidence_locator"?: NonNullable<Json>,"failure_classification"?: string | null,"id"?: string,"jev_decision_evidence"?: Json | null,"last_modified"?: string | null,"observed_at"?: string,"official_external_id"?: string | null,"plan_fingerprint": string,"plan_summary"?: NonNullable<Json>,"proposal": NonNullable<Json>,"proposal_version": string,"recovery_hold_run_id"?: string | null,"recovery_review_required"?: boolean,"resolved_event_id"?: string | null,"resolved_ticket_opportunity_id"?: string | null,"review_status"?: string,"reviewed_at"?: string | null,"reviewer"?: string | null,"run_id": string,"semantic_match_status"?: string,"source_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active_apply_attempt_token"?: string | null,"active_apply_lease_expires_at"?: string | null,"applied_at"?: string | null,"apply_status"?: string,"candidate_kind"?: string,"canonical_url"?: string,"content_hash"?: string,"created_at"?: string,"deterministic_match_status"?: string,"dismissed_at"?: string | null,"dismissed_by"?: string | null,"etag"?: string | null,"evidence_locator"?: NonNullable<Json>,"failure_classification"?: string | null,"id"?: string,"jev_decision_evidence"?: Json | null,"last_modified"?: string | null,"observed_at"?: string,"official_external_id"?: string | null,"plan_fingerprint"?: string,"plan_summary"?: NonNullable<Json>,"proposal"?: NonNullable<Json>,"proposal_version"?: string,"recovery_hold_run_id"?: string | null,"recovery_review_required"?: boolean,"resolved_event_id"?: string | null,"resolved_ticket_opportunity_id"?: string | null,"review_status"?: string,"reviewed_at"?: string | null,"reviewer"?: string | null,"run_id"?: string,"semantic_match_status"?: string,"source_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "official_import_candidates_recovery_hold_run_id_fkey"
      columns: ["recovery_hold_run_id"]
isOneToOne: false
      referencedRelation: "official_import_latest_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_candidates_recovery_hold_run_id_fkey"
      columns: ["recovery_hold_run_id"]
isOneToOne: false
      referencedRelation: "official_import_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_candidates_resolved_event_id_fkey"
      columns: ["resolved_event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_candidates_resolved_ticket_opportunity_id_fkey"
      columns: ["resolved_ticket_opportunity_id"]
isOneToOne: false
      referencedRelation: "ticket_opportunities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_candidates_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "official_import_latest_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_candidates_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "official_import_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"official_import_held_pages": {
                  Row: {
                    "canonical_url": string,"ends_on": string | null,"official_external_id": string,"reason_code": string,"reported_at": string,"run_id": string,"source_id": string,"starts_on": string | null,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "canonical_url": string,"ends_on"?: string | null,"official_external_id": string,"reason_code": string,"reported_at"?: string,"run_id": string,"source_id": string,"starts_on"?: string | null,"title": string
                  }
                  Update: {
                    "canonical_url"?: string,"ends_on"?: string | null,"official_external_id"?: string,"reason_code"?: string,"reported_at"?: string,"run_id"?: string,"source_id"?: string,"starts_on"?: string | null,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "official_import_held_pages_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "official_import_latest_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "official_import_held_pages_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "official_import_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"official_import_runs": {
                  Row: {
                    "active_attempt_lease_expires_at": string | null,"active_attempt_token": string | null,"created_at": string,"failure_classification": string | null,"failure_phase": string | null,"failure_reason": string | null,"failure_url": string | null,"finished_at": string | null,"id": string,"publication_ordinal": number | null,"source_id": string,"started_at": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_attempt_lease_expires_at"?: string | null,"active_attempt_token"?: string | null,"created_at"?: string,"failure_classification"?: string | null,"failure_phase"?: string | null,"failure_reason"?: string | null,"failure_url"?: string | null,"finished_at"?: string | null,"id"?: string,"publication_ordinal"?: number | null,"source_id": string,"started_at"?: string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "active_attempt_lease_expires_at"?: string | null,"active_attempt_token"?: string | null,"created_at"?: string,"failure_classification"?: string | null,"failure_phase"?: string | null,"failure_reason"?: string | null,"failure_url"?: string | null,"finished_at"?: string | null,"id"?: string,"publication_ordinal"?: number | null,"source_id"?: string,"started_at"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"official_import_ticket_event_bindings": {
                  Row: {
                    "candidate_id": string,"created_at": string,"event_id": string,"event_source_key": string | null,"reviewer": string,"source_id": string,"ticket_source_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "candidate_id": string,"created_at"?: string,"event_id": string,"event_source_key"?: string | null,"reviewer": string,"source_id": string,"ticket_source_key": string
                  }
                  Update: {
                    "candidate_id"?: string,"created_at"?: string,"event_id"?: string,"event_source_key"?: string | null,"reviewer"?: string,"source_id"?: string,"ticket_source_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "official_import_ticket_event_bindings_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"ticket_opportunities": {
                  Row: {
                    "created_at": string,"display_name": string,"event_id": string,"id": string,"memo": string | null,"source_key": string,"source_url": string | null,"target_scope": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"event_id": string,"id"?: string,"memo"?: string | null,"source_key": string,"source_url"?: string | null,"target_scope": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"event_id"?: string,"id"?: string,"memo"?: string | null,"source_key"?: string,"source_url"?: string | null,"target_scope"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ticket_opportunities_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    }
                  ]
                },"ticket_opportunity_freshness": {
                  Row: {
                    "content_changed_at": string | null,"content_fingerprint": string | null,"created_at": string,"last_checked_at": string | null,"opportunity_id": string,"source_id": string | null,"source_url": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_changed_at"?: string | null,"content_fingerprint"?: string | null,"created_at"?: string,"last_checked_at"?: string | null,"opportunity_id": string,"source_id"?: string | null,"source_url"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "content_changed_at"?: string | null,"content_fingerprint"?: string | null,"created_at"?: string,"last_checked_at"?: string | null,"opportunity_id"?: string,"source_id"?: string | null,"source_url"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ticket_opportunity_freshness_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: true
      referencedRelation: "ticket_opportunities"
      referencedColumns: ["id"]
    }
                  ]
                },"ticket_opportunity_milestones": {
                  Row: {
                    "at": string | null,"created_at": string,"date_value": string | null,"ends_at": string | null,"id": string,"milestone_type": string,"opportunity_id": string,"starts_at": string | null,"temporal_precision": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string | null,"created_at"?: string,"date_value"?: string | null,"ends_at"?: string | null,"id"?: string,"milestone_type": string,"opportunity_id": string,"starts_at"?: string | null,"temporal_precision": string,"updated_at"?: string
                  }
                  Update: {
                    "at"?: string | null,"created_at"?: string,"date_value"?: string | null,"ends_at"?: string | null,"id"?: string,"milestone_type"?: string,"opportunity_id"?: string,"starts_at"?: string | null,"temporal_precision"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ticket_opportunity_milestones_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "ticket_opportunities"
      referencedColumns: ["id"]
    }
                  ]
                },"ticket_opportunity_target_occurrences": {
                  Row: {
                    "created_at": string,"occurrence_id": string,"opportunity_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"occurrence_id": string,"opportunity_id": string
                  }
                  Update: {
                    "created_at"?: string,"occurrence_id"?: string,"opportunity_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ticket_opportunity_target_occurrences_occurrence_id_fkey"
      columns: ["occurrence_id"]
isOneToOne: false
      referencedRelation: "event_occurrences"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ticket_opportunity_target_occurrences_opportunity_id_fkey"
      columns: ["opportunity_id"]
isOneToOne: false
      referencedRelation: "ticket_opportunities"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "official_import_latest_runs": {
                  Row: {
                    "failure_classification": string | null,"failure_phase": string | null,"failure_reason": string | null,"finished_at": string | null,"id": string,"source_id": string,"started_at": string,"status": string
                  }
                  ComputedFields: never


                  Relationships: [

                  ]
                }
          }
          Functions: {
            "apply_catalog_event_merge":
{ Args: { "p_actor": string,"p_expected": Json,"p_sources": (string)[],"p_target": string }; Returns: Json
                           },
"apply_import_event_plan":
{ Args: { "p_action": string,"p_ends_on": string,"p_event_id": string,"p_genre_key": string,"p_groups": Json,"p_memo": string,"p_occurrence_fixes": Json,"p_occurrences": Json,"p_owner_id": string,"p_set_genre": boolean,"p_set_groups": boolean,"p_source_key": string,"p_source_url": string,"p_starts_on": string,"p_title": string,"p_venue": string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"apply_official_import_kabuki_event_candidate":
{ Args: { "p_action": string,"p_attempt_token": string,"p_candidate_id": string,"p_ends_on": string,"p_event_id": string,"p_expected_current": Json,"p_expected_proposed_groups": Json,"p_genre_key": string,"p_groups": Json,"p_memo": string,"p_occurrence_fixes": Json,"p_occurrences": Json,"p_owner_id": string,"p_set_genre": boolean,"p_set_groups": boolean,"p_source_key": string,"p_source_url": string,"p_starts_on": string,"p_title": string,"p_venue": string }; Returns: string
                           },
"apply_reviewed_import_event_plan":
{ Args: { "p_action": string,"p_ends_on": string,"p_event_id": string,"p_expected_current": Json,"p_expected_proposed_groups"?: Json,"p_genre_key": string,"p_groups": Json,"p_memo": string,"p_occurrence_fixes": Json,"p_occurrences": Json,"p_owner_id": string,"p_set_genre": boolean,"p_set_groups": boolean,"p_source_key": string,"p_source_url": string,"p_starts_on": string,"p_title": string,"p_venue": string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"apply_reviewed_ticket_opportunity":
{ Args: { "p_action": string,"p_display_name": string,"p_event_id": string,"p_expected_current": Json,"p_memo": string,"p_milestones": Json,"p_occurrence_ids": (string)[],"p_source_key": string,"p_source_url": string,"p_target_scope": string }; Returns: {
              "created_at": string,
"display_name": string,
"event_id": string,
"id": string,
"memo": string | null,
"source_key": string,
"source_url": string | null,
"target_scope": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "ticket_opportunities"
        isOneToOne: true
        isSetofReturn: false
      } },
"bind_official_import_ticket_candidate":
{ Args: { "p_candidate_id": string,"p_event_id": string }; Returns: {
              "active_apply_attempt_token": string | null,
"active_apply_lease_expires_at": string | null,
"applied_at": string | null,
"apply_status": string,
"candidate_kind": string,
"canonical_url": string,
"content_hash": string,
"created_at": string,
"deterministic_match_status": string,
"dismissed_at": string | null,
"dismissed_by": string | null,
"etag": string | null,
"evidence_locator": NonNullable<Json>,
"failure_classification": string | null,
"id": string,
"jev_decision_evidence": Json | null,
"last_modified": string | null,
"observed_at": string,
"official_external_id": string | null,
"plan_fingerprint": string,
"plan_summary": NonNullable<Json>,
"proposal": NonNullable<Json>,
"proposal_version": string,
"recovery_hold_run_id": string | null,
"recovery_review_required": boolean,
"resolved_event_id": string | null,
"resolved_ticket_opportunity_id": string | null,
"review_status": string,
"reviewed_at": string | null,
"reviewer": string | null,
"run_id": string,
"semantic_match_status": string,
"source_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "official_import_candidates"
        isOneToOne: true
        isSetofReturn: false
      } },
"claim_official_import_candidate_apply":
{ Args: { "p_attempt_token": string,"p_candidate_id": string,"p_lease_seconds": number }; Returns: string
                           },
"claim_official_import_run_attempt":
{ Args: { "p_attempt_token": string,"p_lease_seconds": number,"p_run_id": string,"p_source_id": string }; Returns: string
                           },
"commit_official_import_candidate_batch":
{ Args: { "p_candidates": Json,"p_run_id": string,"p_source_id": string }; Returns: number
                           },
"commit_owned_official_import_candidate_batch":
{ Args: { "p_attempt_token": string,"p_candidates": Json,"p_run_id": string,"p_source_id": string }; Returns: number
                           },
"commit_owned_official_import_partial_batch":
{ Args: { "p_attempt_token": string,"p_candidates": Json,"p_held_pages": Json,"p_run_id": string,"p_source_id": string }; Returns: number
                           },
"complete_official_import_candidate_apply":
{ Args: { "p_attempt_token": string,"p_candidate_id": string }; Returns: string
                           },
"confirm_official_import_event_merge":
{ Args: { "p_candidate_id": string,"p_event_id": string }; Returns: {
              "candidate_id": string | null,
"created_at": string,
"event_id": string,
"reviewer": string | null,
"source_id": string | null,
"source_key": string
            }
                          SetofOptions: {
        from: "*"
        to: "event_source_key_aliases"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_event":
{ Args: { "p_doors_at"?: string,"p_ends_at"?: string,"p_ends_on": string,"p_memo"?: string,"p_source_url"?: string,"p_starts_at"?: string,"p_starts_on": string,"p_title": string,"p_venue"?: string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"delete_event":
{ Args: { "p_event_id": string }; Returns: undefined
                           },
"delete_event_occurrence":
{ Args: { "p_occurrence_id": string }; Returns: undefined
                           },
"dismiss_failed_official_import_candidate":
{ Args: { "p_candidate_id": string }; Returns: boolean
                           },
"event_occurrence_is_effectively_canceled":
{ Args: { "p_occurrence_id": string }; Returns: boolean
                           },
"fail_official_import_candidate_apply":
{ Args: { "p_attempt_token": string,"p_candidate_id": string,"p_failure_classification": string }; Returns: string
                           },
"fail_official_import_run_attempt":
{ Args: { "p_attempt_token": string,"p_failure_classification": string,"p_run_id": string,"p_source_id": string }; Returns: string
                           } |
{ Args: { "p_attempt_token": string,"p_failure_classification": string,"p_failure_phase": string,"p_failure_reason": string,"p_failure_url": string,"p_run_id": string,"p_source_id": string }; Returns: string
                           },
"import_event_classification":
{ Args: { "p_event_id": string,"p_genre_key"?: string,"p_groups"?: Json,"p_set_genre"?: boolean,"p_set_groups"?: boolean }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"import_event_with_occurrences":
{ Args: { "p_ends_on": string,"p_memo"?: string,"p_occurrences": Json,"p_owner_id": string,"p_source_key": string,"p_source_url"?: string,"p_starts_on": string,"p_title": string,"p_venue"?: string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"import_ticket_opportunity":
{ Args: { "p_display_name": string,"p_event_id": string,"p_memo"?: string,"p_milestones"?: Json,"p_occurrence_ids"?: (string)[],"p_source_key": string,"p_source_url"?: string,"p_target_scope": string }; Returns: {
              "created_at": string,
"display_name": string,
"event_id": string,
"id": string,
"memo": string | null,
"source_key": string,
"source_url": string | null,
"target_scope": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "ticket_opportunities"
        isOneToOne: true
        isSetofReturn: false
      } },
"import_update_event":
{ Args: { "p_ends_on": string,"p_event_id": string,"p_memo"?: string,"p_new_occurrences"?: Json,"p_occurrence_fixes"?: Json,"p_source_url"?: string,"p_starts_on": string,"p_title": string,"p_venue"?: string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"ends_on": string,
"genre_id": string | null,
"id": string,
"memo": string | null,
"merged_into_event_id": string | null,
"owner_id": string,
"source_key": string | null,
"source_url": string | null,
"starts_on": string,
"title": string,
"updated_at": string,
"venue": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "events"
        isOneToOne: true
        isSetofReturn: false
      } },
"plan_catalog_event_merge":
{ Args: { "p_expected": Json,"p_sources": (string)[],"p_target": string }; Returns: Json
                           },
"record_official_import_source_checks":
{ Args: { "p_checks": Json,"p_run_id": string,"p_source_id": string }; Returns: number
                           },
"release_official_import_run_attempt":
{ Args: { "p_attempt_token": string,"p_run_id": string,"p_source_id": string }; Returns: string
                           },
"reschedule_event":
{ Args: { "p_ends_on": string,"p_event_id": string,"p_occurrences"?: Json,"p_starts_on": string }; Returns: {
              "canceled_at": string | null,
"created_at": string,
"doors_at": string | null,
"ends_at": string | null,
"event_id": string,
"id": string,
"starts_at": string,
"updated_at": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "event_occurrences"
        isOneToOne: false
        isSetofReturn: true
      } },
"review_official_import_candidate":
{ Args: { "p_candidate_id": string,"p_review_status": string }; Returns: {
              "active_apply_attempt_token": string | null,
"active_apply_lease_expires_at": string | null,
"applied_at": string | null,
"apply_status": string,
"candidate_kind": string,
"canonical_url": string,
"content_hash": string,
"created_at": string,
"deterministic_match_status": string,
"dismissed_at": string | null,
"dismissed_by": string | null,
"etag": string | null,
"evidence_locator": NonNullable<Json>,
"failure_classification": string | null,
"id": string,
"jev_decision_evidence": Json | null,
"last_modified": string | null,
"observed_at": string,
"official_external_id": string | null,
"plan_fingerprint": string,
"plan_summary": NonNullable<Json>,
"proposal": NonNullable<Json>,
"proposal_version": string,
"recovery_hold_run_id": string | null,
"recovery_review_required": boolean,
"resolved_event_id": string | null,
"resolved_ticket_opportunity_id": string | null,
"review_status": string,
"reviewed_at": string | null,
"reviewer": string | null,
"run_id": string,
"semantic_match_status": string,
"source_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "official_import_candidates"
        isOneToOne: true
        isSetofReturn: false
      } }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {

          }
        }
} as const
