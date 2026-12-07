"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Plus, Search, X, Mail, GraduationCap } from "lucide-react";
import { LinkedinIcon } from "@/components/BrandIcons";
import PortalShell from "@/components/portal/PortalShell";
import { useAuth } from "@/context/AuthContext";
import { members, getInitials, type Member } from "@/data/members";
import { hasPermission } from "@/lib/access";
import { listMemberContacts, type MemberContact } from "@/lib/directory";
import { listApprovedProfiles, type ApprovedProfile } from "@/lib/profile";

export default function DirectoryPage() {
  return (
    <PortalShell>
      <Directory />
    </PortalShell>
  );
}

function Directory() {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [year, setYear] = useState<string>("all");
  const [selected, setSelected] = useState<Member | null>(null);
  const [localMembers, setLocalMembers] = useState<Member[]>(members);
  const [showAdd, setShowAdd] = useState(false);
  const canAddMembers = hasPermission(user?.role ?? "active", "edit:member");

  // Contact info (email/LinkedIn) is private and lives in Supabase, keyed by
  // slug - fetched with the signed-in member's session, never in the bundle.
  const [contacts, setContacts] = useState<Record<string, MemberContact>>({});
  // Approved self-edit overrides (major/company/LinkedIn/contact email/photo),
  // keyed by login email AND by the approved contact email, so a card still
  // finds its profile when member_contacts.email isn't the member's login.
  const [profiles, setProfiles] = useState<Record<string, ApprovedProfile>>({});
  useEffect(() => {
    let active = true;
    Promise.all([listMemberContacts(), listApprovedProfiles()])
      .then(([contactList, profileList]) => {
        if (!active) return;
        setContacts(Object.fromEntries(contactList.map((c) => [c.slug, c])));
        // Login-email keys are written last so they win any collision.
        setProfiles(
          Object.fromEntries([
            ...profileList
              .filter((p) => p.contactEmail)
              .map((p) => [p.contactEmail!.toLowerCase(), p] as const),
            ...profileList.map((p) => [p.email.toLowerCase(), p] as const),
          ])
        );
      })
      .catch(() => {
        /* leave empty; the UI falls back to static data + "not on file" */
      });
    return () => {
      active = false;
    };
  }, []);

  // Open a member's card when the ⌘K command palette picks a person. Two paths,
  // because App Router fires no navigation for a same-page hash change:
  //  - same page: the palette dispatches an "akpsi:open-member" CustomEvent.
  //  - cross page: it stashes the slug in sessionStorage; we read it on mount
  //    (deferred a frame so we never setState synchronously in the effect body).
  useEffect(() => {
    function openSlug(slug: string) {
      const match = localMembers.find((m) => m.slug === slug);
      if (match) setSelected(match);
    }
    function onOpenMember(e: Event) {
      const slug = (e as CustomEvent<string>).detail;
      if (slug) openSlug(slug);
    }
    window.addEventListener("akpsi:open-member", onOpenMember as EventListener);
    const raf = requestAnimationFrame(() => {
      let pending: string | null = null;
      try {
        pending = window.sessionStorage.getItem("akpsi.openMember");
      } catch {
        /* storage may be unavailable */
      }
      if (pending) {
        try {
          window.sessionStorage.removeItem("akpsi.openMember");
        } catch {
          /* ignore */
        }
        openSlug(pending);
      }
    });
    return () => {
      window.removeEventListener("akpsi:open-member", onOpenMember as EventListener);
      cancelAnimationFrame(raf);
    };
  }, [localMembers]);

  // Layer an approved self-edit onto a member's static card (matched by the
  // slug<->email link in member_contacts).
  function overridesFor(m: Member) {
    const contact = contacts[m.slug];
    const prof = contact ? profiles[contact.email.toLowerCase()] : undefined;
    return {
      email: prof?.contactEmail ?? contact?.email ?? null,
      photo: prof?.photoUrl ?? m.photo,
      major: prof?.major ?? m.major,
      company: prof?.company ?? m.industry,
      linkedin: prof?.linkedin ?? contact?.linkedin ?? m.linkedin,
    };
  }

  const years = useMemo(
    () => ["all", ...Array.from(new Set(localMembers.map((m) => m.classYear))).sort()],
    [localMembers]
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return localMembers.filter((m) => {
      const matchesYear = year === "all" || m.classYear === year;
      const matchesQuery =
        !q ||
        [m.name, m.major, m.minor, m.position, m.industry]
          .filter(Boolean)
          .some((f) => f!.toLowerCase().includes(q));
      return matchesYear && matchesQuery;
    });
  }, [localMembers, query, year]);

  function addMember(member: Member) {
    setLocalMembers((current) => [member, ...current]);
    setShowAdd(false);
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Member Directory</h1>
          <p className="mt-1 text-sm text-muted">
            {results.length} of {localMembers.length} members
          </p>
        </div>
        {canAddMembers && (
          <button
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 rounded-full bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy/90"
          >
            <Plus size={15} /> Add member
          </button>
        )}
      </div>

      {showAdd && (
        <AddMemberForm onClose={() => setShowAdd(false)} onCreate={addMember} />
      )}

      {/* Controls */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, major, industry…"
            className="w-full rounded-lg border border-line bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue focus:ring-1 focus:ring-blue"
          />
        </div>
        <select
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-blue"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y === "all" ? "All class years" : `Class of ${y}`}
            </option>
          ))}
        </select>
      </div>

      {/* Grid: current brothers (incl. abroad), then inactives in their own section */}
      {(() => {
        const current = results.filter((m) => m.status !== "inactive");
        const inactives = results.filter((m) => m.status === "inactive");
        const renderCard = (m: Member) => {
          const o = overridesFor(m);
          const inactive = m.status === "inactive";
          return (
            <div
              key={m.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelected(m)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelected(m);
                }
              }}
              className={`flex cursor-pointer items-center gap-4 rounded-xl border border-line p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
                inactive ? "bg-slate-50 opacity-75 hover:opacity-100" : "bg-white"
              }`}
            >
              <LinkedInPhoto href={o.linkedin} name={m.name}>
              {o.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={o.photo}
                  alt={m.name}
                  loading="lazy"
                  style={{
                    objectPosition: m.photoPosition ?? undefined,
                    transform: m.photoScale ? `scale(${m.photoScale})` : undefined,
                  }}
                  className={`h-14 w-14 shrink-0 rounded-full object-cover ${inactive ? "grayscale" : ""}`}
                />
              ) : (
                <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-scarlet text-sm font-bold text-white">
                  {getInitials(m.name)}
                </div>
              )}
              </LinkedInPhoto>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="truncate font-semibold text-ink">{m.name}</h3>
                  {m.status === "abroad" && (
                    <span
                      className="shrink-0 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700"
                    >
                      Abroad
                    </span>
                  )}
                </div>
                <p className={`truncate text-xs ${inactive ? "text-muted" : "text-blue"}`}>
                  {positionLabel(m)}
                </p>
                <p className="truncate text-xs text-muted">
                  {o.major ?? m.cohort ?? "Brother"} · &rsquo;{m.classYear.slice(2)}
                </p>
              </div>
            </div>
          );
        };
        return (
          <>
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {current.map(renderCard)}
              {results.length === 0 && (
                <p className="col-span-full py-12 text-center text-sm text-muted">
                  No members match your search.
                </p>
              )}
            </div>
            {inactives.length > 0 && (
              <section className="mt-12">
                <div className="mb-4 flex items-center gap-3">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                    Inactive Brothers
                  </h2>
                  <span className="h-px flex-1 bg-line" />
                  <span className="text-xs text-muted">{inactives.length}</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {inactives.map(renderCard)}
                </div>
              </section>
            )}
          </>
        );
      })()}

      {/* Profile modal */}
      <AnimatePresence>
        {selected && (() => {
          const so = overridesFor(selected);
          return (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelected(null)}
              className="fixed inset-0 z-50 grid place-items-center bg-navy/40 p-4 backdrop-blur-sm"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
              >
                <div className="flex justify-end">
                  <button
                    onClick={() => setSelected(null)}
                    className="rounded-lg p-1 text-muted hover:bg-slate-100"
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="-mt-4 flex flex-col items-center text-center">
                  <LinkedInPhoto href={so.linkedin} name={selected.name}>
                  {so.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={so.photo}
                      alt={selected.name}
                      style={{
                        objectPosition: selected.photoPosition ?? undefined,
                        transform: selected.photoScale
                          ? `scale(${selected.photoScale})`
                          : undefined,
                      }}
                      className="h-20 w-20 rounded-full object-cover ring-2 ring-navy ring-offset-2"
                    />
                  ) : (
                    <div className="grid h-20 w-20 place-items-center rounded-full bg-scarlet text-xl font-bold text-white ring-2 ring-navy ring-offset-2">
                      {getInitials(selected.name)}
                    </div>
                  )}
                  </LinkedInPhoto>
                  <h2 className="mt-4 text-lg font-bold text-ink">
                    {selected.name}
                  </h2>
                  <p className="text-sm font-medium text-blue">
                    {positionLabel(selected)}
                  </p>

                  <div className="mt-4 w-full space-y-2 rounded-xl bg-slate-50 p-4 text-left text-sm">
                    <div className="flex items-center gap-2 text-ink">
                      <GraduationCap size={15} className="text-muted" />
                      {so.major ?? selected.cohort ?? "Chapter Member"}
                    </div>
                    {selected.minor && (
                      <p className="pl-6 text-xs text-muted">
                        Minor · {selected.minor}
                      </p>
                    )}
                    <p className="pl-6 text-xs text-muted">
                      Class of {selected.classYear}
                      {so.company ? ` · ${so.company}` : ""}
                    </p>
                  </div>

                  {(() => {
                    const linkedinHref = so.linkedin ?? null;
                    const email = so.email ?? null;
                    return (
                      <>
                        {email && (
                          <p className="mt-3 w-full break-all text-center text-xs text-muted">
                            {email}
                          </p>
                        )}
                        <div className="mt-4 flex w-full gap-2">
                          {linkedinHref ? (
                            <a
                              href={linkedinHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#141d34]"
                            >
                              <LinkedinIcon size={15} /> LinkedIn
                            </a>
                          ) : (
                            <span
                              className="flex flex-1 cursor-not-allowed items-center justify-center gap-2 rounded-full bg-slate-100 px-4 py-2.5 text-sm font-semibold text-muted"
                              title="Not on file"
                            >
                              <LinkedinIcon size={15} /> LinkedIn
                            </span>
                          )}
                          {email ? (
                            <a
                              href={`mailto:${email}`}
                              className="flex flex-1 items-center justify-center gap-2 rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-navy hover:border-navy"
                            >
                              <Mail size={15} /> Email
                            </a>
                          ) : (
                            <span
                              className="flex flex-1 cursor-not-allowed items-center justify-center gap-2 rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-muted"
                              title="Not on file"
                            >
                              <Mail size={15} /> Email
                            </span>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </div>
              </motion.div>
            </motion.div>
          </>
          );
        })()}
      </AnimatePresence>
    </div>
  );
}

function AddMemberForm({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (member: Member) => void;
}) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    position: "Active Member",
    major: "",
    minor: "",
    classYear: "2028",
    group: "actives" as Member["group"],
    industry: "",
    linkedin: "",
  });

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.major.trim()) return;
    const slug = form.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    onCreate({
      id: `local-${Date.now()}`,
      slug,
      name: form.name.trim(),
      position: form.position.trim() || "Active Member",
      major: form.major.trim(),
      minor: form.minor.trim() || undefined,
      group: form.group,
      classYear: form.classYear,
      industry: form.industry.trim() || undefined,
      linkedin: form.linkedin.trim() || "#",
    });
  }

  return (
    <form
      onSubmit={submit}
      className="mt-6 rounded-2xl border border-gold/30 bg-white p-5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-ink">Add member</h2>
          <p className="text-xs text-muted">
            Mock create flow - ready for POST /api/members and invite emails.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
          aria-label="Close add member form"
        >
          <X size={17} />
        </button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Full name" value={form.name} onChange={(e) => update("name", e.target.value)} />
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Rutgers email" value={form.email} onChange={(e) => update("email", e.target.value)} />
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Position" value={form.position} onChange={(e) => update("position", e.target.value)} />
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Major" value={form.major} onChange={(e) => update("major", e.target.value)} />
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Minor" value={form.minor} onChange={(e) => update("minor", e.target.value)} />
        <select className="rounded-lg border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-blue" value={form.classYear} onChange={(e) => update("classYear", e.target.value)}>
          {["2026", "2027", "2028", "2029", "2030"].map((year) => (
            <option key={year} value={year}>Class of {year}</option>
          ))}
        </select>
        <select className="rounded-lg border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-blue" value={form.group} onChange={(e) => update("group", e.target.value as Member["group"])}>
          <option value="board">Board</option>
          <option value="directors">Director</option>
          <option value="actives">Active</option>
        </select>
        <input className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-blue" placeholder="Industry / track" value={form.industry} onChange={(e) => update("industry", e.target.value)} />
      </div>
      <button className="mt-4 rounded-full bg-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-navy/90">
        Add to directory
      </button>
    </form>
  );
}

/**
 * Wraps a directory headshot so clicking it opens the member's LinkedIn in a
 * new tab. Without a LinkedIn on file it renders the photo as-is, so the click
 * falls through to the card (which opens the profile).
 */
function LinkedInPhoto({
  href,
  name,
  children,
}: {
  href: string | null | undefined;
  name: string;
  children: React.ReactNode;
}) {
  const url = href && href !== "#" ? href : null;
  if (!url) return <>{children}</>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      aria-label={`${name} on LinkedIn`}
      title={`${name} on LinkedIn`}
      className="group/photo relative block shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
    >
      {children}
      <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-[#0A66C2] text-white ring-2 ring-white transition-transform group-hover/photo:scale-110">
        <LinkedinIcon size={10} />
      </span>
    </a>
  );
}

/** Inactive brothers read as "Inactive Brother" instead of "Active Brother". */
function positionLabel(m: Member): string {
  if (m.status === "inactive" && /^active (brother|member)$/i.test(m.position)) {
    return "Inactive Brother";
  }
  return m.position;
}
