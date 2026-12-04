import type { CandidateFullProfileDTO } from "./candidate-dto";

export async function getCandidateFullById(
  id: string,
): Promise<CandidateFullProfileDTO> {
  const res = await fetch(`/api/candidate/${id}`);
  if (!res.ok) throw new Error("Failed to load candidate");
  return res.json();
}
