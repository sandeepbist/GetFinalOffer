import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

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
  contacter: text("contacter").notNull(),
  contactedAt: timestamp("contacted_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const gfoContactDetailsTable = pgTable("gfo_contact_details", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => createId()),
  contactId: text("contact_id")
    .notNull()
    .references(() => gfoContactsTable.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),

  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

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
