import type { CandidateSummaryDTO } from "@/features/recruiter/candidates-dto";

type Profile = Pick<CandidateSummaryDTO, "title" | "yearsExperience" | "skills" | "bio"> & {
  chunks: string[];
};

export const PROFILES = {
  "eval-frontend": {
    title: "Senior Frontend Engineer",
    yearsExperience: 8,
    skills: ["React", "TypeScript", "Next.js", "Web Accessibility (a11y)"],
    bio: "Maintained a React component library and migrated checkout flows to TypeScript.",
    chunks: ["Senior frontend engineer shipping accessible React and TypeScript components with Next.js."],
  },
  "eval-sparse-node": {
    title: "Backend Developer",
    yearsExperience: 3,
    skills: ["Node.js", "PostgreSQL"],
    chunks: [],
  },
  "eval-career-switch": {
    title: "Backend Engineer",
    yearsExperience: 4,
    skills: ["Node.js", "PostgreSQL", "RESTful API Design"],
    bio: "Former music teacher. For the past four years I have owned Express services and relational migrations.",
    chunks: [
      "Backend engineer delivering production Node.js services backed by PostgreSQL.",
      "Previous career in music education. Designed lessons and managed school ensembles.",
    ],
  },
  "eval-full-stack": {
    title: "Senior Full Stack Developer",
    yearsExperience: 9,
    skills: ["React", "TypeScript", "Node.js", "PostgreSQL"],
    bio: "Led delivery of React dashboards and internal APIs for a logistics marketplace.",
    chunks: ["Senior full stack developer building React and TypeScript frontends and Node.js/PostgreSQL services."],
  },
  "eval-ml": {
    title: "Applied ML Engineer",
    yearsExperience: 5,
    skills: ["Python", "PyTorch"],
    bio: "Trained vision models in PyTorch and maintained production inference jobs.",
    chunks: ["Machine learning engineer training and serving PyTorch models for document classification."],
  },
  "eval-platform": {
    title: "Platform Engineer",
    yearsExperience: 7,
    skills: ["Kubernetes", "HashiCorp Terraform", "Docker"],
    bio: "Automated provisioning and operated Kubernetes clusters across three regions.",
    chunks: ["DevOps and platform engineering with Kubernetes, Terraform, Docker and release automation."],
  },
  "eval-data": {
    title: "Data Engineer",
    yearsExperience: 6,
    skills: ["Apache Spark", "Apache Airflow", "Python", "SQL"],
    bio: "Maintained reliable batch ingestion, backfills, and warehouse transforms.",
    chunks: ["Data engineer designing Spark jobs and orchestrating them with Apache Airflow."],
  },
  "eval-security": {
    title: "Application Security Engineer",
    yearsExperience: 7,
    skills: ["Application Security (AppSec)", "OWASP Top 10 Security Risks"],
    bio: "Reviewed authentication flows and led the remediation of defects across web services.",
    chunks: ["Application security engineer owning threat models, code review, and penetration testing."],
  },
  "eval-mobile": {
    title: "Mobile Developer",
    yearsExperience: 5,
    skills: ["React Native", "React", "TypeScript"],
    bio: "Shipped a React Native app and maintained its offline data model.",
    chunks: ["Mobile developer building cross-platform React Native apps in TypeScript."],
  },
  "eval-systems": {
    title: "Staff Software Engineer",
    yearsExperience: 12,
    skills: ["Distributed Systems Engineering", "System Design & Architecture", "Go"],
    bio: "Led migration of a payment ledger to a replicated event-driven architecture.",
    chunks: ["Staff engineer responsible for distributed systems, replication, and technical direction."],
  },
  "eval-design": {
    title: "Product Designer",
    yearsExperience: 6,
    skills: ["Figma", "User Experience (UX) Design", "UX Research & User Testing"],
    bio: "Interviewed users and prototyped workflows for a small-business billing product.",
    chunks: ["Product designer leading UX research and interactive Figma prototyping."],
  },
  "eval-nurse": {
    title: "Registered Nurse",
    yearsExperience: 10,
    skills: ["Patient Monitoring"],
    bio: "Coordinated ICU patient care and trained new nurses on clinical protocols.",
    chunks: ["Registered nurse with experience in patient care and care team coordination."],
  },
} satisfies Record<string, Profile>;

export const FIXTURE_CANDIDATES = new Map(
  Object.entries<Profile>(PROFILES).map(([id, profile]) => [id, {
    id,
    name: id,
    title: profile.title,
    yearsExperience: profile.yearsExperience,
    skills: profile.skills,
    bio: profile.bio,
    location: "Remote",
    companyCleared: null,
  } satisfies CandidateSummaryDTO])
);
