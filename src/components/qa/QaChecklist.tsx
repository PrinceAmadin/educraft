"use client";

import { TickGroup, TickRow } from "@/components/operations/TickBox";
import { groupState, toggleGroup } from "@/lib/operations/tick-groups";
import type { QaChecklistDef } from "@/lib/qa-checklists";

/** The service's own checklist, with a box that ticks all of it. The decision panel holds the state and saves it. */
export function QaChecklist({
  def,
  state,
  onChange,
  disabled = false,
}: {
  def: QaChecklistDef;
  state: Record<string, boolean>;
  onChange: (next: Record<string, boolean>) => void;
  disabled?: boolean;
}) {
  const ids = def.items.map((i) => i.id);
  return (
    <div role="group" aria-label={def.title}>
      <TickGroup state={groupState(state, ids)} done={ids.filter((id) => state[id]).length} total={ids.length} disabled={disabled} onToggle={() => onChange(toggleGroup(state, ids))}>
        {def.title}
      </TickGroup>
      <ul className="space-y-0.5 pl-6">
        {def.items.map((item) => (
          <li key={item.id}>
            <TickRow checked={Boolean(state[item.id])} disabled={disabled} onToggle={() => onChange({ ...state, [item.id]: !state[item.id] })}>
              {item.label}
            </TickRow>
          </li>
        ))}
      </ul>
    </div>
  );
}
