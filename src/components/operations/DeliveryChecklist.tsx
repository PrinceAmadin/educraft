"use client";

import { TickGroup, TickRow } from "@/components/operations/TickBox";
import { DELIVERY_CHECK_GROUPS, type DeliveryCheckItem, type DeliveryChecklistState } from "@/lib/operations/qa-delivery-checklist";
import { groupState, toggleGroup } from "@/lib/operations/tick-groups";

/**
 * The delivery checklist this kind of work is held to, in sections, each with
 * a box that ticks the whole section. The decision panel holds the state and
 * saves it.
 */
export function DeliveryChecklist({
  items,
  state,
  onChange,
  disabled = false,
}: {
  items: readonly DeliveryCheckItem[];
  state: DeliveryChecklistState;
  onChange: (next: DeliveryChecklistState) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-foreground">Delivery checks</h2>
      <p className="mt-1 text-[13px] text-muted-foreground">Read the document, then tick each line or a whole section. All of them are needed before you can approve; if one does not apply to this work, tick it once you are sure.</p>

      {DELIVERY_CHECK_GROUPS.filter((g) => items.some((i) => i.group === g)).map((group) => {
        const own = items.filter((i) => i.group === group);
        const ids = own.map((i) => i.id);
        return (
          <div key={group} className="mt-4" role="group" aria-label={group}>
            <TickGroup state={groupState(state, ids)} done={ids.filter((id) => state[id]).length} total={ids.length} disabled={disabled} onToggle={() => onChange(toggleGroup(state, ids))}>
              {group}
            </TickGroup>
            <ul className="space-y-0.5 pl-6">
              {own.map((item) => (
                <li key={item.id}>
                  <TickRow checked={Boolean(state[item.id])} code={item.code} disabled={disabled} onToggle={() => onChange({ ...state, [item.id]: !state[item.id] })}>
                    {item.label}
                  </TickRow>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
