"use client";

import { useEffect, useState } from "react";
import type { TableColumn } from "@/lib/table-columns";

export type TableColumnSettings = { available: TableColumn[]; keys: string[] | null };
export const tableColumnsChanged = "crm-table-columns-changed";

export function useTableColumns(entity: string) {
  const [state, setState] = useState<{ entity: string; settings?: TableColumnSettings; error?: string }>();
  useEffect(() => {
    if (!entity) return;
    let controller: AbortController;
    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetch("/api/setup/table-columns?entity=" + encodeURIComponent(entity), { signal, cache: "no-store" })
        .then(async response => {
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
          if (!signal.aborted) setState({ entity, settings: data });
        })
        .catch(error => { if (!signal.aborted) setState({ entity, error: error.message }); });
    }
    load();
    window.addEventListener(tableColumnsChanged, load);
    return () => {
      controller.abort();
      window.removeEventListener(tableColumnsChanged, load);
    };
  }, [entity]);
  return state?.entity === entity ? state : undefined;
}
