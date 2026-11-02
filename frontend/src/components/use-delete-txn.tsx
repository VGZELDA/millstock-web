import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { toDMY, api, fmtMT, Transaction } from "@/src/api";
import { ConfirmSheet } from "@/src/components/confirm-sheet";
import { useToast } from "@/src/components/toast";

/** Shared "delete entry" flow: call ask(t) from a row, render `sheet` once in the screen. */
export function useDeleteTxn() {
  const qc = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<Transaction | null>(null);

  const confirm = async () => {
    const t = target;
    setTarget(null);
    if (!t) return;
    try {
      await api(`/transactions/${t.txn_id}`, { method: "DELETE" });
      qc.invalidateQueries();
      toast("Entry deleted");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const sheet = (
    <ConfirmSheet
      visible={!!target}
      title="DELETE ENTRY?"
      message={target ? `${target.type.toUpperCase()} of ${fmtMT(target.weight_mt)} MT on ${toDMY(target.date)} will be removed. If its product still exists, the stock is adjusted back.` : ""}
      onCancel={() => setTarget(null)}
      onConfirm={confirm}
      testPrefix="txn-delete"
    />
  );
  return { ask: setTarget, sheet };
}
