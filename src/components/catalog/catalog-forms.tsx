"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestJson } from "@/components/auth/api";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { SelectField } from "./select-field";

type Category = { id: string; name: string };

export function AddCategoryForm({ categories }: { categories: Category[] }) {
  const router = useRouter();
  const { t } = useT();
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError(t("error.field.required"));
      return;
    }
    setError(undefined);
    setPending(true);
    const result = await requestJson("POST", "categories", { name, parentId: parentId || null });
    setPending(false);
    if (result.ok) {
      setName("");
      setParentId("");
      router.refresh();
      return;
    }
    setError(t(result.messageKey));
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormField id="categoryName" label={t("catalog.categoryName")} value={name} onChange={setName} error={error} disabled={pending} />
      <SelectField
        id="categoryParent"
        label={t("catalog.categoryParent")}
        value={parentId}
        onChange={setParentId}
        disabled={pending}
        options={[{ value: "", label: t("product.categoryNone") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {t("catalog.addCategory")}
      </Button>
    </form>
  );
}

export function AddUnitForm() {
  const router = useRouter();
  const { t } = useT();
  const [code, setCode] = useState("");
  const [allowsFraction, setAllowsFraction] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_]{1,16}$/.test(code.trim())) {
      setError(t("error.field.unitCode"));
      return;
    }
    setError(undefined);
    setPending(true);
    const result = await requestJson("POST", "units", { code, allowsFraction });
    setPending(false);
    if (result.ok) {
      setCode("");
      setAllowsFraction(false);
      router.refresh();
      return;
    }
    setError(t(result.code === "CONFLICT" ? "error.codeTaken" : result.messageKey));
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormField id="unitCode" label={t("catalog.unitCode")} value={code} onChange={setCode} error={error} disabled={pending} />
      <label className="flex items-center gap-3 text-base">
        <input type="checkbox" checked={allowsFraction} disabled={pending} onChange={(e) => setAllowsFraction(e.target.checked)} className="size-5" />
        {t("catalog.unitFraction")}
      </label>
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {t("catalog.addUnit")}
      </Button>
    </form>
  );
}
