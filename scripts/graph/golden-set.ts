import { z } from "zod";
import type { PROFILES } from "./search-fixtures";

export const goldenQuerySchema = z.object({
  query: z.string().trim().min(1),
  intent: z.string().optional(),
  keywords: z.array(z.string().trim().min(1)).min(1).optional(),
  relevance: z.record(z.string(), z.number().int().min(0).max(3)),
});

export type GoldenQuery = z.infer<typeof goldenQuerySchema>;

// Grades: 3 direct match, 2 strongly adjacent, 1 meaningful overlap, 0 unrelated.
// Omitted IDs have grade 0. Keywords supply fixed inputs for the SQL text arm.
export const GOLDEN_SET = [
  {
    query: "frontend engineer react typescript",
    intent: "React component work for the web",
    keywords: ["React", "TypeScript"],
    relevance: { "eval-frontend": 3, "eval-full-stack": 2, "eval-mobile": 1 },
  },
  {
    query: "backend engineer nodejs postgres",
    intent: "Production backend work with Node.js and PostgreSQL, including sparse profiles",
    keywords: ["Node.js", "PostgreSQL"],
    relevance: { "eval-career-switch": 3, "eval-sparse-node": 3, "eval-full-stack": 2 },
  },
  {
    query: "machine learning engineer pytorch",
    intent: "Hands-on model training in PyTorch",
    keywords: ["PyTorch"],
    relevance: { "eval-ml": 3 },
  },
  {
    query: "devops kubernetes terraform",
    intent: "Infrastructure automation and cluster operations",
    keywords: ["Kubernetes", "Terraform"],
    relevance: { "eval-platform": 3 },
  },
  {
    query: "senior full stack developer",
    intent: "Lead delivery across the frontend and backend",
    keywords: ["full stack"],
    relevance: { "eval-full-stack": 3, "eval-frontend": 1, "eval-career-switch": 1 },
  },
  {
    query: "data engineer spark airflow",
    intent: "Batch data pipelines and orchestration",
    keywords: ["Spark", "Airflow"],
    relevance: { "eval-data": 3 },
  },
  {
    query: "security engineer",
    intent: "Application security ownership",
    keywords: ["application security", "penetration testing"],
    relevance: { "eval-security": 3 },
  },
  {
    query: "mobile developer react native",
    intent: "Cross-platform mobile work",
    keywords: ["React Native"],
    relevance: { "eval-mobile": 3, "eval-frontend": 1, "eval-full-stack": 1 },
  },
  {
    query: "staff engineer distributed systems",
    intent: "Senior systems design with replication experience",
    keywords: ["distributed systems", "replication"],
    relevance: { "eval-systems": 3 },
  },
  {
    query: "product designer",
    intent: "Product design, user research, and prototyping",
    keywords: ["product designer", "UX"],
    relevance: { "eval-design": 3 },
  },
  {
    query: "React",
    intent: "General React experience, including React Native",
    relevance: { "eval-frontend": 3, "eval-full-stack": 3, "eval-mobile": 2 },
  },
  {
    query: "production backend engineer with an earlier teaching career",
    intent: "Current backend evidence plus an earlier career in education",
    keywords: ["music teacher", "music education", "backend engineer"],
    relevance: { "eval-career-switch": 3, "eval-sparse-node": 1, "eval-full-stack": 1 },
  },
  {
    query: "music teacher for school ensembles",
    intent: "Current classroom teaching, with partial credit for a past teaching career",
    keywords: ["music teacher"],
    relevance: { "eval-career-switch": 1 },
  },
] satisfies Array<Omit<GoldenQuery, "relevance"> & {
  relevance: Partial<Record<keyof typeof PROFILES, number>>;
}>;
