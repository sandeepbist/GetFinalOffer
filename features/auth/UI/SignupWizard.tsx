"use client";

import React, { FormEvent, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signUp } from "@/lib/auth/auth-client";
import { useRouter } from "next/navigation";
import { User, Mail, Lock } from "lucide-react";
import { LoadingIndicator } from "@/components/ui/loading-indicator";

export function SignupWizard({ recruiter = false }: { recruiter?: boolean }) {
  const router = useRouter();
  const destination = recruiter ? "/recruiter/onboarding" : "/dashboard";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const { data, error } = await signUp.email({
        name: fullName,
        email,
        password,
        callbackURL: destination,
      });
      if (error || !data?.user) {
        toast.error(error?.message || "Signup failed");
        return;
      }
      toast.success("Account created");
      router.push(destination);
    } catch {
      toast.error("Could not create your account. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const isValid = fullName.trim() && email.trim() && password.length >= 8;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0, duration: 0.3 }}
      >
        <label htmlFor="signup-name" className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-1.5">
          Full Name
        </label>
        <div className="relative group">
          <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted group-focus-within:text-primary transition-colors" />
          <Input
            id="signup-name"
            autoComplete="name"
            type="text"
            name="fullName"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="John Doe"
            className="pl-10 h-10"
          />
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1, duration: 0.3 }}
      >
        <label htmlFor="signup-email" className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-1.5">
          {recruiter ? "Work email" : "Email"}
        </label>
        <div className="relative group">
          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted group-focus-within:text-primary transition-colors" />
          <Input
            id="signup-email"
            autoComplete="email"
            type="email"
            name="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
            className="pl-10 h-10"
          />
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.3 }}
      >
        <label htmlFor="signup-password" className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-1.5">
          Password
        </label>
        <div className="relative group">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted group-focus-within:text-primary transition-colors" />
          <Input
            id="signup-password"
            autoComplete="new-password"
            type="password"
            name="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Min. 8 characters"
            className="pl-10 h-10"
          />
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.3 }}
        className="pt-2"
      >
        <Button
          type="submit"
          className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold h-10 shadow-lg shadow-primary/20 transition-all hover:shadow-xl hover:shadow-primary/30"
          disabled={loading || !isValid}
        >
          {loading ? (
            <LoadingIndicator label="Creating account..." />
          ) : (
            recruiter ? "Continue to work email verification" : "Get Started"
          )}
        </Button>
      </motion.div>

      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.4, duration: 0.3 }}
        className="text-xs text-center text-text-muted"
      >
        By clicking continue, you agree to our{" "}
        <a href="/legal/terms" className="text-primary hover:underline">
          Terms of Service
        </a>{" "}
        and{" "}
        <a href="/legal/privacy" className="text-primary hover:underline">
          Privacy Policy
        </a>
        .
      </motion.p>
    </form>
  );
}
