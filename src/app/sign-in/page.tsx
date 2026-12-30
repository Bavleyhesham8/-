import { Suspense } from "react";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  getPersistentConfigurationError,
  isDevelopmentDemoMode,
} from "@/lib/app-config";
import { getCurrentSession } from "@/lib/auth-session";
import SignInForm from "@/components/sign-in-form";
import SetupRequired from "@/app/setup-required";

function safeNextPath(value: string | string[] | undefined) {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//")) {
    return "/";
  }
  if (candidate.includes("\\") || candidate.includes("\n") || candidate.includes("\r")) {
    return "/";
  }
  if (candidate.startsWith("/sign-in") || candidate.startsWith("/api/")) {
    return "/";
  }
  return candidate;
}

export default function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<SignInLoading />}>
      <SignInContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SignInContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  await connection();
  const configurationError = getPersistentConfigurationError();
  const nextPath = safeNextPath((await searchParams).next);

  if (configurationError) {
    if (!isDevelopmentDemoMode()) return <SetupRequired />;

    const cookieStore = await cookies();
    if (cookieStore.get("qithara-demo-session")?.value) {
      redirect(nextPath);
    }
    return <SignInForm mode="demo" nextPath={nextPath} />;
  }

  if (await getCurrentSession()) redirect(nextPath);

  return <SignInForm mode="persistent" nextPath={nextPath} />;
}

function SignInLoading() {
  return (
    <main className="setup-page" dir="rtl" aria-busy="true">
      <section className="setup-card">
        <p>جارٍ التحقق من إعداد تسجيل الدخول...</p>
      </section>
    </main>
  );
}
