import assert from "node:assert/strict";
import test from "node:test";
import { ExtractedSkillSchema, parseResumeSkills } from "./ingestion-dto";

test("resume skill evidence cannot claim interview verification", () => {
    const skill = {
        name: "TypeScript",
        confidence: 0.99,
        evidence: "Built a typed API",
    };

    assert.equal(ExtractedSkillSchema.safeParse({
        ...skill,
        evidenceType: "resume_section",
    }).success, true);
    assert.equal(ExtractedSkillSchema.safeParse({
        ...skill,
        evidenceType: "interview_verified",
    }).success, false);
});

test("model output retains confidence and receives resume provenance", () => {
    const skill = { name: " TypeScript ", confidence: 0.99, evidence: "Built a typed API" };

    assert.deepEqual(parseResumeSkills({
        skills: [{ ...skill, evidenceType: "interview_verified" }, { ...skill, confidence: 2 }],
    }), [{ ...skill, name: "TypeScript", evidenceType: "resume_section" }]);
});
