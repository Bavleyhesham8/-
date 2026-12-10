import { Suspense } from "react";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  getPersistentConfigurationError,
  isDevelopmentDemoMode,
} from "@/lib/app-config";
import { getCurrentSession } from "@/lib/auth-session";
import { demoUsers } from "@/lib/demo-data";
import {
  listResidentsForCurrentUser,
  listStaffForAdministrator,
} from "@/lib/resident-data";
import { listInventoryForCurrentUser } from "@/lib/inventory-data";
import { listKitchenWithdrawalsForCurrentUser } from "@/lib/kitchen-withdrawals-data";
import { listCanteenForCurrentUser } from "@/lib/canteen-data";
import { listCanteenSalesForAdministrator } from "@/lib/canteen-sales-data";
import { listMeatSalesForAdministrator } from "@/lib/meat-sales-data";
import { listCustodyDataForCurrentUser } from "@/lib/custody-data";
import { listStaffDataForCurrentUser } from "@/lib/staff-data";
import { listStaffAttendanceForCurrentUser } from "@/lib/staff-attendance-data";
import { listGateDataForCurrentUser } from "@/lib/gate-data";
import { listAuditLogsForAdministrator } from "@/lib/audit-log-data";
import { listLookupDataForCurrentUser } from "@/lib/lookup-data";
import { listResidentFinanceForAdministrator } from "@/lib/resident-finance-data";
import { listResidentCustodyChargesForCurrentUser } from "@/lib/center-custody-data";
import { listTreatmentForCurrentUser } from "@/lib/treatment-data";
import { hasScreenAccess } from "@/lib/access-control";
import CenterDashboard from "@/components/center-dashboard";
import SetupRequired from "@/app/setup-required";

export default function Home() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardPage />
    </Suspense>
  );
}

async function DashboardPage() {
  await connection();
  const configurationError = getPersistentConfigurationError();

  if (configurationError) {
    if (!isDevelopmentDemoMode()) {
      return <SetupRequired />;
    }
    const cookieStore = await cookies();
    const demoSession = cookieStore.get("qithara-demo-session")?.value;
    if (!demoSession) {
      redirect("/sign-in");
    }
    const demoUser =
      demoUsers.find((user) => user.id === demoSession) ??
      (demoSession === "1" ? demoUsers[0] : undefined);
    if (!demoUser) {
      redirect("/sign-in");
    }
    return (
      <CenterDashboard
        currentUser={demoUser}
        initialUsers={demoUsers}
      />
    );
  }

  const session = await getCurrentSession();
  if (!session) redirect("/sign-in");

  const userRole = session.user.role;
  const role: "admin" | "staff" | "viewer" =
    userRole === "admin" ? "admin" : userRole === "viewer" ? "viewer" : "staff";
  const canAccessClinic =
    role === "admin" ||
    (role === "staff" && session.user.canAccessClinic === true);
  const canManageCanteen =
    role === "admin" ||
    (role === "staff" && session.user.canManageCanteen === true);
  const canIssueInvoices =
    role === "admin" ||
    (role === "staff" && session.user.canIssueInvoices === true);
  const canManageWarehouse =
    role === "admin" ||
    (role === "staff" && session.user.canManageWarehouse === true);
  const canManageCustody =
    role === "admin" ||
    (role === "staff" && session.user.canManageCustody === true);
  const canManageMeatSales =
    role === "admin" ||
    (role === "staff" && session.user.canManageMeatSales === true);
  const canManageGate =
    role === "admin" ||
    (role === "staff" && session.user.canManageGate === true);
  const canManageKitchenWithdrawals =
    role === "admin" ||
    (role === "staff" && session.user.canManageKitchenWithdrawals === true);
  const allowedScreens = session.user.allowedScreens
    ? session.user.allowedScreens.split(",").filter(Boolean)
    : [];
  const canAccessScreen = (screen: Parameters<typeof hasScreenAccess>[2]) =>
    hasScreenAccess(role, allowedScreens, screen);
  const canAccessAny = (...screens: Parameters<typeof hasScreenAccess>[2][]) =>
    screens.some(canAccessScreen);
  const canViewResidentCustodyCharges = canAccessAny(
    "custody",
    "resident-finance",
    "residents",
    "resident-reports",
    "resident-search",
    "rooms",
  );
  const needsResidents = canAccessAny(
    "overview",
    "residents",
    "resident-reports",
    "resident-search",
    "resident-stay-reports",
    "rooms",
    "tracking",
    "sales",
    "invoice-reports",
    "canteen-reports",
    "treatment",
  );
  const needsCanteen =
    canAccessAny("canteen", "canteen-reports", "tracking") ||
    (canAccessScreen("sales") &&
      (role === "admin" ||
        (role === "staff" && canIssueInvoices)));
  const [
    residents,
    staffAccessUsers,
    inventory,
    kitchenWithdrawals,
    canteen,
    sales,
    meatSales,
    custody,
    staffData,
    lookups,
    residentFinance,
    treatment,
    residentCustodyCharges,
    gate,
  ] =
    await Promise.all([
      needsResidents ? listResidentsForCurrentUser() : Promise.resolve([]),
      role === "admin" ? listStaffForAdministrator() : Promise.resolve([]),
      canAccessAny("inventory", "tracking")
        ? listInventoryForCurrentUser()
        : Promise.resolve({ categories: [], items: [], movements: [] }),
      canAccessScreen("kitchen-withdrawals")
        ? listKitchenWithdrawalsForCurrentUser()
        : Promise.resolve({ items: [], movements: [], balances: [] }),
      needsCanteen
        ? listCanteenForCurrentUser()
        : Promise.resolve({ bundle: { products: [], movements: [] }, hasAccess: false }),
      canAccessAny("sales", "invoice-reports")
        ? listCanteenSalesForAdministrator()
        : Promise.resolve(undefined),
      canAccessScreen("meat-sales")
        ? listMeatSalesForAdministrator()
        : Promise.resolve(undefined),
      canAccessAny("custody", "tracking")
        ? listCustodyDataForCurrentUser()
        : Promise.resolve(undefined),
      canAccessAny("staff", "custody", "tracking")
        ? listStaffDataForCurrentUser()
        : Promise.resolve(undefined),
      canAccessAny("lookups", "residents", "rooms", "staff", "sales")
        ? listLookupDataForCurrentUser()
        : Promise.resolve(undefined),
      canAccessScreen("resident-finance")
        ? listResidentFinanceForAdministrator()
        : Promise.resolve(undefined),
      canAccessScreen("treatment")
        ? listTreatmentForCurrentUser()
        : Promise.resolve(undefined),
      canViewResidentCustodyCharges
        ? listResidentCustodyChargesForCurrentUser()
        : Promise.resolve([]),
      canAccessScreen("gate")
        ? listGateDataForCurrentUser()
        : Promise.resolve(undefined),
    ]);
  const staffAttendance = canAccessScreen("staff-attendance")
    ? await listStaffAttendanceForCurrentUser()
    : undefined;
  const auditLogs =
    role === "admin" ? await listAuditLogsForAdministrator() : undefined;

  return (
    <CenterDashboard
      persistent
      initialResidents={residents}
      initialUsers={staffAccessUsers}
      initialInventory={inventory}
      initialKitchenWithdrawals={kitchenWithdrawals}
      currentUser={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        role,
        canEdit:
          role === "admin" ||
          (role === "staff" && session.user.canEditResidents === true),
        inventoryCategoryIds: inventory.categories.map(
          (category) => category.id,
        ),
        canteenAccess: role === "admin" || canteen.hasAccess,
        canAccessClinic,
        canManageCanteen,
        canIssueInvoices,
        canManageWarehouse,
        canManageCustody,
        canManageMeatSales,
        canManageGate,
        canManageKitchenWithdrawals,
        allowedScreens,
      }}
      initialCanteen={canteen.bundle}
      initialSales={sales}
      initialMeatSales={meatSales}
      initialCustody={custody}
      initialStaffData={staffData}
      initialStaffAttendance={staffAttendance}
      initialGateData={gate}
      initialAuditLogs={auditLogs}
      initialLookups={lookups}
      initialResidentFinance={residentFinance}
      initialTreatment={treatment}
      initialResidentCustodyCharges={residentCustodyCharges}
    />
  );
}

function DashboardLoading() {
  return (
    <main className="setup-page" dir="rtl" aria-busy="true">
      <section className="setup-card">
        <p>جارٍ تحميل التطبيق...</p>
      </section>
    </main>
  );
}
