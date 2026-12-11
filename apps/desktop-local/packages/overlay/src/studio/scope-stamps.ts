/**
 * Which scope each Studio edit was made in.
 *
 * "All with this class" and "Only this one" can change between two edits on
 * the same element. An edit keeps the scope that was showing when it was
 * made; the save then writes class edits to the class rule and the others as
 * one-offs, in one go.
 */
import type { CreateJobRequest } from "@airship/protocol";
import type { Change, ChangeSet } from "../change-set";

import { unlayeredProperties } from "./utility-priority";

export type StudioScope = "class" | "only";

const keyOf = (c: Pick<Change, "property" | "state">): string =>
  `${c.property}|${c.state ?? ""}`;

export class ScopeStamps {
  private readonly stamps = new WeakMap<
    Element,
    Map<string, { scope: StudioScope; to: string }>
  >();

  /** Stamp every change that is new or has a new value since last time. */
  stamp(set: ChangeSet, scopeOf: (node: Element) => StudioScope): void {
    for (const entry of set.entries()) {
      const stamps = this.stamps.get(entry.node) ?? new Map();
      for (const change of entry.changes) {
        const key = keyOf(change);
        if (stamps.get(key)?.to !== change.to) {
          stamps.set(key, { scope: scopeOf(entry.node), to: change.to });
        }
      }
      this.stamps.set(entry.node, stamps);
    }
  }

  /** The scope a change was made in, or `fallback` when unknown. */
  scopeOf(node: Element, change: Change, fallback: StudioScope): StudioScope {
    const stamp = this.stamps.get(node)?.get(keyOf(change));
    return stamp && stamp.to === change.to ? stamp.scope : fallback;
  }
}

/**
 * Split each target whose changes were made in both scopes into one target
 * per scope, with `studioMode` set to match. Targets keep their order.
 */
export function splitByScope(
  request: CreateJobRequest,
  nodeFor: (index: number) => Element | null,
  scopeOf: (node: Element | null, change: Change) => StudioScope
): CreateJobRequest {
  const targets = request.visualChanges;
  if (!targets?.length) {
    return request;
  }
  return {
    ...request,
    visualChanges: targets.flatMap((target, i) => {
      const node = nodeFor(i);
      const hasClass = target.element.classes?.some((c) => !c.startsWith("__"));
      const groups = new Map<StudioScope, Change[]>();
      for (const change of target.changes) {
        const scope = scopeOf(node, change);
        groups.set(scope, [...(groups.get(scope) ?? []), change]);
      }
      return [...groups].map(([scope, changes]) => {
        const priority =
          node && (scope === "only" || !hasClass)
            ? unlayeredProperties(
                node,
                changes.map((c) => c.property)
              )
            : [];
        const next = {
          ...target,
          changes: changes.map((c) =>
            priority.includes(c.property)
              ? { ...c, studioUtilityPriority: true }
              : c
          ),
        };
        if (hasClass && scope === "only") {
          next.studioMode = "only-this-one";
        } else {
          next.studioMode = undefined;
        }
        return next;
      });
    }),
  };
}
