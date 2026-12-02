import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Navbar from "../components/Navbar";
import PageInteractions from "../components/PageInteractions";
import { useAuth } from "../context/AuthContext";
import { pageMetadata } from "../route/pageMetadata";

export default function SiteLayout() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const metadata = pageMetadata[pathname];
  const showPendingEmployerBanner =
    user?.role === "employer" && user?.verificationStatus === "pending";

  useEffect(() => {
    document.title = metadata?.title || "404 Not Found - HireFlow";
  }, [metadata]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans leading-6 text-[#0F172A]">
      {metadata?.hasHeader && <Navbar />}
      {showPendingEmployerBanner && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
          <div className="container mx-auto max-w-[1280px]">
            <strong>Your employer account is pending verification.</strong> You can still
            access your dashboard, review applicants, view CVs, and shortlist or reject
            candidates for your own jobs. Publishing new jobs is disabled until your account
            is verified.
          </div>
        </div>
      )}
      <PageInteractions />
      <Outlet />
    </div>
  );
}
