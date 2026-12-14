"use client";

import { AdminDataNotice } from "@/components/admin/AdminDataNotice";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { EmptyState, PageHeading, TableFrame, Td, Th } from "@/components/ui";
import { ButtonLinkClass } from "@/components/Form";
import { ActiveBadge, FilterBar, FilterSelect, Pager, ResultCount, SearchField, StatusToggle, usePaged } from "@/components/admin/ui";
import { useAdminData } from "@/lib/admin/useAdminData";
import { institutionStore } from "@/lib/admin/institutions";
import { matchesSearch } from "@/lib/admin/filters";
import { allAccreditations } from "@/lib/institution/accreditations";
import { formatCurrency } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";

export function InstitutionList() {
  const tr = useT();
  const data = useAdminData();
  const [search, setSearch] = useState("");
  const [typeId, setTypeId] = useState("");
  const [bodyId, setBodyId] = useState("");
  const [regionId, setRegionId] = useState("");
  const [status, setStatus] = useState("");

  const filtered = useMemo(
    () =>
      [...data.institutions]
        .sort((a, b) => a.name.localeCompare(b.name))
        .filter(
          (i) =>
            (!typeId || i.typeId === typeId) &&
            (!bodyId || allAccreditations(i).some((a) => a.bodyId === bodyId)) &&
            (!regionId || i.regionId === regionId) &&
            (!status || i.status === status) &&
            matchesSearch(search, [i.name, ...allAccreditations(i).map((a) => a.code), i.contactName, i.email, i.phone, data.label(i.townId), data.label(i.quarterId)])
        ),
    [data, search, typeId, bodyId, regionId, status]
  );
  const { slice, ...pager } = usePaged(filtered, 15);
  const appCount = (id: string) => data.applications.filter((a) => a.institutionId === id).length;

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const storeError = institutionStore.useError(); // shown by AdminDataNotice

  async function remove(id: string, name: string) {
    setConfirmDelete(null);
    setNotice("");
    const done = await institutionStore.remove(id);
    if (done !== false) setNotice(tr("{name} deleted.", { name }));
  }

  function setActive(id: string, active: boolean) {
    institutionStore.update(id, { status: active ? "ACTIVE" : "INACTIVE", updatedAt: new Date().toISOString() });
  }

  return (
    <>
      <AdminDataNotice />
      {notice && !storeError && <p role="status" className="mb-4 text-sm text-[var(--color-ink-soft)]">{notice}</p>}
      <PageHeading
        title={tr("Institutions")}
        description={tr("Every institution on the platform, with its accreditation, location and contact.")}
        actions={
          <Link href="/admin/institutions/add" className={ButtonLinkClass("primary")}>
            <Plus className="h-4 w-4" strokeWidth={2} />
            {tr("Add institution")}
          </Link>
        }
      />

      <FilterBar
        active={!!(search || typeId || bodyId || regionId || status)}
        onClear={() => {
          setSearch("");
          setTypeId("");
          setBodyId("");
          setRegionId("");
          setStatus("");
        }}
      >
        <SearchField value={search} onChange={setSearch} placeholder={tr("Name, accreditation code, contact, town")} />
        <FilterSelect label={tr("Institution type")} value={typeId} onChange={setTypeId} options={data.options("institution-types")} />
        <FilterSelect label={tr("Accredited by")} value={bodyId} onChange={setBodyId} options={data.options("accreditation-bodies")} />
        <FilterSelect label={tr("Region")} value={regionId} onChange={setRegionId} options={data.options("regions")} />
        <FilterSelect
          label={tr("Status")}
          value={status}
          onChange={setStatus}
          options={[
            { value: "ACTIVE", label: tr("Active") },
            { value: "INACTIVE", label: tr("Inactive") },
          ]}
        />
      </FilterBar>

      <ResultCount shown={filtered.length} total={data.institutions.length} noun={tr("institutions")} />

      {filtered.length === 0 ? (
        <EmptyState
          message={tr("No institutions match these filters. Clear a filter or add the institution.")}
          action={
            <Link href="/admin/institutions/add" className={ButtonLinkClass("secondary")}>
              {tr("Add institution")}
            </Link>
          }
        />
      ) : (
        <>
          <TableFrame>
            <thead>
              <tr>
                <Th>{tr("Institution")}</Th>
                <Th>{tr("Accreditation")}</Th>
                <Th>{tr("Location")}</Th>
                <Th>{tr("Contact")}</Th>
                <Th className="text-right">{tr("Web fee")}</Th>
                <Th className="text-right">{tr("Applications")}</Th>
                <Th>{tr("Status")}</Th>
                <Th>
                  <span className="sr-only">{tr("Actions")}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {slice.map((i) => (
                <tr key={i.id} className="align-top">
                  <Td>
                    <Link href={`/admin/institutions/${i.id}`} className="font-medium text-[var(--color-ink)] hover:underline">
                      {tr(i.name)}
                    </Link>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{data.label(i.typeId)}</p>
                  </Td>
                  <Td>
                    <p className="text-[var(--color-ink)]">{data.paramById.get(i.accreditationBodyId)?.code ?? "—"}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{i.accreditationCode}</p>
                    {i.additionalAccreditations.length > 0 && <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{tr("+{count} more", { count: i.additionalAccreditations.length })}</p>}
                  </Td>
                  <Td>
                    <p className="text-[var(--color-ink)]">
                      {data.label(i.townId)}
                      {i.quarterId ? `, ${data.label(i.quarterId)}` : ""}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{data.label(i.regionId)}</p>
                  </Td>
                  <Td>
                    <p className="text-[var(--color-ink)]">{tr(i.contactName)}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{i.phone}</p>
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{i.webFee === null ? <span className="text-[var(--color-ink-soft)]">{tr("Platform fee")}</span> : formatCurrency(i.webFee)}</Td>
                  <Td className="text-right tabular-nums">
                    <Link href={`/admin/applications?institution=${i.id}`} className="hover:underline">
                      {appCount(i.id)}
                    </Link>
                  </Td>
                  <Td>
                    <ActiveBadge active={i.status === "ACTIVE"} />
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 whitespace-nowrap">
                      <Link href={`/admin/institutions/${i.id}`} className="text-sm text-[var(--color-ink)] underline underline-offset-4">
                        {tr("View")}
                      </Link>
                      <Link href={`/admin/institutions/${i.id}/edit`} className="text-sm text-[var(--color-ink)] underline underline-offset-4">
                        {tr("Edit")}
                      </Link>
                      <StatusToggle active={i.status === "ACTIVE"} name="this institution" onChange={(next) => setActive(i.id, next)} />
                      {confirmDelete === i.id ? (
                        <span className="flex items-center gap-2 text-sm">
                          <span className="text-[var(--color-ink-soft)]">{tr("Delete?")}</span>
                          <button type="button" onClick={() => remove(i.id, i.name)} className="font-medium text-[var(--color-danger)] underline underline-offset-4">
                            {tr("Yes")}
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(null)} className="text-[var(--color-ink-soft)] underline underline-offset-4">
                            {tr("Cancel")}
                          </button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => { setConfirmDelete(i.id); setNotice(""); institutionStore.clearError(); }} className="text-sm text-[var(--color-danger)] underline underline-offset-4">
                          {tr("Delete")}
                        </button>
                      )}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableFrame>
          <Pager {...pager} />
        </>
      )}
    </>
  );
}
