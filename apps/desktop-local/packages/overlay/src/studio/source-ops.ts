/**
 * Weblab Studio: turn a turn's pending non-style edits into Studio's own
 * direct source edits — an added block, alt text or an image address, a
 * text change, a component action or a property on one instance — so they
 * are saved by Studio's engine with a checkpoint and an exact Undo, never
 * handed to an agent. What Studio cannot write stays where it was.
 *
 * Model: Claude Opus 5.5.
 */
import type {
  ComponentAction,
  CreateJobRequest,
  PropEdit,
  SourceLocation,
  StudioBlock,
  StudioInstance,
  StudioSourceOp,
} from "@airship/protocol";

/**
 * What Studio knows about one added element, in the order the turn's
 * `insert` edits appear: the block it came from, and the instance it was
 * added next to.
 */
export interface StudioInsert {
  block?: StudioBlock;
  /** The anchor is a component instance: add next to it where it is used. */
  instance?: StudioInstance;
}

const hasLine = (source: SourceLocation | null | undefined) =>
  Boolean(source?.file && source.line);

function instanceOf(ref: PropEdit["component"]): StudioInstance | null {
  return ref.callSite && hasLine(ref.callSite)
    ? { callSite: ref.callSite, definition: ref.definition, name: ref.name }
    : null;
}

function componentOp(action: ComponentAction): StudioSourceOp | null {
  if (action.action === "detach") {
    const instance = action.component && instanceOf(action.component);
    return instance ? { instance, op: "detach" } : null;
  }
  if (!(action.name && action.source && hasLine(action.source))) {
    return null;
  }
  const target = { element: action.element, source: action.source };
  return action.action === "create-component"
    ? { name: action.name, op: "create-component", target }
    : { name: action.name, op: "make-property", target };
}

/**
 * The request with everything Studio can write directly moved into
 * `studioSource`. Edits it cannot write are left in their arrays, so the
 * save says why instead of silently dropping them.
 */
export function withStudioSource(
  request: CreateJobRequest,
  inserts: readonly StudioInsert[]
): CreateJobRequest {
  const ops: StudioSourceOp[] = [];
  const keep = <T>(items: T[] | undefined, take: (item: T) => boolean) => {
    const rest = (items ?? []).filter((item) => !take(item));
    return rest.length ? rest : undefined;
  };

  let nth = 0;
  const structuralChanges = keep(request.structuralChanges, (edit) => {
    if (edit.op !== "insert") {
      return false;
    }
    const found = inserts[nth];
    nth += 1;
    if (!edit.position) {
      return false;
    }
    const block: StudioBlock | null =
      found?.block ?? (edit.html ? { html: edit.html, kind: "html" } : null);
    if (!(block && (found?.instance || hasLine(edit.source)))) {
      return false;
    }
    ops.push({
      block,
      ...(found?.instance ? { instance: found.instance } : {}),
      op: "insert",
      position: edit.position,
      target: {
        element: edit.element,
        source: edit.source ?? found?.instance?.callSite ?? { file: "" },
      },
    });
    return true;
  });

  const attrChanges = keep(request.attrChanges, (target) => {
    if (!(target.source && hasLine(target.source))) {
      return false;
    }
    for (const change of target.changes) {
      ops.push({
        name: change.attribute,
        op: "attr",
        target: { element: target.element, source: target.source },
        value: change.to,
      });
    }
    return true;
  });

  const textChanges = keep(request.textChanges, (edit) => {
    if (!(edit.source && hasLine(edit.source))) {
      return false;
    }
    ops.push({
      from: edit.from,
      op: "text",
      target: { element: edit.element, source: edit.source },
      to: edit.to,
    });
    return true;
  });

  const propChanges = keep(request.propChanges, (edit) => {
    const instance = instanceOf(edit.component);
    if (!instance || edit.origin?.kind === "cms") {
      return false;
    }
    ops.push({ instance, op: "prop", prop: edit.prop, value: edit.to });
    return true;
  });

  const componentActions = keep(request.componentActions, (action) => {
    const op = componentOp(action);
    if (op) {
      ops.push(op);
    }
    return Boolean(op);
  });

  if (!ops.length) {
    return request;
  }
  return {
    ...request,
    attrChanges,
    componentActions,
    propChanges,
    structuralChanges,
    studioSource: [...(request.studioSource ?? []), ...ops],
    textChanges,
  };
}
