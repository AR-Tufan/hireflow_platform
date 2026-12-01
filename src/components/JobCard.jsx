import { Link } from "react-router-dom";
import { companyNameOf, formatSalary } from "../lib/format";

const outlineButton =
  "btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center text-sm font-semibold text-[#4F46E5] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md";

export default function JobCard({ job, footerLabel = "View Details" }) {
  const skills = Array.isArray(job.skills) ? job.skills.slice(0, 2) : [];
  const company = companyNameOf(job);

  return (
    <article className="job-card rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.06)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(15,23,42,0.12)]" data-api-area>
      <div className="job-card-header mb-[15px] flex gap-[15px]">
        <div className="company-logo flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-[#F8FAFC] text-xl font-bold text-[#4F46E5]">
          {company.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0">
          <h3 className="job-title mb-[5px] truncate text-lg text-[#0F172A]">{job.title}</h3>
          <p className="company-name truncate text-sm text-[#64748B]">{company}</p>
        </div>
      </div>

      <div className="job-details mb-5 flex flex-wrap gap-[10px]">
        {job.location && (
          <span className="job-tag rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs">{job.location}</span>
        )}
        {job.jobType && (
          <span className="job-tag rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs">{job.jobType}</span>
        )}
        {skills.map((skill) => (
          <span className="job-tag rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs" key={skill}>
            {skill}
          </span>
        ))}
      </div>

      <div className="job-card-footer flex items-center justify-between border-t border-[#E2E8F0] pt-[15px]">
        <span className="salary font-semibold text-[#10B981]">{formatSalary(job)}</span>
        <Link className={outlineButton} to={`/job-details?id=${job._id}`}>
          {footerLabel}
        </Link>
      </div>
    </article>
  );
}
