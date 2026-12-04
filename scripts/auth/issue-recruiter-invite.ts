import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { hashRecruiterInvite, matchesOrganisationDomain } from "../../lib/auth/recruiter-invite";

const input = z.tuple([z.string().min(1), z.string().trim().toLowerCase().email()])
  .safeParse(process.argv.slice(2));

async function main() {
  if (!input.success || !process.env.DATABASE_URL) {
    throw new Error("Set DATABASE_URL and pass an organisation ID and work email");
  }
  const [organisationId, email] = input.data;
  const code = randomBytes(32).toString("base64url");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const org = await client.query<{ domain: string }>(
      "select domain from gfo_partner_organisations where id = $1", [organisationId],
    );
    const domain = org.rows[0]?.domain;
    if (!domain || !matchesOrganisationDomain(email, domain)) {
      throw new Error("Work email must match the partner organisation domain");
    }
    await client.query(
      `insert into gfo_recruiter_invites (token_hash, organisation_id, email, expires_at)
       values ($1, $2, $3, now() + interval '7 days')`,
      [hashRecruiterInvite(code), organisationId, email],
    );
    console.log(code);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not issue an invite");
  process.exitCode = 1;
});
