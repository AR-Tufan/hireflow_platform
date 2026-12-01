import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Footer from "../components/Footer";
import JobCard from "../components/JobCard";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";

const categories = [
  ["IT", "IT & Software", "indigo"],
  ["EN", "Engineering", "emerald"],
  ["MK", "Marketing", "amber"],
  ["FI", "Finance", "violet"],
];

const toneBackground = {
  indigo: "bg-indigo-50 text-indigo-600",
  emerald: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  violet: "bg-violet-50 text-violet-600",
};

export default function HomePage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const jobsState = useApiData(() => apiEndpoints.jobs("?limit=3"), []);
  const jobs = jobsState.data?.data || [];

  function handleSearch(event) {
    event.preventDefault();
    navigate(`/browse-jobs?q=${encodeURIComponent(search.trim())}`);
  }

  return (
    <>
      <section className="relative isolate overflow-hidden bg-gradient-to-br from-slate-950 via-[#172554] to-[#312E81] text-white">
        <div aria-hidden="true" className="pointer-events-none absolute -right-32 -top-40 h-[28rem] w-[28rem] rounded-full bg-indigo-400/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 left-1/4 h-96 w-96 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="mx-auto grid max-w-[1280px] items-center gap-14 px-5 py-20 sm:py-24 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
          <div className="relative z-10">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-4 py-2 text-xs font-semibold tracking-wide text-indigo-100 shadow-lg shadow-slate-950/10 backdrop-blur">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.8)]" />
              A smarter way to build your career
            </div>
            <h1 className="max-w-3xl text-5xl font-extrabold leading-[1.05] tracking-[-0.04em] sm:text-6xl lg:text-7xl">
              Find work that
              <span className="mt-2 block bg-gradient-to-r from-indigo-200 via-white to-emerald-200 bg-clip-text text-transparent">
                moves you forward.
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-slate-300 sm:text-lg">
              Discover meaningful opportunities, meet ambitious teams, and take your next career step with confidence.
            </p>
            <form
              className="search-box mt-9 flex max-w-[700px] rounded-2xl border border-white/60 bg-white p-2 shadow-2xl shadow-slate-950/25 [&_input]:min-w-0 [&_input]:flex-1 [&_input]:rounded-xl [&_input]:border-0 [&_input]:bg-transparent [&_input]:px-4 [&_input]:py-3.5 [&_input]:text-base [&_input]:text-slate-900 [&_input]:outline-none [&_input]:placeholder:text-slate-400 [&_button]:rounded-xl [&_button]:px-6 [&_button]:py-3.5 [&_button]:text-sm [&_button]:font-bold"
              data-api-form
              onSubmit={handleSearch}
            >
              <input
                aria-label="Search jobs"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Job title, skill, or company"
                type="text"
                value={search}
              />
              <button className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md" type="submit">
                Search jobs
              </button>
            </form>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-400">
              <span className="inline-flex items-center gap-2"><span className="text-emerald-300">✓</span> Curated roles</span>
              <span className="inline-flex items-center gap-2"><span className="text-emerald-300">✓</span> Trusted employers</span>
              <span className="inline-flex items-center gap-2"><span className="text-emerald-300">✓</span> Better matches</span>
            </div>
          </div>

          <div className="relative mx-auto hidden w-full max-w-[460px] lg:block">
            <div aria-hidden="true" className="absolute -inset-5 rotate-3 rounded-[2rem] bg-gradient-to-br from-indigo-400/30 to-emerald-300/10 blur-xl" />
            <div className="relative rounded-[2rem] border border-white/15 bg-white/[0.08] p-5 shadow-2xl shadow-black/20 backdrop-blur-xl">
              <div className="flex items-center justify-between px-2 pb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-200">Your next move</p>
                  <p className="mt-1 text-lg font-bold text-white">A career, in motion</p>
                </div>
                <span className="rounded-full bg-emerald-400/15 px-3 py-1.5 text-xs font-bold text-emerald-200">Live opportunities</span>
              </div>
              <div className="rounded-2xl bg-white p-5 text-slate-900 shadow-xl">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-lg font-extrabold text-indigo-600">N</span>
                    <div>
                      <p className="font-bold">Senior Product Designer</p>
                      <p className="mt-1 text-sm text-slate-500">Northstar Labs · Dhaka / Remote</p>
                    </div>
                  </div>
                  <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">New</span>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">Product design</span>
                  <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">Full time</span>
                  <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">New</span>
                </div>
                <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
                  <div className="flex -space-x-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-indigo-100 text-[10px] font-bold text-indigo-700">A</span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-emerald-100 text-[10px] font-bold text-emerald-700">S</span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-amber-100 text-[10px] font-bold text-amber-700">M</span>
                  </div>
                  <p className="text-xs font-medium text-slate-500">A great fit for your next chapter</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/10 bg-white/[0.08] p-4">
                  <p className="text-2xl font-extrabold text-white">1.2k+</p>
                  <p className="mt-1 text-xs font-medium text-slate-300">Open opportunities</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.08] p-4">
                  <p className="text-2xl font-extrabold text-white">92%</p>
                  <p className="mt-1 text-xs font-medium text-slate-300">Candidate satisfaction</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-16 sm:py-20">
        <div className="mb-9 text-center">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#4F46E5]">Find your fit</p>
          <h2 className="mt-3 text-3xl font-extrabold text-[#0F172A] sm:text-4xl">Explore by category</h2>
        </div>
        <div className="category-grid grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
          {categories.map(([short, label, tone]) => (
            <Link
              className="category-card block cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-6 text-center no-underline shadow-[0_10px_30px_rgba(15,23,42,0.04)] transition duration-300 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-[0_18px_40px_rgba(79,70,229,0.10)]"
              key={label}
              to={`/browse-jobs?category=${encodeURIComponent(label)}`}
            >
              <div className={`mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl text-xs font-extrabold ${toneBackground[tone]}`}>
                {short}
              </div>
              <h4>{label}</h4>
              <span className="mt-1 inline-block text-sm text-slate-500">Browse jobs</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="container mx-auto max-w-[1280px] px-5">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="section-title text-center text-3xl font-extrabold text-[#0F172A]">Featured Jobs</h2>
          <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/browse-jobs">View all jobs →</Link>
        </div>

        {jobsState.loading && <LoadingState label="Loading jobs..." />}
        {!jobsState.loading && jobsState.error && <ErrorState message={jobsState.error} />}
        {!jobsState.loading && !jobsState.error && jobs.length === 0 && (
          <EmptyState message="No jobs published yet. Check back soon." />
        )}
        {!jobsState.loading && !jobsState.error && jobs.length > 0 && (
          <div className="job-grid mb-[50px] grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
            {jobs.map((job) => (
              <JobCard footerLabel="Apply Now" job={job} key={job._id} />
            ))}
          </div>
        )}
      </section>

      <Footer variant="full" />
    </>
  );
}
