import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: "var(--skin-bg)" }}>
      <SignIn fallbackRedirectUrl="/" signUpFallbackRedirectUrl="/onboarding" />
    </div>
  );
}
