import { index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

import { gfoUserTable } from "../auth/auth-schemas";
import { gfoCandidatesTable } from "../candidate/candidate-schemas";
import { createId } from "@paralleldrive/cuid2";

export const gfoPartnerOrganisationsTable = pgTable(
  "gfo_partner_organisations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull().unique(),
    domain: text("domain").notNull().unique(),
    website: text("website").notNull(),
    teamSize: text("team_size").notNull(),
    description: text("description"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  }
);

export const gfoRecruitersTable = pgTable("gfo_recruiters", {
  userId: text("user_id")
    .primaryKey()
    .notNull()
    .references(() => gfoUserTable.id, { onDelete: "cascade" }),
  organisationId: text("organisation_id")
    .notNull()
    .references(() => gfoPartnerOrganisationsTable.id, {
      onDelete: "restrict",
    }),
  verificationStatus: text("verification_status")
    .notNull()
    .default("unverified"),
  verificationRequestedAt: timestamp("verification_requested_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoRecruiterInvitesTable = pgTable("gfo_recruiter_invites", {
  tokenHash: text("token_hash").primaryKey(),
  organisationId: text("organisation_id").notNull()
    .references(() => gfoPartnerOrganisationsTable.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  redeemedAt: timestamp("redeemed_at"),
});

export const gfoRecruitersRelations = relations(
  gfoRecruitersTable,
  ({ one, many }) => ({
    user: one(gfoUserTable, {
      fields: [gfoRecruitersTable.userId],
      references: [gfoUserTable.id],
    }),
    organisation: one(gfoPartnerOrganisationsTable, {
      fields: [gfoRecruitersTable.organisationId],
      references: [gfoPartnerOrganisationsTable.id],
    }),
    contacts: many(gfoContactsTable),
  })
);

export const gfoContactsTable = pgTable("gfo_contacts", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  recruiterUserId: text("recruiter_user_id")
    .notNull()
    .references(() => gfoRecruitersTable.userId, { onDelete: "restrict" }),
  candidateUserId: text("candidate_user_id")
    .notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "restrict" }),
  sendingOrganisationId: text("sending_organisation_id"),
  contacter: text("contacter").notNull(),
  contactedAt: timestamp("contacted_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("gfo_contacts_pair_idx").on(table.recruiterUserId, table.candidateUserId),
  index("gfo_contacts_rate_idx").on(table.sendingOrganisationId, table.contactedAt),
]);

export const gfoContactDetailsTable = pgTable("gfo_contact_details", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  contactId: text("contact_id")
    .notNull()
    .references(() => gfoContactsTable.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),

  blockedAt: timestamp("blocked_at"),
  reportedAt: timestamp("reported_at"),
  emailState: text("email_state", { enum: ["queued", "accepted", "failed", "cancelled"] }),
  emailAttempts: integer("email_attempts").default(0).notNull(),
  nextEmailAttemptAt: timestamp("next_email_attempt_at"),
  emailProviderId: text("email_provider_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("gfo_contact_details_contact_idx").on(table.contactId),
  index("gfo_contact_details_email_queue_idx").on(table.nextEmailAttemptAt)
    .where(sql`${table.emailState} = 'queued'`),
]);

export const gfoContactsRelations = relations(gfoContactsTable, ({ one }) => ({
  recruiter: one(gfoRecruitersTable, {
    fields: [gfoContactsTable.recruiterUserId],
    references: [gfoRecruitersTable.userId],
  }),
  candidate: one(gfoCandidatesTable, {
    fields: [gfoContactsTable.candidateUserId],
    references: [gfoCandidatesTable.userId],
  }),
  details: one(gfoContactDetailsTable, {
    fields: [gfoContactsTable.id],
    references: [gfoContactDetailsTable.contactId],
  }),
}));

export const gfoContactDetailsRelations = relations(gfoContactDetailsTable, ({ one }) => ({
  contact: one(gfoContactsTable, {
    fields: [gfoContactDetailsTable.contactId],
    references: [gfoContactsTable.id],
  }),
}));

export const gfoJobOpeningsTable = pgTable("gfo_job_openings", {
  id: text("id").primaryKey().$defaultFn(() => createId()),
  organisationId: text("organisation_id").notNull()
    .references(() => gfoPartnerOrganisationsTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  requirements: text("requirements").default("").notNull(),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [index("gfo_job_openings_org_idx").on(table.organisationId, table.createdAt)]);


export const gfoOpeningShortlistTable = pgTable("gfo_opening_shortlist", {
  openingId: text("opening_id").notNull()
    .references(() => gfoJobOpeningsTable.id, { onDelete: "cascade" }),
  candidateId: text("candidate_id").notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
  assigneeId: text("assignee_id").references(() => gfoRecruitersTable.userId, { onDelete: "set null" }),
  status: text("status", { enum: ["shortlisted", "contacted", "interviewing", "closed"] }).default("shortlisted").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.openingId, table.candidateId] }),
  index("gfo_opening_shortlist_candidate_idx").on(table.candidateId),
]);

export const gfoSavedSearchesTable = pgTable("gfo_saved_searches", {
  id: uuid("id").primaryKey().defaultRandom(),
  recruiterId: text("recruiter_id").notNull()
    .references(() => gfoRecruitersTable.userId, { onDelete: "cascade" }),
  organisationId: text("organisation_id").notNull()
    .references(() => gfoPartnerOrganisationsTable.id, { onDelete: "cascade" }),
  query: text("query").default("").notNull(),
  minYears: integer("min_years").default(0).notNull(),
  companyFilter: text("company_filter").default("").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  enabledAt: timestamp("enabled_at"),
  dueAt: timestamp("due_at"),
  retryAt: timestamp("retry_at"),
}, (table) => [
  uniqueIndex("gfo_saved_search_criteria_idx")
    .on(table.recruiterId, table.organisationId, table.query, table.minYears, table.companyFilter),
  index("gfo_saved_search_retry_idx").on(table.retryAt),
]);

export const gfoSavedSearchNoticesTable = pgTable("gfo_saved_search_notices", {
  savedSearchId: uuid("saved_search_id").notNull()
    .references(() => gfoSavedSearchesTable.id, { onDelete: "cascade" }),
  candidateId: text("candidate_id").notNull()
    .references(() => gfoCandidatesTable.userId, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.savedSearchId, table.candidateId] }),
  index("gfo_saved_search_notice_candidate_idx").on(table.candidateId),
]);
