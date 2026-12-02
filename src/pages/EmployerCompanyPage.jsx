import { useEffect, useRef, useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { FormMessage } from "../components/AuthUi";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, companyLogoUrl, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

const MAX_LOGO_SIZE = 2 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

const INDUSTRIES = [
  "Technology & Software",
  "Information Technology",
  "Finance & Banking",
  "Healthcare",
  "Education",
  "E-commerce",
  "Manufacturing",
  "Marketing & Advertising",
  "Telecommunications",
  "Hospitality & Tourism",
  "Construction",
  "Other",
];

const COMPANY_SIZES = [
  "1-10 employees",
  "11-50 employees",
  "51-200 employees",
  "201-500 employees",
  "501-1000 employees",
  "1000+ employees",
];

const EMPTY_FORM = {
  name: "",
  website: "",
  industry: "",
  location: "",
  size: "",
  foundedYear: "",
  about: "",
  description: "",
  linkedin: "",
  facebook: "",
  twitter: "",
};

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_input]:font-[Manrope,sans-serif] [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[#E2E8F0] [&_textarea]:p-3 [&_textarea]:outline-none [&_textarea]:font-[Manrope,sans-serif] [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100 [&_textarea:focus]:border-[#4F46E5] [&_textarea:focus]:ring-4 [&_textarea:focus]:ring-indigo-100";

const primaryButtonClass =
  "inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

const outlineButtonClass =
  "inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center font-semibold text-[#4F46E5] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

const dangerButtonClass =
  "inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-center font-semibold text-red-600 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-red-100 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

const cardClass =
  "dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]";

function toForm(company) {
  return {
    name: company?.name || "",
    website: company?.website || "",
    industry: company?.industry || "",
    location: company?.location || "",
    size: company?.size || "",
    foundedYear: company?.foundedYear || "",
    about: company?.about || "",
    description: company?.description || "",
    linkedin: company?.socialLinks?.linkedin || "",
    facebook: company?.socialLinks?.facebook || "",
    twitter: company?.socialLinks?.twitter || "",
  };
}

function normalizeUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function isValidHttpUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(normalizeUrl(trimmed));
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function safeExternalUrl(value) {
  return isValidHttpUrl(value) && String(value || "").trim() ? normalizeUrl(value) : "";
}

function validateForm(form) {
  const name = form.name.trim();
  if (!name) return "Company name is required.";
  if (name.length < 2) return "Company name must be at least 2 characters.";
  if (name.length > 120) return "Company name must be 120 characters or fewer.";

  if (!isValidHttpUrl(form.website)) {
    return "Please enter a valid website URL, for example https://example.com.";
  }

  const year = form.foundedYear.trim();
  if (year) {
    const currentYear = new Date().getFullYear();
    if (!/^\d{4}$/.test(year) || Number(year) < 1800 || Number(year) > currentYear) {
      return `Founded year must be a four-digit year between 1800 and ${currentYear}.`;
    }
  }

  if (form.about.trim().length > 5000) return "About company must be 5000 characters or fewer.";
  if (form.description.trim().length > 5000) {
    return "Company description must be 5000 characters or fewer.";
  }

  const socialLinks = [
    ["LinkedIn", form.linkedin],
    ["Facebook", form.facebook],
    ["Twitter/X", form.twitter],
  ];
  const invalidSocial = socialLinks.find(([, value]) => !isValidHttpUrl(value));
  if (invalidSocial) return `${invalidSocial[0]} must be a valid URL.`;

  return "";
}

function buildPayload(form) {
  return {
    name: form.name.trim(),
    website: normalizeUrl(form.website),
    industry: form.industry.trim(),
    location: form.location.trim(),
    size: form.size.trim(),
    foundedYear: form.foundedYear.trim(),
    about: form.about.trim(),
    description: form.description.trim(),
    socialLinks: {
      linkedin: normalizeUrl(form.linkedin),
      facebook: normalizeUrl(form.facebook),
      twitter: normalizeUrl(form.twitter),
    },
  };
}

function InfoItem({ label, value }) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-slate-700">
        {value || <span className="font-normal text-slate-400">Not added yet</span>}
      </p>
    </div>
  );
}

export default function EmployerCompanyPage() {
  const { user, refreshUser } = useAuth();
  const logoInputRef = useRef(null);

  const [company, setCompany] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");

  const [logoFile, setLogoFile] = useState(null);
  const [logoPreview, setLogoPreview] = useState("");
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoRemoving, setLogoRemoving] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [logoSuccess, setLogoSuccess] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    setNotFound(false);

    apiEndpoints
      .myCompany()
      .then((response) => {
        if (!active) return;
        setCompany(response.data);
        setForm(toForm(response.data));
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 404) {
          setCompany(null);
          setNotFound(true);
        } else {
          setLoadError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadNonce]);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    setFormError("");
    setFormSuccess("");
  }

  function startEditing() {
    setForm(toForm(company));
    setEditing(true);
    setCreating(false);
    setFormError("");
    setFormSuccess("");
    setLogoError("");
    setLogoSuccess("");
  }

  function startCreating() {
    setForm({ ...EMPTY_FORM, name: user?.companyName || "" });
    setCreating(true);
    setEditing(false);
    setFormError("");
    setFormSuccess("");
    setNotFound(false);
  }

  function cancelEditing() {
    setForm(toForm(company));
    setEditing(false);
    setCreating(false);
    setFormError("");
    setFormSuccess("");
    setLogoFile(null);
    setLogoPreview("");
    setLogoError("");
    setLogoSuccess("");
    if (logoInputRef.current) logoInputRef.current.value = "";
    if (!company) setNotFound(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError("");
    setFormSuccess("");

    const validationError = validateForm(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const isCreate = creating;
    setSaving(true);
    try {
      const response = isCreate
        ? await apiEndpoints.createCompany(buildPayload(form))
        : await apiEndpoints.updateMyCompany(buildPayload(form));

      setCompany(response.data);
      setForm(toForm(response.data));
      setCreating(false);
      setEditing(false);
      setFormSuccess(
        response.message ||
          (isCreate ? "Company profile created successfully." : "Company profile updated successfully.")
      );

      try {
        await refreshUser();
      } catch {
        // The profile save succeeded; a stale session copy is not fatal.
      }
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function chooseLogo(file) {
    setLogoError("");
    setLogoSuccess("");
    if (!file) return;

    const allowed =
      ALLOWED_LOGO_TYPES.includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name || "");
    if (!allowed) {
      setLogoFile(null);
      setLogoPreview("");
      setLogoError("Please choose a PNG, JPG, or WebP image.");
      if (logoInputRef.current) logoInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_LOGO_SIZE) {
      setLogoFile(null);
      setLogoPreview("");
      setLogoError("Your company logo must be 2MB or smaller.");
      if (logoInputRef.current) logoInputRef.current.value = "";
      return;
    }

    setLogoFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      setLogoPreview(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsDataURL(file);
  }

  async function handleLogoUpload() {
    if (!logoFile) {
      setLogoError("Please choose an image file first.");
      return;
    }

    setLogoUploading(true);
    setLogoError("");
    setLogoSuccess("");
    try {
      const formData = new FormData();
      formData.append("logo", logoFile);
      const response = await apiEndpoints.uploadCompanyLogo(formData);
      setCompany(response.data);
      setLogoFile(null);
      setLogoPreview("");
      if (logoInputRef.current) logoInputRef.current.value = "";
      setLogoSuccess(response.message || "Company logo uploaded successfully.");
    } catch (error) {
      setLogoError(getErrorMessage(error));
    } finally {
      setLogoUploading(false);
    }
  }

  async function handleLogoRemove() {
    if (!company?.logo) return;
    if (!window.confirm("Remove your company logo? You can upload a new one afterward.")) return;

    setLogoRemoving(true);
    setLogoError("");
    setLogoSuccess("");
    try {
      const response = await apiEndpoints.updateMyCompany({ logo: "" });
      setCompany(response.data);
      setLogoFile(null);
      setLogoPreview("");
      if (logoInputRef.current) logoInputRef.current.value = "";
      setLogoSuccess(response.message || "Company logo removed.");
    } catch (error) {
      setLogoError(getErrorMessage(error));
    } finally {
      setLogoRemoving(false);
    }
  }

  const verificationStatus =
    user?.verificationStatus || (company?.isVerified ? "verified" : "pending");
  const logoSource = logoPreview || companyLogoUrl(company?.logo);
  const websiteHref = safeExternalUrl(company?.website);
  const socialLinks = company
    ? [
        ["LinkedIn", company.socialLinks?.linkedin],
        ["Facebook", company.socialLinks?.facebook],
        ["Twitter / X", company.socialLinks?.twitter],
      ].filter(([, value]) => safeExternalUrl(value))
    : [];
  const initials =
    (company?.name || "Company")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "C";
  const showForm = creating || editing;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-company" />

        <main className="dashboard-content flex flex-col gap-6" data-api-area>
          {loading ? (
            <LoadingState label="Loading your company profile..." />
          ) : loadError ? (
            <div className={cardClass}>
              <ErrorState message={loadError} />
              <button
                className={`${outlineButtonClass} mt-4`}
                onClick={() => setReloadNonce((value) => value + 1)}
                type="button"
              >
                Try again
              </button>
            </div>
          ) : notFound && !showForm ? (
            <div className={cardClass}>
              <EmptyState message="No company profile is linked to this account yet." />
              <div className="mt-4 flex justify-center">
                <button className={primaryButtonClass} onClick={startCreating} type="button">
                  Create company profile
                </button>
              </div>
            </div>
          ) : (
            <>
              {company && !showForm && (
                <div className={cardClass}>
                  <FormMessage error={formError} success={formSuccess} />

                  <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-4">
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] text-2xl font-extrabold text-[#4F46E5]">
                        {logoSource ? (
                          <img
                            alt={`${company.name} logo`}
                            className="h-full w-full object-cover"
                            src={logoSource}
                          />
                        ) : (
                          <span>{initials}</span>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="!mb-0 break-words">{company.name}</h2>
                          <StatusBadge status={verificationStatus} />
                        </div>
                        <p className="mt-1 text-sm text-[#64748B]">
                          {[company.industry, company.location].filter(Boolean).join(" • ") ||
                            "Industry and location not added yet"}
                        </p>
                        {websiteHref ? (
                          <a
                            className="mt-2 inline-block break-all text-sm font-semibold text-[#4F46E5] no-underline hover:underline"
                            href={websiteHref}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {company.website}
                          </a>
                        ) : (
                          <p className="mt-2 text-sm text-slate-400">Website not added yet</p>
                        )}
                      </div>
                    </div>

                    <button className={outlineButtonClass} onClick={startEditing} type="button">
                      Edit Profile
                    </button>
                  </div>

                  {verificationStatus === "pending" && (
                    <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                      <strong>Verification is pending.</strong> You can update your company profile,
                      but publishing new jobs remains disabled until an admin verifies your employer
                      account.
                    </div>
                  )}
                  {verificationStatus === "rejected" && (
                    <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                      <strong>Verification was rejected.</strong> Contact HireFlow support if you
                      believe this is a mistake.
                    </div>
                  )}
                </div>
              )}

              {company && !showForm && (
                <div className={cardClass}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="!mb-0">Company Overview</h3>
                    <span className="text-xs text-slate-400">
                      Last updated {formatDate(company.updatedAt)}
                    </span>
                  </div>

                  <div className="mt-5 grid gap-5 md:grid-cols-2">
                    <div>
                      <h4 className="!mb-2">About Company</h4>
                      <p className="whitespace-pre-line text-sm leading-6 text-[#64748B]">
                        {company.about || "No about information has been added yet."}
                      </p>
                    </div>
                    <div>
                      <h4 className="!mb-2">Description</h4>
                      <p className="whitespace-pre-line text-sm leading-6 text-[#64748B]">
                        {company.description || "No company description has been added yet."}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <InfoItem label="Industry" value={company.industry} />
                    <InfoItem label="Company size" value={company.size} />
                    <InfoItem label="Founded year" value={company.foundedYear} />
                    <InfoItem label="Location" value={company.location} />
                  </div>

                  <div className="mt-6 rounded-xl border border-[#E2E8F0] p-4">
                    <h4 className="!mb-2">Contact &amp; Social</h4>
                    <p className="text-sm text-[#64748B]">
                      <strong className="text-slate-700">Account email:</strong>{" "}
                      {user?.email || "Not available"}
                      {user?.phone ? (
                        <>
                          {" "}
                          · <strong className="text-slate-700">Phone:</strong> {user.phone}
                        </>
                      ) : null}
                    </p>
                    {socialLinks.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {socialLinks.map(([label, value]) => (
                          <a
                            className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#4F46E5] no-underline transition hover:border-[#C7D2FE] hover:bg-[#EEF2FF]"
                            href={safeExternalUrl(value)}
                            key={label}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {label}
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-400">No social links added yet.</p>
                    )}
                  </div>
                </div>
              )}

              {showForm && (
                <div className={cardClass}>
                  <h2 className="!mb-5">
                    {creating ? "Create Company Profile" : "Edit Company Profile"}
                  </h2>
                  <FormMessage error={formError} success={formSuccess} />

                  <form data-api-form onSubmit={handleSubmit}>
                    {company && !creating && (
                      <div className="mb-6 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                        <h3 className="!mb-3">Company Logo</h3>
                        <FormMessage error={logoError} success={logoSuccess} />

                        <div className="flex flex-wrap items-center gap-4">
                          <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white text-2xl font-extrabold text-[#4F46E5]">
                            {logoSource ? (
                              <img
                                alt={`${company.name} logo preview`}
                                className="h-full w-full object-cover"
                                src={logoSource}
                              />
                            ) : (
                              <span>{initials}</span>
                            )}
                          </div>

                          <div className="min-w-[220px] flex-1">
                            <div className="flex flex-wrap items-center gap-3">
                              <input
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(event) => chooseLogo(event.target.files?.[0])}
                                ref={logoInputRef}
                                type="file"
                              />
                              <button
                                className={outlineButtonClass}
                                disabled={logoUploading || logoRemoving}
                                onClick={() => logoInputRef.current?.click()}
                                type="button"
                              >
                                Choose Logo
                              </button>
                              <button
                                className={primaryButtonClass}
                                disabled={logoUploading || logoRemoving || !logoFile}
                                onClick={handleLogoUpload}
                                type="button"
                              >
                                {logoUploading ? "Uploading..." : "Upload Logo"}
                              </button>
                              {company.logo && (
                                <button
                                  className={dangerButtonClass}
                                  disabled={logoUploading || logoRemoving}
                                  onClick={handleLogoRemove}
                                  type="button"
                                >
                                  {logoRemoving ? "Removing..." : "Remove Logo"}
                                </button>
                              )}
                            </div>
                            <p className="mt-2 text-xs text-[#64748B]">
                              PNG, JPG, or WebP · Max 2MB
                              {logoFile ? ` · Selected: ${logoFile.name}` : ""}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid gap-x-5 md:grid-cols-2">
                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-name">Company Name *</label>
                        <input
                          id="company-name"
                          maxLength={120}
                          name="name"
                          onChange={update}
                          placeholder="Company name"
                          required
                          type="text"
                          value={form.name}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-website">Website</label>
                        <input
                          id="company-website"
                          name="website"
                          onChange={update}
                          placeholder="https://example.com"
                          type="text"
                          value={form.website}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-industry">Industry</label>
                        <input
                          id="company-industry"
                          list="company-industry-options"
                          maxLength={120}
                          name="industry"
                          onChange={update}
                          placeholder="Technology & Software"
                          type="text"
                          value={form.industry}
                        />
                        <datalist id="company-industry-options">
                          {INDUSTRIES.map((industry) => (
                            <option key={industry} value={industry} />
                          ))}
                        </datalist>
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-size">Company Size</label>
                        <input
                          id="company-size"
                          list="company-size-options"
                          maxLength={50}
                          name="size"
                          onChange={update}
                          placeholder="51-200 employees"
                          type="text"
                          value={form.size}
                        />
                        <datalist id="company-size-options">
                          {COMPANY_SIZES.map((size) => (
                            <option key={size} value={size} />
                          ))}
                        </datalist>
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-location">Location</label>
                        <input
                          id="company-location"
                          maxLength={160}
                          name="location"
                          onChange={update}
                          placeholder="Dhaka, Bangladesh"
                          type="text"
                          value={form.location}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-founded-year">Founded Year</label>
                        <input
                          id="company-founded-year"
                          inputMode="numeric"
                          maxLength={4}
                          name="foundedYear"
                          onChange={update}
                          placeholder="2015"
                          type="text"
                          value={form.foundedYear}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-linkedin">LinkedIn</label>
                        <input
                          id="company-linkedin"
                          name="linkedin"
                          onChange={update}
                          placeholder="https://linkedin.com/company/example"
                          type="text"
                          value={form.linkedin}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-facebook">Facebook</label>
                        <input
                          id="company-facebook"
                          name="facebook"
                          onChange={update}
                          placeholder="https://facebook.com/example"
                          type="text"
                          value={form.facebook}
                        />
                      </div>

                      <div className={`form-group mb-5 ${fieldClass}`}>
                        <label htmlFor="company-twitter">Twitter / X</label>
                        <input
                          id="company-twitter"
                          name="twitter"
                          onChange={update}
                          placeholder="https://x.com/example"
                          type="text"
                          value={form.twitter}
                        />
                      </div>
                    </div>

                    <div className={`form-group mb-5 ${fieldClass}`}>
                      <label htmlFor="company-about">About Company</label>
                      <textarea
                        id="company-about"
                        maxLength={5000}
                        name="about"
                        onChange={update}
                        placeholder="Tell candidates what your company does and what makes it a great place to work."
                        rows={4}
                        value={form.about}
                      />
                    </div>

                    <div className={`form-group mb-5 ${fieldClass}`}>
                      <label htmlFor="company-description">Company Description</label>
                      <textarea
                        id="company-description"
                        maxLength={5000}
                        name="description"
                        onChange={update}
                        placeholder="Add a longer description of your company, culture, or mission."
                        rows={5}
                        value={form.description}
                      />
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button className={primaryButtonClass} disabled={saving} type="submit">
                        {saving
                          ? "Saving..."
                          : creating
                            ? "Create Profile"
                            : "Save Changes"}
                      </button>
                      <button
                        className="inline-flex cursor-pointer items-center justify-center rounded-xl px-5 py-3 font-semibold text-slate-600 transition hover:bg-slate-100"
                        disabled={saving || logoUploading || logoRemoving}
                        onClick={cancelEditing}
                        type="button"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
