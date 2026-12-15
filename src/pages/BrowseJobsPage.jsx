import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Footer from "../components/Footer";
import JobCard from "../components/JobCard";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";

const selectClass =
  "w-full rounded border border-[#E2E8F0] p-[10px] text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100";

export default function BrowseJobsPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const category = params.get("category") || "";
  const location = params.get("location") || "";
  const jobType = params.get("jobType") || "";
  const [draft, setDraft] = useState({ q, category, location, jobType });

  useEffect(() => {
    setDraft({ q, category, location, jobType });
  }, [q, category, location, jobType]);

  const queryString = useMemo(() => {
    const next = new URLSearchParams({ limit: "50" });
    if (q) next.set("q", q);
    if (category) next.set("category", category);
    if (location) next.set("location", location);
    if (jobType) next.set("jobType", jobType);
    return `?${next.toString()}`;
  }, [q, category, location, jobType]);

  const jobsState = useApiData(() => apiEndpoints.jobs(queryString), [queryString]);
  const metaState = useApiData(() => apiEndpoints.meta(), []);

  const jobs = jobsState.data?.data || [];
  const categories = metaState.data?.data?.categories || [];
  const locations = metaState.data?.data?.locations || [];
  const jobTypes = metaState.data?.data?.jobTypes || [];

  function pushFilters(nextDraft) {
    const next = new URLSearchParams();
    if (nextDraft.q.trim()) next.set("q", nextDraft.q.trim());
    if (nextDraft.category) next.set("category", nextDraft.category);
    if (nextDraft.location) next.set("location", nextDraft.location);
    if (nextDraft.jobType) next.set("jobType", nextDraft.jobType);
    setParams(next);
  }

  function applyFilters(event) {
    event.preventDefault();
    pushFilters(draft);
  }

  function onSelectChange(key, value) {
    const nextDraft = { ...draft, [key]: value };
    setDraft(nextDraft);
    // Apply immediately for dropdowns so filtering feels responsive.
    pushFilters(nextDraft);
  }

  function clearFilters() {
    const empty = { q: "", category: "", location: "", jobType: "" };
    setDraft(empty);
    setParams(new URLSearchParams());
  }

  const hasFilters = Boolean(q || category || location || jobType);

  return (
    <>
      <div className="container mx-auto max-w-[1280px] px-5">
        <div className="browse-layout mt-[30px] grid grid-cols-1 gap-[30px] lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="filter-box h-fit rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm [&_h3]:mb-5 [&_h3]:border-b [&_h3]:border-[#E2E8F0] [&_h3]:pb-[10px] [&_h3]:text-lg">
            <div className="mb-5 flex items-center justify-between border-b border-[#E2E8F0] pb-[10px]">
              <h3 className="!mb-0 !border-0 !pb-0">Filter Jobs</h3>
              {hasFilters && (
                <button className="text-xs font-semibold text-[#4F46E5] hover:underline" onClick={clearFilters} type="button">
                  Clear
                </button>
              )}
            </div>
            <form onSubmit={applyFilters}>
              <div className="mb-5 [&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium">
                <label htmlFor="job-search">Keyword</label>
                <input
                  className={selectClass}
                  id="job-search"
                  onChange={(event) => setDraft({ ...draft, q: event.target.value })}
                  placeholder="Title, skill, or company"
                  type="text"
                  value={draft.q}
                />
              </div>
              <div className="mb-5 [&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium">
                <label htmlFor="job-category">Category</label>
                <select
                  className={selectClass}
                  id="job-category"
                  onChange={(event) => onSelectChange("category", event.target.value)}
                  value={draft.category}
                >
                  <option value="">All Categories</option>
                  {categories.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </div>
              <div className="mb-5 [&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium">
                <label htmlFor="job-type">Job Type</label>
                <select
                  className={selectClass}
                  id="job-type"
                  onChange={(event) => onSelectChange("jobType", event.target.value)}
                  value={draft.jobType}
                >
                  <option value="">Any Type</option>
                  {jobTypes.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </div>
              <div className="mb-5 [&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium">
                <label htmlFor="job-location">Location</label>
                <select
                  className={selectClass}
                  id="job-location"
                  onChange={(event) => onSelectChange("location", event.target.value)}
                  value={draft.location}
                >
                  <option value="">Any Location</option>
                  {locations.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </div>
              <button
                className="btn btn-primary btn-block inline-flex w-full cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center text-base font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md"
                type="submit"
              >
                Apply Filters
              </button>
            </form>
          </aside>

          <main>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold text-[#0F172A]">Browse Jobs</h2>
              {!jobsState.loading && (
                <span className="text-sm text-slate-500">{jobs.length} job{jobs.length === 1 ? "" : "s"} found</span>
              )}
            </div>

            {jobsState.loading && <LoadingState label="Loading jobs..." />}
            {!jobsState.loading && jobsState.error && <ErrorState message={jobsState.error} />}
            {!jobsState.loading && !jobsState.error && jobs.length === 0 && (
              <EmptyState message="No jobs match your filters. Try changing your search." />
            )}
            {!jobsState.loading && !jobsState.error && jobs.length > 0 && (
              <div className="flex flex-col gap-4">
                {jobs.map((job) => (
                  <JobCard job={job} key={job._id} />
                ))}
              </div>
            )}
          </main>
        </div>
      </div>

      <Footer variant="compact" />
    </>
  );
}
