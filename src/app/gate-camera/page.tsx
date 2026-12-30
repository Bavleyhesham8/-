import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  getPersistentConfigurationError,
  isDevelopmentDemoMode,
} from "@/lib/app-config";
import { getCurrentSession } from "@/lib/auth-session";
import { hasScreenAccess, type AccessRole } from "@/lib/access-control";
import GateCameraCapture from "@/components/gate-camera-capture";
import SetupRequired from "@/app/setup-required";

export default function GateCameraPage() {
  return (
    <Suspense fallback={<GateCameraLoading />}>
      <GateCameraContent />
    </Suspense>
  );
}

function GateCameraMessage({
  title,
  description,
  showHome = true,
}: {
  title: string;
  description: string;
  showHome?: boolean;
}) {
  return (
    <main
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-[#071510] px-4 py-8"
    >
      <section className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl">
        <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-100 bg-white p-1.5 shadow-sm">
          <Image
            src="/david-lyre-logo-v2.svg"
            alt="شعار مركز قيثارة داود"
            width={56}
            height={56}
            priority
            style={{ width: 56, height: 56 }}
          />
        </span>
        <h1 className="text-lg font-black text-slate-900">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">{description}</p>
        {showHome && (
          <Link
            href="/"
            className="mt-4 inline-flex rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white"
          >
            العودة للنظام
          </Link>
        )}
      </section>
    </main>
  );
}

async function GateCameraContent() {
  await connection();
  const configurationError = getPersistentConfigurationError();
  if (configurationError) {
    if (!isDevelopmentDemoMode()) return <SetupRequired />;
    return (
      <GateCameraMessage
        title="كاميرا البوابة غير متاحة في العرض التجريبي"
        description="التقاط الصور ومزامنتها مع شاشة البوابة يحتاج تشغيل وضع قاعدة البيانات الدائمة وVercel Blob."
      />
    );
  }

  const session = await getCurrentSession();
  if (!session) redirect("/sign-in?next=%2Fgate-camera");
  const role: AccessRole =
    session.user.role === "admin"
      ? "admin"
      : session.user.role === "viewer"
        ? "viewer"
        : "staff";
  const allowedScreens = session.user.allowedScreens
    ? session.user.allowedScreens.split(",").filter(Boolean)
    : [];
  if (!hasScreenAccess(role, allowedScreens, "gate")) {
    return (
      <GateCameraMessage
        title="لا تملك صلاحية البوابة"
        description="هذا الحساب لا يملك صلاحية الوصول إلى شاشة بوابة الدخول والخروج. استخدم حسابًا آخر مسموحًا له بالبوابة."
      />
    );
  }

  return <GateCameraCapture userName={session.user.name} />;
}

function GateCameraLoading() {
  return (
    <main
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-[#071510] px-4 text-white"
    >
      <p className="text-sm font-bold text-emerald-100">
        جارٍ تجهيز كاميرا البوابة...
      </p>
    </main>
  );
}
