import { and, eq, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateResumeVersionsTable as versions,
  gfoCandidateSkillsTable as profileSkills,
  gfoSkillsLibraryTable as library,
} from "@/db/schemas";
import { normalizeSkill } from "@/lib/graph/normalize-skill";
import { lockCandidate } from "./candidate-writes";
import { resumePath } from "./resume-versions";

export async function listExtractedResumeSkills(userId: string, versionId: string) {
  const [row] = await db.select({ skills: versions.extractedSkills }).from(versions).where(and(
    eq(versions.candidateUserId, userId), eq(versions.id, versionId), eq(versions.status, "ready"),
  ));
  return row?.skills ?? [];
}

export function correctExtractedResumeSkill(userId: string, input: {
  versionId: string;
  skillName: string;
  replacementSkillId: string | null;
}) {
  return db.transaction(async (tx) => {
    const candidate = await lockCandidate(tx, userId);
    if (!candidate || candidate.resumeUrl !== resumePath(userId, input.versionId)) return "unavailable";
    const active = and(eq(versions.candidateUserId, userId), eq(versions.id, input.versionId), eq(versions.status, "ready"));
    const [version] = await tx.select({ skills: versions.extractedSkills }).from(versions).where(active);
    const extracted = version?.skills ?? [];
    const original = normalizeSkill(input.skillName);
    const remaining = extracted.filter(({ name }) => normalizeSkill(name) !== original);
    if (remaining.length === extracted.length) return "unavailable";

    if (input.replacementSkillId) {
      const skillId = input.replacementSkillId;
      const [replacement] = await tx.select({ id: library.id }).from(library).where(eq(library.id, skillId));
      if (!replacement) return "unknown-skill";
      const [existing] = await tx.select({ id: profileSkills.id }).from(profileSkills).where(and(
        eq(profileSkills.candidateUserId, userId), eq(profileSkills.skillId, skillId),
      ));
      if (!existing) await tx.insert(profileSkills).values({ candidateUserId: userId, skillId });
    }

    await tx.update(versions).set({
      extractedSkills: remaining,
      searchSyncedAt: null,
      skillRevision: sql`${versions.skillRevision} + 1`,
    }).where(active);
    return "saved";
  });
}
