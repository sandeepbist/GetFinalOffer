"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check, X, BellRing } from "lucide-react";
import { WelcomeBanner } from "./components/WelcomeBanner";
import { ProfileCard } from "./components/ProfileCard";
import { ProfileProfessionalForm } from "./components/ProfileProfessionalForm";
import { InterviewProgressManager } from "./components/InterviewProgressManager";
import { AccountDataCard } from "./components/AccountDataCard";
import { ResumeSkillsCard } from "./components/ResumeSkillsCard";
import { DiscoveryPreferencesCard } from "./components/DiscoveryPreferencesCard";
import { HideOrganisations } from "./components/HideOrganisations";
import { authClient } from "@/lib/auth/auth-client";
import {
  getCandidateProfile,
  getAllCompanies,
  getAllSkills,
  saveInterviewProgress,
  updateCandidateProfile,
  requestCandidateVerification,
} from "@/features/candidate/candidate-use-cases";
import type { TUserAuth } from "@/lib/auth/auth-types";
import {
  getAllPartnerOrganisations,
  setHiddenOrganisationsForCandidate,
} from "@/features/organisation/partner-organisations-use-cases";
import {
  getCandidateInvites,
  respondToInvite,
} from "@/features/contacts/contact-use-cases";
import type { PartnerOrganisationDTO } from "@/features/organisation/partner-organisations-dto";
import type {
  CandidateProfileSummaryDTO,
  InterviewProgressEntryDTO,
} from "@/features/candidate/candidate-dto";
import type { CandidateInviteDTO, InviteAction } from "@/features/contacts/contact-dto";
import type { CompanyDTO } from "./components/SingleCompanySelect";
import type { SkillDTO } from "./components/SkillMultiSelect";
import type { InterviewProgress } from "./components/InterviewProgressItem";
import { VerificationStatus, VerifyCallout } from "./components/VerifyCallout";
import { Skeleton } from "@/components/ui/skeleton";
import { useCandidateResume } from "./use-candidate-resume";

function DashboardSkeleton() {
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-6 py-8">
      <div className="space-y-2.5">
        <Skeleton className="h-10 w-64 rounded-xl" />
        <Skeleton className="h-5 w-48" />
      </div>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="h-fit space-y-6 rounded-2xl border border-border bg-surface p-6">
          <Skeleton className="h-20 w-20 rounded-full" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="lg:col-span-2 space-y-6">
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    </main>
  );
}


export default function CandidateDashboard({ user }: { user: TUserAuth }) {
  const router = useRouter();
  const { data: session, error } = authClient.useSession();
  const isCurrentUser = session?.user.id === user.id;
  const [profile, setProfile] = useState<CandidateProfileSummaryDTO | null>(null);
  const [profileState, setProfileState] = useState<"loading" | "ready" | "error">("loading");
  const [profileRevision, setProfileRevision] = useState(0);
  const [companies, setCompanies] = useState<CompanyDTO[]>([]);
  const [skills, setSkills] = useState<SkillDTO[]>([]);
  const [partnerOrgs, setPartnerOrgs] = useState<PartnerOrganisationDTO[]>([]);
  const [catalogueFailed, setCatalogueFailed] = useState(false);
  const [catalogueRevision, setCatalogueRevision] = useState(0);
  const [hiddenOrgs, setHiddenOrgs] = useState<string[]>([]);
  const [invites, setInvites] = useState<CandidateInviteDTO[]>([]);
  const [inviteState, setInviteState] = useState<"loading" | "ready" | "error">("loading");
  const [inviteRevision, setInviteRevision] = useState(0);
  const [updatingInvite, setUpdatingInvite] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [formVals, setFormVals] = useState({
    professionalTitle: "",
    currentRole: "",
    yearsExperience: "",
    location: "",
    about: "",
  });
  const [selSkills, setSelSkills] = useState<string[]>([]);
  const hasProfile = profile?.userId === user.id;
  const { resumeView, handleResumeChange } = useCandidateResume(isCurrentUser && hasProfile ? user.id : null);

  const getErrorMessage = (err: unknown) => err instanceof Error ? err.message : String(err);

  async function refreshProfile() {
    try {
      setProfile(await getCandidateProfile());
    } catch {
      toast.error("Saved. Reload to see the latest profile.");
    }
  }

  useEffect(() => {
    if (error || (session && !isCurrentUser)) router.replace("/auth");
  }, [error, isCurrentUser, router, session]);

  useEffect(() => {
    if (!isCurrentUser) return;
    const controller = new AbortController();
    getCandidateProfile(controller.signal).then((fresh) => {
      if (controller.signal.aborted) return;
      setProfile(fresh);
      setHiddenOrgs(fresh?.hiddenOrganisationIds ?? []);
      setProfileState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setProfileState("error");
    });
    return () => controller.abort();
  }, [isCurrentUser, profileRevision]);

  useEffect(() => {
    if (!isCurrentUser) return;
    const controller = new AbortController();
    getCandidateInvites(controller.signal).then((fresh) => {
      if (controller.signal.aborted) return;
      setInvites(fresh);
      setInviteState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setInviteState("error");
    });
    return () => controller.abort();
  }, [isCurrentUser, inviteRevision]);

  useEffect(() => {
    if (!isCurrentUser) return;
    let cancelled = false;
    void Promise.allSettled([
      getAllCompanies({ requireSuccess: true }),
      getAllSkills(),
      getAllPartnerOrganisations(),
    ]).then(([companyResult, skillResult, organisationResult]) => {
      if (cancelled) return;
      if (companyResult.status === "fulfilled") setCompanies(companyResult.value);
      if (skillResult.status === "fulfilled") setSkills(skillResult.value);
      if (organisationResult.status === "fulfilled") setPartnerOrgs(organisationResult.value);
      setCatalogueFailed([companyResult, skillResult, organisationResult].some((result) => result.status === "rejected"));
    });
    return () => { cancelled = true; };
  }, [catalogueRevision, isCurrentUser]);

  function editProfile() {
    setFormVals({
      professionalTitle: profile?.professionalTitle ?? "",
      currentRole: profile?.currentRole ?? "",
      yearsExperience: profile ? String(profile.yearsExperience) : "",
      location: profile?.location ?? "",
      about: profile?.bio ?? "",
    });
    setSelSkills(profile?.skillIds ?? []);
    setEditing(true);
  }

  const toggleHidden = (orgId: string) => {
    setHiddenOrgs((prev) =>
      prev.includes(orgId)
        ? prev.filter((id) => id !== orgId)
        : [...prev, orgId]
    );
  };

  const saveHidden = async () => {
    try {
      await setHiddenOrganisationsForCandidate(hiddenOrgs);
      toast.success("Visibility settings saved");
    } catch {
      toast.error("Could not save visibility settings");
    }
  };

  const handleInviteResponse = async (id: string, status: InviteAction) => {
    if (updatingInvite) return;
    setUpdatingInvite(id);
    try {
      const ok = await respondToInvite(id, status);
      if (!ok) throw new Error("Failed to update invitation");
      const messages: Record<InviteAction, string> = {
        accepted: "Invite accepted",
        rejected: "Invite declined",
        blocked: "Recruiter blocked",
        reported: "Report submitted",
      };
      toast.success(messages[status]);
      setInvites((current) => current.map((invite) => {
        if (invite.id !== id) return invite;
        if (status === "blocked") return { ...invite, blocked: true };
        if (status === "reported") return { ...invite, reported: true };
        return { ...invite, status };
      }));
      setInviteState("loading");
      setInviteRevision((revision) => revision + 1);
    } catch {
      toast.error("Failed to update invitation");
    } finally {
      setUpdatingInvite(null);
    }
  };

  if (!isCurrentUser || profileState === "loading") return <DashboardSkeleton />;

  if (profileState === "error") {
    return (
      <main className="flex min-h-[70vh] items-center justify-center px-6">
        <Card className="max-w-md border-border/80 bg-surface">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <p role="alert" className="text-sm font-medium text-heading">Could not load your profile</p>
            <Button onClick={() => {
              setProfileState("loading");
              setProfileRevision((revision) => revision + 1);
            }}>Retry</Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  const isProfileComplete = !!(
    profile &&
    profile.professionalTitle &&
    profile.location
  );

  const entries: InterviewProgress[] =
    (profile?.interviewProgress ?? []).map((e) => ({
      id: e.id,
      companyId: e.companyId,
      position: e.position,
      roundsCleared: String(e.roundsCleared),
      totalRounds: String(e.totalRounds),
      status: e.status,
      verificationStatus: e.verificationStatus as VerificationStatus,
      dateCleared: e.dateCleared,
    }));

  const handleSaveProgress = async (updated: InterviewProgress[]): Promise<boolean> => {
    const dto: InterviewProgressEntryDTO[] = updated.map((e) => ({
      id: e.id,
      companyId: e.companyId,
      position: e.position,
      roundsCleared: Number(e.roundsCleared),
      totalRounds: Number(e.totalRounds),
      status: e.status,
      verificationStatus: e.verificationStatus as VerificationStatus,
      dateCleared: e.dateCleared,
    }));
    try {
      if (!await saveInterviewProgress(dto)) throw new Error("Failed to save interview progress");
    } catch {
      toast.error("Failed to save interview progress");
      return false;
    }
    await refreshProfile();
    toast.success("Interview progress saved");
    return true;
  };

  const saveProfile = async () => {
    try {
      const saved = await updateCandidateProfile({
        professionalTitle: formVals.professionalTitle,
        currentRole: formVals.currentRole,
        yearsExperience: Number(formVals.yearsExperience),
        location: formVals.location,
        bio: formVals.about,
        skillIds: selSkills,
      });
      if (!saved) throw new Error("Failed to update profile");
      setEditing(false);
      await refreshProfile();
      toast.success("Profile updated");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err) || "Failed to update profile");
    }
  };

  const handleProfileVerify = async (data: {
    subject: string;
    notes: string;
    links: string;
    files: File[];
  }) => {
    try {
      const combinedNotes = data.links
        ? `${data.notes}\n\nLinks provided:\n${data.links}`
        : data.notes;

      const ok = await requestCandidateVerification({
        action: "profile",
        subject: data.subject,
        notes: combinedNotes,
        files: data.files,
      });

      if (ok) {
        await refreshProfile();
        toast.success("Verification submitted for review");
      } else {
        toast.error("Failed to submit verification request");
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err) || "Failed to submit verification request");
    }
  };

  const completionFields = [
    profile?.professionalTitle,
    profile?.currentRole,
    profile && String(profile.yearsExperience),
    profile?.location,
    profile?.bio,
    resumeView?.active,
  ];
  const filledCount = completionFields.filter((f) => f).length;
  const completion = Math.round((filledCount / completionFields.length) * 100);

  const skillNames = profile?.skills ?? [];

  return (
    <main className="mx-auto min-h-screen max-w-7xl space-y-6 bg-section px-6 py-8">
      <WelcomeBanner name={user.name} />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <ProfileCard
          name={user.name}
          email={user.email}
          title={profile?.professionalTitle || ""}
          location={profile?.location || ""}
          experience={profile?.yearsExperience || 0}
          profileImage={user.image || "/avatar.jpg"}
          completion={completion}
          skills={skillNames}
          resume={resumeView}
          isLocked={!isProfileComplete}
          onResumeChange={handleResumeChange}
          onEdit={editProfile}
        />

        <div className="lg:col-span-2 space-y-6">
          {inviteState === "loading" && <p role="status" className="text-sm text-text-muted">Loading recruiter invites…</p>}
          {inviteState === "error" && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-sm text-text-muted">Could not load recruiter invites.</p>
              <Button size="sm" variant="outline" onClick={() => {
                setInviteState("loading");
                setInviteRevision((revision) => revision + 1);
              }}>Retry invites</Button>
            </div>
          )}
          {invites.length > 0 && (
            <Card className="border-primary/20 bg-primary/5">
              <CardHeader className="border-b border-primary/15 pb-3">
                <CardTitle className="text-lg flex items-center gap-2 text-heading">
                  <BellRing className="w-5 h-5" /> Recruiter Invites
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                {invites.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex items-center justify-between rounded-xl border border-border/80 bg-surface/90 p-4"
                  >
                    <div>
                      <p className="font-bold text-heading">
                        {invite.organisationName}
                      </p>
                      <p className="text-sm text-text-muted">
                        {invite.recruiterName} wants to connect
                      </p>
                      {invite.status === "pending" && !invite.blocked && (
                        <p className="text-sm text-text-muted">
                          Accepting shares your email and resume with this recruiter.
                        </p>
                      )}
                      <p className="text-xs text-text-subtle mt-1">
                        {new Date(invite.contactedAt).toLocaleDateString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      {invite.status === "pending" && !invite.blocked ? (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={updatingInvite !== null || inviteState === "loading"}
                            aria-label={`Decline invitation from ${invite.recruiterName}`}
                            className="text-text-muted hover:text-destructive hover:bg-destructive/10"
                            onClick={() =>
                              handleInviteResponse(invite.id, "rejected")
                            }
                          >
                            <X className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            disabled={updatingInvite !== null || inviteState === "loading"}
                            aria-label={`Accept invitation from ${invite.recruiterName}`}
                            className="min-w-[92px]"
                            onClick={() =>
                              handleInviteResponse(invite.id, "accepted")
                            }
                          >
                            <Check className="w-4 h-4 mr-2" /> Accept
                          </Button>
                        </div>
                      ) : (
                        <Badge
                          variant={
                            invite.status === "accepted" ? "default" : "destructive"
                          }
                        >
                          {invite.blocked ? "blocked" : invite.status}
                        </Badge>
                      )}
                      {!invite.blocked && (
                        <Button variant="outline" size="sm"
                          disabled={updatingInvite !== null || inviteState === "loading"}
                          aria-label={`Block ${invite.recruiterName}`}
                          onClick={() => {
                            if (window.confirm(`Block ${invite.recruiterName} and revoke their access to your contact details?`)) {
                              void handleInviteResponse(invite.id, "blocked");
                            }
                          }}>
                          Block
                        </Button>
                      )}
                      {!invite.reported && (
                        <Button variant="ghost" size="sm"
                          disabled={updatingInvite !== null || inviteState === "loading"}
                          aria-label={`Report ${invite.recruiterName}`}
                          onClick={() => void handleInviteResponse(invite.id, "reported")}>
                          Report
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <InterviewProgressManager
            interviewProgress={entries}
            availableCompanies={companies}
            isLocked={!isProfileComplete}
            onSave={handleSaveProgress}
            onVerificationSubmitted={refreshProfile}
          />
        </div>
      </div>

      {profile && (
        <div className="space-y-6">
          {resumeView?.resume?.status === "ready" && (
            <ResumeSkillsCard
              key={resumeView.resume.id}
              versionId={resumeView.resume.id}
              availableSkills={skills}
              onCorrected={refreshProfile}
            />
          )}
          <DiscoveryPreferencesCard
            name={user.name}
            title={profile.professionalTitle}
            location={profile.location}
          />
          <HideOrganisations
            partnerOrgs={partnerOrgs}
            hiddenOrgs={hiddenOrgs}
            onToggle={toggleHidden}
            onSave={saveHidden}
          />
        </div>
      )}

      {profile && (
        <div>
          <VerifyCallout
            context="profile"
            status={profile.verificationStatus ?? "unverified"}
            onSubmit={handleProfileVerify}
          />
        </div>
      )}

      {catalogueFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-text-muted">Some company, skill, or organisation options could not load.</p>
          <Button size="sm" variant="outline" onClick={() => {
            setCatalogueFailed(false);
            setCatalogueRevision((revision) => revision + 1);
          }}>Retry options</Button>
        </div>
      )}
      <AccountDataCard />

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>Edit your profile</DialogTitle>
          <DialogDescription>Update the experience and skills visible on your profile.</DialogDescription>
          <ProfileProfessionalForm
            values={formVals}
            availableSkills={skills}
            selectedSkillIds={selSkills}
            onChangeField={(e) =>
              setFormVals((f) => ({ ...f, [e.target.name]: e.target.value }))
            }
            onChangeSkillIds={setSelSkills}
            onSave={saveProfile}
            onCancel={() => setEditing(false)}
          />
        </DialogContent>
      </Dialog>
    </main>
  );
}
