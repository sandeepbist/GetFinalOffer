"use client";

import React from "react";
import Image from "next/image";
import { motion } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import { ResumeUploadCard } from "./ResumeUploadCard";
import type { ResumeStatus, ResumeView } from "@/features/candidate/resume-contract";

export interface ProfileCardProps {
  name: string;
  title: string;
  email: string;
  location: string;
  experience: number;
  profileImage?: string;
  completion: number;
  skills: string[];
  resume: ResumeView | null;
  isLocked?: boolean;
  onResumeChange: (status: ResumeStatus) => void;
  onEdit?: () => void;
}

const ease = [0.22, 1, 0.36, 1] as const;

export const ProfileCard: React.FC<ProfileCardProps> = ({
  name,
  title,
  email,
  location,
  experience,
  profileImage = "/avatar.jpg",
  completion,
  skills,
  resume,
  isLocked = false,
  onResumeChange,
  onEdit,
}) => {
  return (
    <Card className="relative overflow-hidden border-border/80 bg-surface">
      {onEdit && (
        <Button
          className="absolute right-4 top-4 h-8 text-xs text-text-muted hover:text-heading"
          size="sm"
          variant="ghost"
          onClick={onEdit}
        >
          <Pencil size={14} className="mr-1.5" />
          Edit
        </Button>
      )}

      <CardContent className="space-y-6 pb-8 pt-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, ease }}
          className="flex justify-center"
        >
          <div className="relative">
            <Image
              src={profileImage}
              alt={name}
              width={88}
              height={88}
              className="rounded-full bg-muted object-cover ring-4 ring-surface shadow-sm"
            />
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.08, ease }}
          className="space-y-1 text-center"
        >
          <h3 className="text-xl font-bold tracking-tight text-heading">{name}</h3>
          <p className="text-sm font-medium text-text-muted">{title || "Add your role title"}</p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.14, ease }}
          className="w-full px-6"
        >
          <div className="mb-2 flex justify-between text-[11px] font-bold uppercase tracking-wider text-text-muted">
            <span>Profile Strength</span>
            <span>{completion}%</span>
          </div>
          <Progress value={completion} className="h-1.5 rounded-full bg-muted" />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.2, ease }}
          className="space-y-4 border-t border-border/75 px-4 pt-6 text-left"
        >
          <div className="flex items-center justify-between text-sm">
            <span className="text-text-muted">Email</span>
            <span className="max-w-[180px] truncate font-medium text-heading" title={email}>
              {email}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-text-muted">Location</span>
            <span className="font-medium text-heading">{location || "-"}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-text-muted">Experience</span>
            <span className="font-medium text-heading">{experience > 0 ? `${experience} years` : "-"}</span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.26, ease }}
          className="px-4 pt-2 text-left"
        >
          <p className="mb-3 text-[11px] font-bold uppercase tracking-wider text-text-muted">Top Skills</p>
          {skills.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {skills.slice(0, 6).map((skill) => (
                <span
                  key={skill}
                  className="rounded-md border border-border/80 bg-highlight px-2.5 py-1 text-xs font-medium text-text"
                >
                  {skill}
                </span>
              ))}
              {skills.length > 6 && (
                <span className="px-1 py-1 text-xs text-text-subtle">+{skills.length - 6}</span>
              )}
            </div>
          ) : (
            <p className="text-sm italic text-text-subtle">No skills added yet.</p>
          )}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.32, ease }}
          className="mt-6 flex flex-col gap-3 border-t border-border/75 px-4 pt-6"
        >
          <ResumeUploadCard view={resume} onChanged={onResumeChange} locked={isLocked} />
        </motion.div>
      </CardContent>
    </Card>
  );
};
