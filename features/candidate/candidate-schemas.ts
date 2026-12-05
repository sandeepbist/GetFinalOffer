import {
  pgTable,
  text,
  integer,
  timestamp,
  index,
  vector,
  boolean,
  real,
  jsonb,
  pgEnum,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import type { ExtractedSkill } from "@/workers/ingestion/ingestion-dto";

import { gfoUserTable } from "../auth/auth-schemas";
import {
  gfoContactsTable,
  gfoPartnerOrganisationsTable,
} from "../recruiter/recruiter-schemas";

export const evidenceTypeEnum = pgEnum("evidence_type", [
  "resume_section",
  "project_description",
  "github_code",
  "interview_verified",
]);

export const graphProposalStatusEnum = pgEnum("graph_proposal_status", [
  "pending",
  "approved",
  "rejected",
  "auto_approved",
]);

export const gfoSkillsLibraryTable = pgTable("gfo_skills_library", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  name: text("name").notNull().unique(),
  normalizedName: text("normalized_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoSkillAliasesTable = pgTable("gfo_skill_aliases", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  skillId: text("skill_id")
    .notNull()
    .references(() => gfoSkillsLibraryTable.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull().unique(),
  source: text("source").notNull().default("manual"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoGraphTaxonomyVersionsTable = pgTable("gfo_graph_taxonomy_versions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  version: integer("version").notNull().unique(),
  status: text("status").notNull().default("draft"),
  source: text("source").default("manual"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(false),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoSkillRelationshipProposalsTable = pgTable(
  "gfo_skill_relationship_proposals",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    fromSkillId: text("from_skill_id")
      .notNull()
      .references(() => gfoSkillsLibraryTable.id, { onDelete: "cascade" }),
    toSkillId: text("to_skill_id")
      .notNull()
      .references(() => gfoSkillsLibraryTable.id, { onDelete: "cascade" }),
    relationType: text("relation_type").notNull(),
    confidence: real("confidence").notNull().default(0),
    proposalScore: real("proposal_score").notNull().default(0),
    source: text("source").notNull().default("ai"),
    sourceVersion: text("source_version"),
    reviewStatus: graphProposalStatusEnum("review_status")
      .notNull()
      .default("pending"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("graph_proposal_status_idx").on(table.reviewStatus, table.proposalScore),
    index("graph_proposal_edge_idx").on(table.fromSkillId, table.toSkillId),
  ]
);

export const gfoCompaniesTable = pgTable("gfo_companies", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoCandidatesTable = pgTable("gfo_candidates", {
  userId: text("user_id")
    .primaryKey()
    .references(() => gfoUserTable.id, { onDelete: "cascade" }),
  professionalTitle: text("professional_title"),
  currentRole: text("current_role"),
  yearsExperience: integer("years_experience").default(0).notNull(),
  location: text("location").notNull(),
  bio: text("bio"),
  resumeUrl: text("resume_url").notNull(),
  verificationStatus: text("verification_status")
    .default("unverified")
    .notNull(),

  discoverable: boolean("discoverable").default(true).notNull(),
  targetRoles: text("target_roles").default("").notNull(),
  workPreference: text("work_preference", { enum: ["any", "remote", "hybrid", "onsite"] }).default("any").notNull(),
  availability: text("availability", { enum: ["unspecified", "available", "exploring"] }).default("unspecified").notNull(),

  verifiedBoost: boolean("verified_boost").default(false).notNull(),

  verificationRequestedAt: timestamp("verification_requested_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("gfo_candidates_discoverable_order_idx")
    .on(table.createdAt.desc().nullsFirst(), table.userId)
    .where(sql`${table.discoverable} = true`),
]);

export const resumeStatusEnum = pgEnum("resume_status", [
  "uploading", "queued", "processing", "ready", "failed", "superseded",
]);

export const gfoCandidateResumeVersionsTable = pgTable("gfo_candidate_resume_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateUserId: text("candidate_user_id").notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  fileName: text("file_name").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  status: resumeStatusEnum("status").notNull().default("uploading"),
  attempt: integer("attempt").notNull().default(1),
  extractedSkills: jsonb("extracted_skills").$type<ExtractedSkill[]>(),
  uploadCompletedAt: timestamp("upload_completed_at"),
  searchSyncedAt: timestamp("search_synced_at"),
  skillRevision: integer("skill_revision").default(0).notNull(),
}, (table) => [
  uniqueIndex("candidate_resume_version_idx").on(table.candidateUserId, table.version),
  index("candidate_resume_status_idx").on(table.status, table.searchSyncedAt),
]);

export const gfoGraphSyncStateTable = pgTable(
  "gfo_graph_sync_state",
  {
    candidateUserId: text("candidate_user_id")
      .primaryKey()
      .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
    lastSyncedAt: timestamp("last_synced_at"),
    lastError: text("last_error"),
    retryCount: integer("retry_count").notNull().default(0),
    taxonomyVersion: integer("taxonomy_version").notNull().default(1),
    activeCandidateCount: integer("active_candidate_count").notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  }
);

export const gfoCandidateResumeChunksTable = pgTable(
  "gfo_candidate_resume_chunks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    candidateUserId: text("candidate_user_id")
      .notNull()
      .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
    chunkContent: text("chunk_content").notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("chunk_embedding_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops")
    ),
  ]
);

export const gfoCandidateSkillsTable = pgTable("gfo_candidate_skills", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  candidateUserId: text("candidate_user_id")
    .notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
  skillId: text("skill_id")
    .notNull()
    .references(() => gfoSkillsLibraryTable.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("gfo_candidate_skills_candidate_idx").on(table.candidateUserId),
]);

export const gfoSkillEvidenceTable = pgTable("gfo_skill_evidence", {
  id: text("id").primaryKey().$defaultFn(() => createId()),
  candidateSkillId: text("candidate_skill_id")
    .notNull()
    .references(() => gfoCandidateSkillsTable.id, { onDelete: "cascade" }),

  confidenceScore: real("confidence_score").notNull(),
  sourceContext: text("source_context").notNull(),
  evidenceType: evidenceTypeEnum("evidence_type").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const gfoSearchQueryRegistryTable = pgTable("gfo_search_query_registry", {
  queryHash: text("query_hash").primaryKey(),
  rawQuery: text("raw_query").notNull(),
  lastSearchedAt: timestamp("last_searched_at").defaultNow(),
});

export const gfoSearchInsightsTable = pgTable("gfo_search_insights", {
  id: text("id").primaryKey().$defaultFn(() => createId()),
  queryHash: text("query_hash")
    .notNull()
    .references(() => gfoSearchQueryRegistryTable.queryHash, { onDelete: "cascade" }),
  candidateUserId: text("candidate_user_id")
    .notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
  explanation: text("explanation"),
  suggestedQuestions: jsonb("suggested_questions"),
  isGolden: boolean("is_golden").default(false),

  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("insight_lookup_idx").on(table.queryHash, table.candidateUserId),
]);

export const gfoCandidateHiddenOrganisationsTable = pgTable(
  "gfo_candidate_hidden_organisations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    candidateUserId: text("candidate_user_id")
      .notNull()
      .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
    organisationId: text("organisation_id")
      .notNull()
      .references(() => gfoPartnerOrganisationsTable.id, {
        onDelete: "cascade",
      }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  }
);

export const gfoCandidateInterviewProgressTable = pgTable(
  "gfo_candidate_interview_progress",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    candidateUserId: text("candidate_user_id")
      .notNull()
      .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .references(() => gfoCompaniesTable.id, { onDelete: "restrict" }),
    roundsCleared: integer("rounds_cleared").notNull().default(0),
    totalRounds: integer("total_rounds").notNull().default(0),
    dateCleared: timestamp("date_cleared").notNull(),
    status: text("status").notNull().default("On Hold"),
    verificationStatus: text("verification_status")
      .notNull()
      .default("unverified"),
    position: text("position").notNull(),
    verificationRequestedAt: timestamp("verification_requested_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("gfo_candidate_interview_candidate_company_idx")
      .on(table.candidateUserId, table.companyId),
  ]
);

export const gfoVerificationRequestsTable = pgTable(
  "gfo_verification_requests",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    scope: text("scope").notNull(),
    // "candidate_profile" | "candidate_interview" | "recruiter"
    targetId: text("target_id").notNull(),
    // userId for profile/recruiter, interviewProgressId for interview
    requestedByUserId: text("requested_by_user_id")
      .notNull()
      .references(() => gfoUserTable.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    notes: text("notes"),
    status: text("status").notNull().default("pending"),
    // "pending" | "approved" | "rejected"
    requestedAt: timestamp("requested_at").notNull().defaultNow(),
    reviewedAt: timestamp("reviewed_at"),
    reviewedByUserId: text("reviewed_by_user_id"),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("vr_scope_target_idx").on(table.scope, table.targetId),
    index("vr_status_idx").on(table.status),
    index("vr_requester_idx").on(table.requestedByUserId),
  ]
);

export const gfoVerificationDocumentsTable = pgTable(
  "gfo_verification_documents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    verificationRequestId: text("verification_request_id")
      .notNull()
      .references(() => gfoVerificationRequestsTable.id, {
        onDelete: "cascade",
      }),
    storageBucket: text("storage_bucket").notNull().default("Verifications"),
    storagePath: text("storage_path").notNull(),
    originalFileName: text("original_file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  }
);

export const gfoCandidatesRelations = relations(
  gfoCandidatesTable,
  ({ one, many }) => ({
    user: one(gfoUserTable, {
      fields: [gfoCandidatesTable.userId],
      references: [gfoUserTable.id],
    }),
    skills: many(gfoCandidateSkillsTable),
    hiddenOrganisations: many(gfoCandidateHiddenOrganisationsTable),
    interviewProgress: many(gfoCandidateInterviewProgressTable),
    contacts: many(gfoContactsTable),
    resumeChunks: many(gfoCandidateResumeChunksTable),
    searchInsights: many(gfoSearchInsightsTable),
  })
);

export const gfoCandidateResumeChunksRelations = relations(
  gfoCandidateResumeChunksTable,
  ({ one }) => ({
    candidate: one(gfoCandidatesTable, {
      fields: [gfoCandidateResumeChunksTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
  })
);

export const gfoCandidateSkillsRelations = relations(
  gfoCandidateSkillsTable,
  ({ one, many }) => ({
    candidate: one(gfoCandidatesTable, {
      fields: [gfoCandidateSkillsTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
    skill: one(gfoSkillsLibraryTable, {
      fields: [gfoCandidateSkillsTable.skillId],
      references: [gfoSkillsLibraryTable.id],
    }),
    evidence: many(gfoSkillEvidenceTable),
  })
);

export const gfoSkillEvidenceRelations = relations(
  gfoSkillEvidenceTable,
  ({ one }) => ({
    parentSkill: one(gfoCandidateSkillsTable, {
      fields: [gfoSkillEvidenceTable.candidateSkillId],
      references: [gfoCandidateSkillsTable.id],
    }),
  })
);

export const gfoCandidateHiddenOrganisationsRelations = relations(
  gfoCandidateHiddenOrganisationsTable,
  ({ one }) => ({
    candidate: one(gfoCandidatesTable, {
      fields: [gfoCandidateHiddenOrganisationsTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
    organisation: one(gfoPartnerOrganisationsTable, {
      fields: [gfoCandidateHiddenOrganisationsTable.organisationId],
      references: [gfoPartnerOrganisationsTable.id],
    }),
  })
);

export const gfoCandidateInterviewProgressRelations = relations(
  gfoCandidateInterviewProgressTable,
  ({ one, many }) => ({
    candidate: one(gfoCandidatesTable, {
      fields: [gfoCandidateInterviewProgressTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
    company: one(gfoCompaniesTable, {
      fields: [gfoCandidateInterviewProgressTable.companyId],
      references: [gfoCompaniesTable.id],
    }),
    verificationRequests: many(gfoVerificationRequestsTable),
  })
);

export const gfoVerificationRequestsRelations = relations(
  gfoVerificationRequestsTable,
  ({ one, many }) => ({
    requestedBy: one(gfoUserTable, {
      fields: [gfoVerificationRequestsTable.requestedByUserId],
      references: [gfoUserTable.id],
    }),
    documents: many(gfoVerificationDocumentsTable),
  })
);

export const gfoVerificationDocumentsRelations = relations(
  gfoVerificationDocumentsTable,
  ({ one }) => ({
    request: one(gfoVerificationRequestsTable, {
      fields: [gfoVerificationDocumentsTable.verificationRequestId],
      references: [gfoVerificationRequestsTable.id],
    }),
  })
);

export const gfoSearchInsightsRelations = relations(
  gfoSearchInsightsTable,
  ({ one }) => ({
    query: one(gfoSearchQueryRegistryTable, {
      fields: [gfoSearchInsightsTable.queryHash],
      references: [gfoSearchQueryRegistryTable.queryHash],
    }),
    candidate: one(gfoCandidatesTable, {
      fields: [gfoSearchInsightsTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
  })
);

export const gfoSkillAliasesRelations = relations(
  gfoSkillAliasesTable,
  ({ one }) => ({
    skill: one(gfoSkillsLibraryTable, {
      fields: [gfoSkillAliasesTable.skillId],
      references: [gfoSkillsLibraryTable.id],
    }),
  })
);

export const gfoGraphSyncStateRelations = relations(
  gfoGraphSyncStateTable,
  ({ one }) => ({
    candidate: one(gfoCandidatesTable, {
      fields: [gfoGraphSyncStateTable.candidateUserId],
      references: [gfoCandidatesTable.userId],
    }),
  })
);

export const gfoCandidateDeletionJobsTable = pgTable("gfo_candidate_deletion_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: text("candidate_id"),
  resumePaths: jsonb("resume_paths").$type<string[]>().notNull().default([]),
  verificationPaths: jsonb("verification_paths").$type<string[]>().notNull().default([]),
  interviewIds: jsonb("interview_ids").$type<string[]>().notNull().default([]),
  requestedAt: timestamp("requested_at").defaultNow().notNull(),
  nextAttemptAt: timestamp("next_attempt_at").notNull(),
  completedAt: timestamp("completed_at"),
  attempts: integer("attempts").default(0).notNull(),
}, (table) => [index("gfo_candidate_deletion_due_idx").on(table.nextAttemptAt, table.completedAt)]);
