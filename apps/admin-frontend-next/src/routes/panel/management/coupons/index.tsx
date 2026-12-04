import { useMutation, useQuery } from "@apollo/client";
import { format } from "date-fns";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Field } from "@/components/forms/Field";
import { FormActions, FormGrid, FormSection, FormShell } from "@/components/forms/FormShell";
import { SwitchField } from "@/components/forms/SwitchField";
import { PageHeader } from "@/components/panel/PageHeader";
import { DataTable, type DataTableColumn } from "@/components/tables/DataTable";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  R39_COUPONS_QUERY,
  R39_CREATE_COUPON_MUTATION,
  R39_DELETE_COUPON_MUTATION,
  R39_UPDATE_COUPON_MUTATION,
} from "@/lib/graphql/documents/route39-coupons";
import { useConfirm } from "@/providers/ConfirmProvider";

// "Lifetime" coupons are stored with a far-past start and far-future expiry.
const LIFETIME_START = "2000-01-01T00:00:00.000Z";
const LIFETIME_END = "2099-12-31T23:59:59.000Z";
// No overall cap across all riders; the per-rider limit controls usage.
const UNLIMITED_TOTAL_USES = 1000000000;

type Row = {
  id: string;
  title: string;
  code: string;
  isEnabled: boolean;
  startAt: string;
  expireAt: string;
  manyTimesUserCanUse: number;
  discountFlat: number;
};

type Validity = "lifetime" | "dates";

type FormState = {
  name: string;
  code: string;
  isEnabled: boolean;
  validity: Validity;
  startDate: string;
  endDate: string;
  usesPerRider: string;
  discountAmount: string;
};

const isLifetime = (expireAt: string) => new Date(expireAt).getUTCFullYear() >= 2099;
const toDateInput = (iso: string) => format(new Date(iso), "yyyy-MM-dd");

const EMPTY_FORM: FormState = {
  name: "",
  code: "",
  isEnabled: true,
  validity: "lifetime",
  startDate: "",
  endDate: "",
  usesPerRider: "1",
  discountAmount: "",
};

function rowToForm(r: Row): FormState {
  const lifetime = isLifetime(r.expireAt);
  return {
    name: r.title || r.code,
    code: r.code,
    isEnabled: r.isEnabled,
    validity: lifetime ? "lifetime" : "dates",
    startDate: lifetime ? "" : toDateInput(r.startAt),
    endDate: lifetime ? "" : toDateInput(r.expireAt),
    usesPerRider: String(r.manyTimesUserCanUse),
    discountAmount: String(r.discountFlat),
  };
}

function buildInput(f: FormState) {
  const code = f.code.trim().toUpperCase();
  const startAt =
    f.validity === "lifetime" ? LIFETIME_START : new Date(`${f.startDate}T00:00:00`).toISOString();
  const expireAt =
    f.validity === "lifetime" ? LIFETIME_END : new Date(`${f.endDate}T23:59:59`).toISOString();
  return {
    code,
    title: f.name.trim(),
    description: "Route39 coupon",
    manyUsersCanUse: UNLIMITED_TOTAL_USES,
    manyTimesUserCanUse: Number(f.usesPerRider),
    minimumCost: 0,
    maximumCost: 0,
    startAt,
    expireAt,
    discountPercent: 0,
    discountFlat: Number(f.discountAmount),
    creditGift: 0,
    isEnabled: f.isEnabled,
    isFirstTravelOnly: false,
  };
}

function validate(f: FormState): string | null {
  if (!f.name.trim()) return "Coupon name is required.";
  if (!f.code.trim()) return "Coupon code is required.";
  if (!/^[A-Za-z0-9_-]+$/.test(f.code.trim())) return "Coupon code can contain only letters, numbers, - and _.";
  const discount = Number(f.discountAmount);
  if (!f.discountAmount || !Number.isInteger(discount) || discount <= 0)
    return "Discount amount must be a whole number greater than 0.";
  const uses = Number(f.usesPerRider);
  if (!Number.isInteger(uses) || uses < 1) return "Uses per rider must be 1 or more.";
  if (f.validity === "dates") {
    if (!f.startDate || !f.endDate) return "Select both start and end dates.";
    if (f.endDate < f.startDate) return "End date must be on or after the start date.";
  }
  return null;
}

export default function Route39CouponsPage() {
  const { data, loading, error } = useQuery(R39_COUPONS_QUERY, { fetchPolicy: "cache-and-network" });
  const refetchQueries = [{ query: R39_COUPONS_QUERY }];
  const [createOne] = useMutation(R39_CREATE_COUPON_MUTATION, { refetchQueries });
  const [updateOne] = useMutation(R39_UPDATE_COUPON_MUTATION, { refetchQueries });
  const [deleteOne] = useMutation(R39_DELETE_COUPON_MUTATION, { refetchQueries });
  const confirm = useConfirm();

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rows = (data?.coupons?.nodes ?? []) as Row[];
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  function openNew() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(r: Row) {
    setEditingId(r.id);
    setForm(rowToForm(r));
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setFormError(null);
  }

  async function onSubmit() {
    const problem = validate(form);
    if (problem) {
      setFormError(problem);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const input = buildInput(form);
      if (editingId) {
        await updateOne({ variables: { id: editingId, input } });
        toast.success("Coupon updated");
      } else {
        await createOne({ variables: { input } });
        toast.success("Coupon created");
      }
      closeForm();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Save failed";
      setFormError(/duplicate|unique/i.test(msg) ? "This coupon code already exists." : msg);
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(r: Row, next: boolean) {
    try {
      await updateOne({ variables: { id: r.id, input: buildInput({ ...rowToForm(r), isEnabled: next }) } });
      toast.success(next ? "Coupon enabled" : "Coupon disabled");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function onDelete(r: Row) {
    const ok = await confirm({
      title: "Delete coupon?",
      description: `"${r.title || r.code}" (${r.code}) will be deleted permanently. This cannot be undone.`,
      actionLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteOne({ variables: { id: r.id } });
      if (editingId === r.id) closeForm();
      toast.success("Coupon deleted");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      toast.error(
        /foreign key|constraint|referenced|cannot delete/i.test(msg)
          ? "This coupon is already used on rides, so it can't be deleted. Disable it instead."
          : msg || "Delete failed",
      );
    }
  }

  const columns: DataTableColumn<Row>[] = [
    { key: "title", header: "Coupon name", cell: (r) => r.title || r.code },
    { key: "code", header: "Coupon code", cell: (r) => <span className="font-mono text-xs font-semibold">{r.code}</span> },
    { key: "discountFlat", header: "Discount", align: "right", cell: (r) => `₹${r.discountFlat}` },
    {
      key: "validity",
      header: "Validity",
      cell: (r) =>
        isLifetime(r.expireAt) ? (
          <Badge variant="default">Lifetime</Badge>
        ) : (
          <Badge variant="warning">
            {format(new Date(r.startAt), "dd MMM yyyy")} – {format(new Date(r.expireAt), "dd MMM yyyy")}
          </Badge>
        ),
    },
    { key: "manyTimesUserCanUse", header: "Uses per rider", align: "center", cell: (r) => r.manyTimesUserCanUse },
    {
      key: "isEnabled",
      header: "Enabled",
      align: "center",
      cell: (r) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Switch checked={r.isEnabled} onCheckedChange={(v: boolean) => toggleEnabled(r, v)} />
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "center",
      cell: (r) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Delete coupon ${r.code}`}
            onClick={() => void onDelete(r)}
          >
            <Trash2 className="size-4" />
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Coupon"
        description="Coupon codes riders can apply to get a flat discount on their ride."
        actions={
          !showForm ? (
            <Button onClick={openNew}>
              <Plus className="size-4" />
              Add new coupon
            </Button>
          ) : null
        }
      />

      {showForm ? (
        <FormShell
          onSubmit={(e) => {
            e.preventDefault();
            void onSubmit();
          }}
        >
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          <FormSection title={editingId ? "Edit coupon" : "New coupon"}>
            <FormGrid>
              <Field label="Coupon name" htmlFor="name" required>
                <Input
                  id="name"
                  value={form.name}
                  placeholder="Welcome offer"
                  onChange={(e) => set("name", e.target.value)}
                />
              </Field>
              <Field label="Coupon code" htmlFor="code" required>
                <Input
                  id="code"
                  value={form.code}
                  placeholder="FIRSTRIDE"
                  onChange={(e) => set("code", e.target.value.toUpperCase())}
                />
              </Field>
              <Field label="Discount amount (₹)" htmlFor="discountAmount" required>
                <Input
                  id="discountAmount"
                  type="number"
                  min={1}
                  step={1}
                  value={form.discountAmount}
                  placeholder="50"
                  onChange={(e) => set("discountAmount", e.target.value)}
                />
              </Field>
            </FormGrid>
            <p className="text-xs text-muted-foreground">
              This amount is reduced from the rider's total. If it is more than the total, the rider pays ₹0.
            </p>

            <SwitchField
              label="Enabled"
              description="Disabled coupons cannot be applied by riders."
              checked={form.isEnabled}
              onChange={(v) => set("isEnabled", v)}
            />
          </FormSection>

          <FormSection title="Validity & usage">
            <div className="flex flex-col gap-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="validity"
                  checked={form.validity === "lifetime"}
                  onChange={() => set("validity", "lifetime")}
                />
                Lifetime (no expiry): riders can use it any time
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="validity"
                  checked={form.validity === "dates"}
                  onChange={() => set("validity", "dates")}
                />
                Select dates (festival): valid only between these dates
              </label>
            </div>

            {form.validity === "dates" ? (
              <FormGrid>
                <Field label="Start date" htmlFor="startDate" required>
                  <Input
                    id="startDate"
                    type="date"
                    value={form.startDate}
                    onChange={(e) => set("startDate", e.target.value)}
                  />
                </Field>
                <Field label="End date" htmlFor="endDate" required>
                  <Input
                    id="endDate"
                    type="date"
                    value={form.endDate}
                    onChange={(e) => set("endDate", e.target.value)}
                  />
                </Field>
              </FormGrid>
            ) : null}

            <FormGrid>
              <Field label="Uses per rider" htmlFor="usesPerRider" required>
                <Input
                  id="usesPerRider"
                  type="number"
                  min={1}
                  step={1}
                  value={form.usesPerRider}
                  onChange={(e) => set("usesPerRider", e.target.value)}
                />
              </Field>
            </FormGrid>
            <p className="text-xs text-muted-foreground">
              1 = each rider can use this coupon once. After that, it will not apply again for that rider.
            </p>
          </FormSection>

          <FormActions>
            <Button type="button" variant="outline" onClick={closeForm} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save coupon"}
            </Button>
          </FormActions>
        </FormShell>
      ) : null}

      <DataTable
        columns={columns}
        rows={rows}
        totalCount={data?.coupons?.totalCount}
        loading={loading}
        error={error?.message ?? null}
        emptyMessage="No coupons yet. Click 'Add new coupon' to create one."
        rowKey={(r) => r.id}
        onRowClick={openEdit}
      />
    </div>
  );
}
