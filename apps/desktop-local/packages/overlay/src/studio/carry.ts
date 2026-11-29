/**
 * Edits made while a Studio save is running.
 *
 * A finished save clears the change set, because the saved code now owns
 * those values. Anything the user changed after pressing Save was not in
 * that request, so it must survive: Studio notes what it sent, and after the
 * save it puts back every change that differs from what was sent.
 */
import type { Change, ChangeSet, Entry } from "../change-set";

const keyOf = (c: Change): string =>
  `${c.property}|${c.scope ?? ""}|${c.state ?? ""}`;

export type SentSnapshot = Map<Element, Map<string, string>>;

/** What one save carried, per node and declaration. */
export function snapshotSent(set: ChangeSet): SentSnapshot {
  const sent: SentSnapshot = new Map();
  for (const entry of set.entries()) {
    sent.set(
      entry.node,
      new Map(entry.changes.map((c) => [keyOf(c), c.to] as const))
    );
  }
  return sent;
}

/** The changes made after the snapshot, with what they need to be redone. */
export function changesSince(
  set: ChangeSet,
  sent: SentSnapshot
): { change: Change; entry: Entry }[] {
  const out: { change: Change; entry: Entry }[] = [];
  for (const entry of set.entries()) {
    const before = sent.get(entry.node);
    for (const change of entry.changes) {
      if (before?.get(keyOf(change)) !== change.to) {
        out.push({ change, entry });
      }
    }
  }
  return out;
}

/** Record the later changes again after the set was cleared. */
export function restoreLater(
  set: ChangeSet,
  later: { change: Change; entry: Entry }[]
): void {
  const nodes = new Set<Element>();
  for (const { change, entry } of later) {
    if (!entry.node.isConnected) {
      continue;
    }
    set.record({
      element: entry.element,
      from: change.from,
      node: entry.node,
      property: change.property,
      source: entry.source,
      target: { scope: change.scope, state: change.state },
      to: change.to,
    });
    nodes.add(entry.node);
  }
  for (const node of nodes) {
    set.reapplyPreviews(node);
  }
}
