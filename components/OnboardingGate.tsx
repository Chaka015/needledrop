"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

// A signed-in fan who still has the placeholder `user_xxxx` name (or no fan
// row yet) is sent to onboarding to pick a real one, wherever they landed.
const ALLOWED = /^\/(onboarding|sign-in|sign-up)(\/|$)/;

export default function OnboardingGate({ needsOnboarding }: { needsOnboarding: boolean }) {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (needsOnboarding && !ALLOWED.test(pathname)) router.replace("/onboarding");
  }, [needsOnboarding, pathname, router]);

  return null;
}
