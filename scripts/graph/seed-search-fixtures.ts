import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateResumeChunksTable,
  gfoCandidatesTable,
  gfoUserTable,
} from "@/db/schemas";
import { runCypherRead, runCypherWrite } from "@/lib/graph/driver";
import { normalizeSkill, toGraphSkillKey } from "@/lib/graph/normalize-skill";
import { redis } from "@/lib/redis";
import { FIXTURE_CANDIDATES, PROFILES } from "./search-fixtures";

export async function seedSearchFixtures(): Promise<Set<string>> {
  await redis.ping();
  if (await redis.dbsize() !== 0) throw new Error("Use an empty fixture Redis database");

  await db.execute(sql`create extension if not exists vector`);
  await migrate(db, { migrationsFolder: "db/migrations" });

  const profiles = Array.from(FIXTURE_CANDIDATES.values());
  const seeded = await db.transaction(async (tx) => {
    if ((await tx.select({ id: gfoUserTable.id }).from(gfoUserTable).limit(1)).length) {
      throw new Error("Use an empty fixture PostgreSQL database");
    }
    await tx.insert(gfoUserTable).values(profiles.map(({ id, name }) => ({
      id,
      name,
      email: `${id}@example.test`,
    })));
    const candidates = await tx.insert(gfoCandidatesTable).values(profiles.map((profile) => ({
      userId: profile.id,
      professionalTitle: profile.title,
      yearsExperience: profile.yearsExperience,
      location: profile.location,
      bio: profile.bio,
      resumeUrl: `fixtures/${profile.id}.pdf`,
    }))).returning({ id: gfoCandidatesTable.userId });
    await tx.insert(gfoCandidateResumeChunksTable).values(
      Object.entries(PROFILES).flatMap(([id, profile]) =>
        profile.chunks.map((chunkContent, chunkIndex) => ({
          id: `${id}-${chunkIndex}`,
          candidateUserId: id,
          chunkContent,
          chunkIndex,
        }))
      )
    );
    return new Set(candidates.map(({ id }) => id));
  });

  const index = redis.pipeline();
  for (const profile of profiles) {
    index.hset(`candidate:shadow:${profile.id}`, {
      exp: profile.yearsExperience,
      loc: profile.location.toLowerCase(),
      role: profile.title.toLowerCase(),
    });
    for (const skill of profile.skills) {
      index.sadd(`idx:skill:${toGraphSkillKey(skill)}`, profile.id);
    }
  }
  const writes = await index.exec();
  if (!writes || writes.some(([error]) => error)) throw new Error("Fixture Redis indexing failed");
  return seeded;
}

const ROLE_IDS = new Set([
  "frontend-engineer", "backend-engineer", "ml-engineer", "devops-engineer",
  "full-stack-developer", "data-engineer", "security-engineer", "staff-engineer", "product-designer",
]);

export async function seedFixtureGraph(): Promise<void> {
  const [status] = await runCypherRead<{ occupied: boolean }>("RETURN EXISTS { MATCH (n) } AS occupied");
  if (!status) throw new Error("Fixture Neo4j connection is unavailable");
  if (status.occupied) throw new Error("Use an empty fixture Neo4j database");

  const { default: taxonomy } = await import("../../data/skill-graph/taxonomy.v3.json");
  const profileSkills = new Set(Array.from(FIXTURE_CANDIDATES.values())
    .flatMap((profile) => profile.skills.map(normalizeSkill)));
  const skills = taxonomy.skills
    .map(({ id, name }) => ({ id, name, normalizedName: normalizeSkill(name) }))
    .filter((skill) => profileSkills.has(skill.normalizedName));
  const skillIds = new Set(skills.map((skill) => skill.id));
  const roles = taxonomy.roles
    .filter(({ id }) => ROLE_IDS.has(id))
    .map(({ id, title }) => ({ id, title, normalizedTitle: normalizeSkill(title) }));
  const aliases = taxonomy.aliases.flatMap(({ alias, skillId, roleId }) => {
    if ((skillId && skillIds.has(skillId)) || (roleId && ROLE_IDS.has(roleId))) {
      return [{ alias, normalizedAlias: normalizeSkill(alias), skillId, roleId }];
    }
    return [];
  });
  const relations = taxonomy.skillRelations.filter(({ fromSkillId, toSkillId }) =>
    skillIds.has(fromSkillId) && skillIds.has(toSkillId));
  const requirements = taxonomy.roleRequirements.filter(({ roleId, skillId }) =>
    ROLE_IDS.has(roleId) && skillIds.has(skillId));

  await runCypherWrite("UNWIND $skills AS row CREATE (s:Skill) SET s = row", { skills });
  await runCypherWrite("UNWIND $roles AS row CREATE (r:Role) SET r = row", { roles });
  await runCypherWrite(`
    UNWIND $aliases AS row
    MERGE (a:Alias {normalizedAlias: row.normalizedAlias})
    SET a.alias = row.alias
    WITH a, row
    OPTIONAL MATCH (s:Skill {id: row.skillId})
    OPTIONAL MATCH (r:Role {id: row.roleId})
    FOREACH (_ IN CASE WHEN s IS NULL THEN [] ELSE [1] END | MERGE (a)-[:ALIAS_OF]->(s))
    FOREACH (_ IN CASE WHEN r IS NULL THEN [] ELSE [1] END | MERGE (a)-[:ALIAS_OF_ROLE]->(r))
  `, { aliases });
  await runCypherWrite(`
    UNWIND $relations AS row
    MATCH (a:Skill {id: row.fromSkillId}), (b:Skill {id: row.toSkillId})
    CREATE (a)-[:RELATED_TO {weight: row.weight, relationType: row.relationType}]->(b)
    FOREACH (_ IN CASE WHEN row.directed = false THEN [1] ELSE [] END |
      CREATE (b)-[:RELATED_TO {weight: row.weight, relationType: row.relationType}]->(a)
    )
  `, { relations });
  await runCypherWrite(`
    UNWIND $requirements AS row
    MATCH (r:Role {id: row.roleId}), (s:Skill {id: row.skillId})
    CREATE (r)-[:REQUIRES {weight: row.weight}]->(s)
  `, { requirements });
}
