/**
 * @airship/protocol — the shared contract between the daemon (`@airship/server` +
 * `@airship/core`) and the browser overlay (`@airship/overlay`).
 *
 * Everything here is isomorphic: zod schemas are used by the server for runtime
 * validation; the overlay imports the inferred *types* only (via `import type`)
 * so zod is never pulled into the browser bundle.
 */
import { z } from "zod";
import type { TokenScanResult } from "./tokens";

/**
 * Token *types* re-exported for convenience. The category table, the value
 * normalizer and everything else executable lives in `@airship/protocol/tokens`
 * and must be imported from there directly — importing a value through this
 * module would drag zod into the browser bundle, which is the one thing the
 * split entry point exists to prevent.
 */
export type {
  CssFramework,
  DesignToken,
  TokenCategory,
  TokenKind,
  TokenOrigin,
  TokenRegistry,
  TokenScanResult,
} from "./tokens";

// ---------------------------------------------------------------------------
// Agent backend + reasoning effort
// ---------------------------------------------------------------------------

/** Which coding agent drives an edit. */
export const AGENT_KINDS = ["claude", "codex", "opencode"] as const;
export const AgentKindSchema = z.enum(AGENT_KINDS);
export type AgentKind = z.infer<typeof AgentKindSchema>;

/**
 * Reasoning effort, as the *union* of what the backends accept rather than the
 * intersection: Claude has no `minimal` and Codex has no `max`, and
 * intersecting would silently break existing `--effort max` invocations. Each
 * provider clamps the one level it lacks (see `toClaudeEffort`/`toCodexEffort`).
 * OpenCode exposes no reasoning-effort control at all and ignores the setting.
 */
export const EFFORT_LEVELS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export const EffortSchema = z.enum(EFFORT_LEVELS);
export type Effort = z.infer<typeof EffortSchema>;

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/**
 * One selectable model, shaped for the row that renders it.
 *
 * The seed list in `./models` uses the same shape, so a group can be filled
 * from the generated catalogue or from a live probe without translating.
 */
export const ModelOptionSchema = z.object({
  /** Right-aligned dimmed hint on the row — a context window, a provider. */
  hint: z.string().optional(),
  /**
   * What travels as `CreateJobRequest.model`.
   *
   * Bare for claude and codex, whose `--model` takes an id or an alias. For
   * opencode this must be the `provider/model` form: `modelRefFor` splits on
   * the first slash and an id it cannot attribute to a provider is dropped
   * rather than guessed at.
   */
  id: z.string(),
  label: z.string(),
});
export type ModelOption = z.infer<typeof ModelOptionSchema>;

/**
 * One harness's models, shaped for a `MenuGroup` in the overlay's picker.
 *
 * A list of groups rather than a `Record<AgentKind, …>`: it maps one-to-one
 * onto what `createMenu` accepts, and zod v4 records over an enum require every
 * key, which a partial probe result cannot promise.
 */
export const ModelGroupSchema = z.object({
  agent: AgentKindSchema,
  /** The resting default — the daemon's resolved per-harness model when one is
   * configured, otherwise whatever the backend reports. Leads the group. */
  default: z.string().optional(),
  models: z.array(ModelOptionSchema),
  /**
   * Why this group is short or empty: "Not signed in", "Probe timed out".
   *
   * Rendered as a disabled row. A backend that cannot be reached must say so —
   * an empty group with no explanation reads as a bug in the picker rather than
   * as a missing credential.
   */
  note: z.string().optional(),
});
export type ModelGroup = z.infer<typeof ModelGroupSchema>;

export const ModelCatalogueSchema = z.array(ModelGroupSchema);
export type ModelCatalogue = z.infer<typeof ModelCatalogueSchema>;

// ---------------------------------------------------------------------------
// Element + source location
// ---------------------------------------------------------------------------

export const SourceLocationSchema = z.object({
  column: z.number().int().optional(),
  /** A few lines of surrounding code, resolved server-side for the agent. */
  context: z.string().optional(),
  file: z.string(),
  line: z.number().int().optional(),
  studioPreview: z.string().uuid().optional(),
});
export type SourceLocation = z.infer<typeof SourceLocationSchema>;

export const ElementContextSchema = z.object({
  classes: z.array(z.string()).default([]),
  /** Framework component display name, when resolvable. */
  displayName: z.string().nullable().default(null),
  /** CSS-ish selector hint for the picked node. */
  selector: z.string().optional(),
  tagName: z.string(),
  textPreview: z.string().default(""),
});
export type ElementContext = z.infer<typeof ElementContextSchema>;

// ---------------------------------------------------------------------------
// Visual change set — the direct-manipulation edits accumulated in the design
// inspector. On "Apply" the overlay ships these deltas (not a code patch); the
// agent translates them into idiomatic source edits for the project's styling
// system. This is the key difference from a deterministic Tailwind writeback.
// ---------------------------------------------------------------------------

/**
 * Interaction states the inspector can force, so a user can inspect and edit
 * styles that only apply on hover/focus/etc.
 *
 * A superset of the three states most editors expose. `:focus-visible` and
 * `:disabled` are here because real design systems style them and there is no
 * cost to discovering a rule we can already parse — the picker only offers the
 * states some matched rule actually declares.
 */
export const PSEUDO_STATES = [
  ":hover",
  ":focus",
  ":focus-visible",
  ":focus-within",
  ":active",
  ":disabled",
] as const;
export const PseudoStateSchema = z.enum(PSEUDO_STATES);
export type PseudoState = z.infer<typeof PseudoStateSchema>;

/**
 * The project's own name for a value, resolved by the overlay before the change
 * is sent. This is what turns "padding-top: 16px" into "padding-top: --pk-space-4",
 * and it is the difference between the agent guessing at the design system and
 * being handed it.
 */
export const TokenRefSchema = z.object({
  /** The token's value, when it is only a near match — so the agent can judge. */
  actual: z.string().optional(),
  /** True when the token's value equals the new value exactly. */
  exact: z.boolean(),
  /** Where the token is defined, when it was found by the server-side scan. */
  file: z.string().optional(),
  kind: z.enum(["css-var", "utility-class"]),
  /** `--pk-space-4` or `.p-4`. */
  name: z.string(),
  /**
   * How we know. `reference` means the element names the token outright — a
   * utility class it carries, a `var()` in its own style attribute, or a token
   * the user just picked. `value` means only that the computed value happens to
   * equal the token's, which is circumstantial: a hardcoded `16px` is
   * indistinguishable from `var(--pk-space-md)` once the browser has resolved
   * it.
   *
   * The inspector needs the difference because "detach" is only meaningful
   * against a real reference. Offering it for a value match asked the user to
   * unlink something they had never linked.
   */
  via: z.enum(["reference", "value"]).optional(),
});
export type TokenRef = z.infer<typeof TokenRefSchema>;

export const StyleChangeSchema = z.object({
  /** The value before the tweak (computed or inline). */
  from: z.string(),
  /**
   * The user explicitly detached this property from its token, so the agent must
   * write a literal value rather than reaching for the scale. Without this an
   * "unlink" is indistinguishable from "no token matched", and the agent would
   * helpfully re-apply the token the user just rejected.
   */
  hardcode: z.boolean().optional(),
  /** CSS property name, kebab-case (e.g. "padding-top", "background-color"). */
  property: z.string(),
  /** A matching unlayered site declaration outranks a normal Tailwind one-off. */
  studioUtilityPriority: z.boolean().optional(),
  /** The value the user tweaked it to. */
  to: z.string(),
  /** The project token matching `to`, when one does. */
  token: TokenRefSchema.optional(),
});
export type StyleChange = z.infer<typeof StyleChangeSchema>;

export const StudioStateSchema = z.enum([
  "default",
  "hover",
  "focus-visible",
  "active",
  "current",
]);
export type StudioState = z.infer<typeof StudioStateSchema>;
export type StudioDirection = "min" | "max";
export const StudioBreakpointSchema = z.object({
  direction: z.enum(["min", "max"]),
  id: z.string().min(1).max(128),
  /** CSS threshold in px. Zero selects the project's base style. */
  width: z.number().int().min(0).max(10_000),
});
export type StudioBreakpoint = z.infer<typeof StudioBreakpointSchema>;

const StudioClassNameSchema = z.string().min(1).max(128);
const StudioClassActionSchema = z.union([
  z.object({
    action: z.enum(["create", "add", "remove", "detach"]),
    name: StudioClassNameSchema,
    source: SourceLocationSchema,
  }),
  z.object({
    action: z.literal("rename"),
    name: StudioClassNameSchema,
    to: StudioClassNameSchema,
  }),
]);
export type StudioClassAction = z.infer<typeof StudioClassActionSchema>;
export interface StudioUnsafeSite {
  end: number;
  path: string;
  reason: string;
  start: number;
}
export type StudioEffect = "applies" | "loses" | "unknown";

const StudioSnapshotSchema = z.object({
  classes: z.array(z.string()),
  documentId: z.string().min(1),
  domRevision: z.string().min(1),
  runtimeId: z.string().min(1),
  sourceId: z.string().nullable(),
  state: z.enum([
    "base",
    "hover",
    "focus-visible",
    "active",
    "current:aria",
    "current:aria-page",
    "current:webflow",
  ]),
  stylesheetRevision: z.string().regex(/^[a-f0-9]{64}$/),
  treeScope: z.literal("document"),
  viewportWidth: z.number().positive(),
});
export type StudioSnapshot = z.infer<typeof StudioSnapshotSchema>;
const StudioElementContextSchema = z.object({
  key: StudioSnapshotSchema,
  matches: z.record(z.string(), z.boolean()),
  scopedMatches: z.record(z.string(), z.boolean()),
});
export type StudioElementContext = z.infer<typeof StudioElementContextSchema>;

export const VisualEditTargetSchema = z.object({
  breakpoint: StudioBreakpointSchema.optional(),
  changes: z.array(StyleChangeSchema).min(1),
  element: ElementContextSchema,
  /**
   * The selector these changes should be written to — a class the element
   * carries, when the user widened the scope past this one instance. Absent
   * means "this element", which is the default and was the only behaviour
   * before scope targeting existed.
   */
  scope: z.string().optional(),
  source: SourceLocationSchema.nullable().default(null),
  /** The interaction state being edited. Absent means the default state. */
  state: z.union([PseudoStateSchema, StudioStateSchema]).optional(),
  studioElementContext: StudioElementContextSchema.optional(),
  studioMode: z.enum(["class", "only-this-one"]).optional(),
  studioSnapshot: StudioSnapshotSchema.optional(),
});
export type VisualEditTarget = z.infer<typeof VisualEditTargetSchema>;

// ---------------------------------------------------------------------------
// Structural move — a direct-manipulation *reposition* in the DOM tree (drag to
// reorder among siblings or reparent into another container). Unlike a style
// delta this carries no CSS: it tells the agent to relocate the element's JSX to
// a new parent/position, preserving its props and children.
// ---------------------------------------------------------------------------

export const MoveEditSchema = z.object({
  /** The sibling the element now renders immediately before. `null` ⇒ it was
   * appended as the new parent's last child. */
  before: ElementContextSchema.nullable().default(null),
  beforeSource: SourceLocationSchema.nullable().default(null),
  /** The element being repositioned (context + source captured pre-move). */
  element: ElementContextSchema,
  /** The container the element now lives in (null when unresolved). */
  newParent: ElementContextSchema.nullable().default(null),
  newParentSource: SourceLocationSchema.nullable().default(null),
  source: SourceLocationSchema.nullable().default(null),
  /** 0-based element-child index within the new parent, for disambiguation. */
  toIndex: z.number().int().nonnegative().optional(),
});
export type MoveEdit = z.infer<typeof MoveEditSchema>;

// ---------------------------------------------------------------------------
// Structural edits — deleting, duplicating, adding, wrapping, unwrapping or
// retagging an element. Like a move this carries no CSS delta: it tells the
// agent to change the JSX tree. The overlay has already applied the change
// optimistically, so the agent is catching the source up to a DOM the user is
// already looking at.
// ---------------------------------------------------------------------------

export const STRUCTURAL_OPS = [
  "delete",
  "duplicate",
  "insert",
  "wrap",
  "unwrap",
  "retag",
] as const;
export const StructuralOpSchema = z.enum(STRUCTURAL_OPS);
export type StructuralOp = z.infer<typeof StructuralOpSchema>;

/** Where an inserted element sits relative to the edit's `element`. */
export const INSERT_POSITIONS = ["inside", "before", "after"] as const;
export const InsertPositionSchema = z.enum(INSERT_POSITIONS);
export type InsertPosition = z.infer<typeof InsertPositionSchema>;

export const StructuralEditSchema = z.object({
  /**
   * The element the edit is about. For an `insert` this is the anchor the new
   * element was placed against, since the new element has no source yet.
   */
  element: ElementContextSchema,
  /** `retag` only: the tag it had before. */
  fromTag: z.string().optional(),
  /**
   * `insert`: the new element's markup, as the user sees it in the page.
   * `wrap`: the new wrapper's opening tag, with its attributes.
   */
  html: z.string().optional(),
  op: StructuralOpSchema,
  /** `insert` only: where the new element sits relative to `element`. */
  position: InsertPositionSchema.optional(),
  source: SourceLocationSchema.nullable().default(null),
  /** `retag` only: the tag it should have now. */
  toTag: z.string().optional(),
});
export type StructuralEdit = z.infer<typeof StructuralEditSchema>;

// ---------------------------------------------------------------------------
// Weblab Studio's direct source edits — blocks from the Add panel, attribute
// and embed edits, components and the 404 page. Each one is written by
// Studio's own engine with a checkpoint and an exact Undo, never by an agent.
// ---------------------------------------------------------------------------

export const StudioBlockSchema = z.discriminatedUnion("kind", [
  /** An element preset's markup, converted to JSX by the engine. */
  z.object({ html: z.string().min(1).max(20_000), kind: z.literal("html") }),
  z.object({ kind: z.literal("form") }),
  z.object({ code: z.string().min(1).max(100_000), kind: z.literal("embed") }),
  z.object({ kind: z.literal("video"), url: z.string().min(1).max(2048) }),
  z.object({
    alt: z.string().max(1000),
    kind: z.literal("image"),
    src: z.string().min(1).max(2048),
  }),
  z.object({
    file: z.string().min(1).max(512),
    kind: z.literal("component"),
    name: z.string().min(1).max(64),
  }),
]);
export type StudioBlock = z.infer<typeof StudioBlockSchema>;

/** The selected element an edit is about, with its selection receipt. */
export const StudioSourceTargetSchema = z.object({
  element: ElementContextSchema,
  source: SourceLocationSchema,
});
export type StudioSourceTarget = z.infer<typeof StudioSourceTargetSchema>;

/**
 * A component instance, addressed where `<Name …>` is written: its call
 * site when known, else the page it is on and which of that component's
 * instances it is there (Studio's engine finds the call site).
 */
export const StudioInstanceSchema = z.object({
  callSite: SourceLocationSchema.nullable().default(null),
  definition: z.string().nullable().default(null),
  name: z.string().min(1).max(64),
  /** Which instance of `name` on the page, in page order, from 0. */
  ordinal: z.number().int().min(0).max(1000).optional(),
  /** The page's path, such as `/` or `/about`. */
  route: z.string().max(512).optional(),
});
export type StudioInstance = z.infer<typeof StudioInstanceSchema>;

export const StudioSourceOpSchema = z.discriminatedUnion("op", [
  z.object({
    block: StudioBlockSchema,
    /** Set when the anchor is a component instance: add at its call site. */
    instance: StudioInstanceSchema.optional(),
    op: z.literal("insert"),
    position: InsertPositionSchema,
    target: StudioSourceTargetSchema,
  }),
  z.object({
    name: z.string().min(1).max(64),
    op: z.literal("attr"),
    target: StudioSourceTargetSchema,
    /** `null` removes the attribute. */
    value: z.string().max(4096).nullable(),
  }),
  z.object({
    code: z.string().min(1).max(100_000),
    op: z.literal("embed"),
    target: StudioSourceTargetSchema,
  }),
  z.object({
    /** The element's text before the edit, to verify it in the source. */
    from: z.string().max(20_000),
    op: z.literal("text"),
    target: StudioSourceTargetSchema,
    to: z.string().max(20_000),
  }),
  z.object({
    name: z.string().min(1).max(64),
    op: z.literal("create-component"),
    target: StudioSourceTargetSchema,
  }),
  z.object({
    name: z.string().min(1).max(64),
    op: z.literal("make-property"),
    target: StudioSourceTargetSchema,
  }),
  z.object({
    instance: StudioInstanceSchema,
    op: z.literal("prop"),
    prop: z.string().min(1).max(64),
    /** `null` goes back to the component's default. */
    value: z.string().max(4096).nullable(),
  }),
  z.object({ instance: StudioInstanceSchema, op: z.literal("detach") }),
  z.object({ op: z.literal("page"), page: z.literal("not-found") }),
]);
export type StudioSourceOp = z.infer<typeof StudioSourceOpSchema>;

/** One of the site's own components, for Studio's Components panel. */
export interface StudioComponentInfo {
  file: string;
  /** How many `<Name` call sites the site has outside its own file. */
  instances: number;
  name: string;
  props: { default: string | null; name: string }[];
  /** Needs a property without a default: Studio cannot place it yet. */
  required: boolean;
}

// ---------------------------------------------------------------------------
// HTML attributes — `alt`, `loading`, `autoplay`, `poster` and friends.
//
// Deliberately *not* folded into `visualChanges`. These are attributes on the
// element, not declarations in a stylesheet, and the agent edits them in a
// different place in the JSX. Describing `alt="…"` as a style change would make
// the prompt ask for something that does not exist.
// ---------------------------------------------------------------------------

export const AttrChangeSchema = z.object({
  /** Attribute name as authored (`alt`, `loading`, `playsinline`). */
  attribute: z.string(),
  /** Absent ⇒ the attribute was not present before. */
  from: z.string().nullable().default(null),
  /** `null` ⇒ remove the attribute (a boolean attribute switched off). */
  to: z.string().nullable(),
});
export type AttrChange = z.infer<typeof AttrChangeSchema>;

export const AttrEditTargetSchema = z.object({
  changes: z.array(AttrChangeSchema).min(1),
  element: ElementContextSchema,
  source: SourceLocationSchema.nullable().default(null),
});
export type AttrEditTarget = z.infer<typeof AttrEditTargetSchema>;

// ---------------------------------------------------------------------------
// Component props — an edit to one *instance* of a shared component.
//
// Not an attribute edit and not a text edit: the value lives in the JSX where
// the component is *used* (`<CtaBanner title="…" />` in a page), or in the data
// object that call site spreads in, and never in the component's own file.
// Writing it anywhere else would change every page that uses the component,
// which is exactly what an instance edit promises not to do.
// ---------------------------------------------------------------------------

/** Where a prop's current value comes from, at the instance's call site. */
export const PROP_ORIGIN_KINDS = [
  "literal",
  "expression",
  "spread",
  "default",
  "cms",
] as const;
export const PropOriginKindSchema = z.enum(PROP_ORIGIN_KINDS);
export type PropOriginKind = z.infer<typeof PropOriginKindSchema>;

export const PropOriginSchema = z.object({
  /** Spread only: the imported name, e.g. `aboutHero`. */
  exportName: z.string().optional(),
  /** Spread only: the project-relative file the object is defined in. */
  file: z.string().optional(),
  kind: PropOriginKindSchema,
  /** The expression as written at the call site, when not a literal. */
  text: z.string().optional(),
});
export type PropOrigin = z.infer<typeof PropOriginSchema>;

/** How the editor shows a prop, and so how the agent should read the value. */
export const PROP_CONTROLS = [
  "text",
  "enum",
  "boolean",
  "number",
  "image",
  "link",
  "color",
  "node",
  "object",
] as const;
export const PropControlSchema = z.enum(PROP_CONTROLS);
export type PropControl = z.infer<typeof PropControlSchema>;

/** The component an instance edit or a component action is about. */
export const ComponentRefSchema = z.object({
  /** Where `<Name …>` is written, project-relative. */
  callSite: SourceLocationSchema.nullable().default(null),
  /** Where the component is defined, project-relative. */
  definition: z.string().nullable().default(null),
  name: z.string(),
  /** Pages that render it, as routes (`/`, `/about`). */
  pages: z.array(z.string()).default([]),
});
export type ComponentRef = z.infer<typeof ComponentRefSchema>;

export const PropEditSchema = z.object({
  component: ComponentRefSchema,
  control: PropControlSchema,
  /** The value before the first edit, as a string. `null` when unset. */
  from: z.string().nullable().default(null),
  origin: PropOriginSchema.optional(),
  prop: z.string(),
  /** The new value. Booleans and numbers are written as `true`/`42`. */
  to: z.string(),
});
export type PropEdit = z.infer<typeof PropEditSchema>;

/**
 * One-shot component refactors from the context menu. Each is a small,
 * clearly bounded rewrite the agent does; the editor cannot preview them.
 */
export const COMPONENT_ACTIONS = [
  "make-property",
  "create-component",
  "detach",
] as const;
export const ComponentActionKindSchema = z.enum(COMPONENT_ACTIONS);
export type ComponentActionKind = z.infer<typeof ComponentActionKindSchema>;

export const ComponentActionSchema = z.object({
  action: ComponentActionKindSchema,
  /** `make-property` and `detach`: the component involved. */
  component: ComponentRefSchema.optional(),
  element: ElementContextSchema,
  /** `create-component`: the name the user gave it. */
  name: z.string().optional(),
  source: SourceLocationSchema.nullable().default(null),
  /** `make-property`: the element's current text or `src`, kept as default. */
  value: z.string().optional(),
});
export type ComponentAction = z.infer<typeof ComponentActionSchema>;

// ---------------------------------------------------------------------------
// Text content — an in-place edit of a leaf text node. Deliberately the whole
// `textContent` rather than a diff: the agent needs to find the string in the
// source, and "the old text" is the only reliable way to locate it when the same
// component renders in several places.
// ---------------------------------------------------------------------------

export const TextEditSchema = z.object({
  element: ElementContextSchema,
  from: z.string(),
  source: SourceLocationSchema.nullable().default(null),
  to: z.string(),
});
export type TextEditTarget = z.infer<typeof TextEditSchema>;

// ---------------------------------------------------------------------------
// Image attachments (sent inline to Claude via the SDK's native image input)
// ---------------------------------------------------------------------------

export const ImageInputSchema = z.object({
  /** Raw base64 (no `data:` prefix). */
  dataBase64: z.string(),
  mediaType: z.string(),
  /** Filename hint (display only). */
  name: z.string().optional(),
});
export type ImageInput = z.infer<typeof ImageInputSchema>;

// ---------------------------------------------------------------------------
// Review comments — the user's feedback on an edit the agent already made.
//
// Deliberately carries the snippet alongside the line range. Line numbers refer
// to the file as the edit left it and drift the moment anything else touches it,
// so the text is what lets the agent re-find the code — the same reasoning
// `TextEditSchema` above relies on.
// ---------------------------------------------------------------------------

export const CommentSchema = z.object({
  /** What the user actually said. */
  body: z.string(),
  /** Repo-relative path, as it appears in the diff. */
  file: z.string(),
  /** 1-based inclusive range in the post-edit file, when pinned to lines. */
  fromLine: z.number().int().optional(),
  /** The job whose edit this comments on — lets the turn resume that session. */
  jobId: z.string().optional(),
  /** The lines the comment points at, so the agent can re-locate by content. */
  snippet: z.string().default(""),
  toLine: z.number().int().optional(),
});
export type ReviewComment = z.infer<typeof CommentSchema>;

// ---------------------------------------------------------------------------
// Editors we know how to open a file in.
// ---------------------------------------------------------------------------

export const EDITORS = ["vscode", "cursor", "windsurf", "zed"] as const;
export const EditorSchema = z.enum(EDITORS);
export type Editor = z.infer<typeof EditorSchema>;

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export const JOB_STATUSES = ["running", "done", "failed", "cancelled"] as const;
export const JobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const CreateJobRequestSchema = z
  .object({
    /** Which backend to run this turn on. Absent means the daemon's launch
     * default (`--agent`), which is what a client that predates the picker sends. */
    agent: AgentKindSchema.optional(),
    /** Direct-manipulation HTML attribute edits (`alt`, `loading`, `autoplay`). */
    attrChanges: z.array(AttrEditTargetSchema).optional(),
    /** Review feedback on the previous edit's diff. Like the delta arrays,
     * these make `prompt` optional — a comments-only turn is a valid turn. */
    comments: z.array(CommentSchema).optional(),
    /** Context-menu component refactors: make property, create, detach. */
    componentActions: z.array(ComponentActionSchema).optional(),
    element: ElementContextSchema.optional(),
    /** Fork instead of continue — "try a different approach". */
    fork: z.boolean().optional(),
    images: z.array(ImageInputSchema).optional(),
    /** Which model that backend runs this turn on. Absent means the daemon's
     * resolved default for `agent` (`--claude-model` and friends, else
     * `--model`), which is what a client that predates the picker sends. */
    model: z.string().optional(),
    /** Direct-manipulation structural moves (drag-to-reposition in the tree).
     * Like `visualChanges`, these make `prompt` optional. */
    moveChanges: z.array(MoveEditSchema).optional(),
    /** Resume a previous job's agent session (multi-turn refinement). */
    parentJobId: z.string().optional(),
    /** Free-text instruction. May be empty for a pure visual (deltas-only) edit,
     * or an optional "note" that rides along with `visualChanges`. */
    prompt: z.string().default(""),
    /** Edits to one instance of a shared component's props. */
    propChanges: z.array(PropEditSchema).optional(),
    source: SourceLocationSchema.nullable().optional(),
    /** Direct-manipulation deletes and duplicates. */
    structuralChanges: z.array(StructuralEditSchema).optional(),
    studioClass: StudioClassActionSchema.optional(),
    /** Weblab Studio's direct source edits. */
    studioSource: z.array(StudioSourceOpSchema).max(50).optional(),
    /** In-place text edits. */
    textChanges: z.array(TextEditSchema).optional(),
    /** Direct-manipulation style deltas from the design inspector. When present,
     * `prompt` is optional and treated as an accompanying note. */
    visualChanges: z.array(VisualEditTargetSchema).optional(),
  })
  .refine(
    (r) =>
      Boolean(r.studioClass) ||
      (r.studioSource?.length ?? 0) > 0 ||
      r.prompt.trim().length > 0 ||
      (r.visualChanges?.length ?? 0) > 0 ||
      (r.moveChanges?.length ?? 0) > 0 ||
      (r.structuralChanges?.length ?? 0) > 0 ||
      (r.textChanges?.length ?? 0) > 0 ||
      (r.attrChanges?.length ?? 0) > 0 ||
      (r.propChanges?.length ?? 0) > 0 ||
      (r.componentActions?.length ?? 0) > 0 ||
      (r.comments?.length ?? 0) > 0,
    {
      message:
        "either prompt, visualChanges, moveChanges, structuralChanges, textChanges, attrChanges, propChanges, componentActions, comments, or studioClass is required",
    }
  );
export type CreateJobRequest = z.infer<typeof CreateJobRequestSchema>;

// ---------------------------------------------------------------------------
// Diffs (captured via Agent SDK hooks, rendered by the overlay)
// ---------------------------------------------------------------------------

export const FileDiffSchema = z.object({
  additions: z.number().int(),
  after: z.string().nullable().optional(),
  before: z.string().nullable().optional(),
  deletions: z.number().int(),
  file: z.string(),
  isDeleted: z.boolean(),
  isNew: z.boolean(),
  /**
   * No `before` side could be captured — git could not answer, not "the file
   * did not exist".
   *
   * Named rather than left implicit, because the two states used to share one
   * `before: null` and undo read the wrong one: a baseline it could not read
   * looked exactly like a file the edit had created, so it deleted tracked
   * source files on any machine where git could not run. `restoreFiles` checks
   * this before `isNew` and refuses. Optional, so bundles written before this
   * field existed still parse.
   */
  noBaseline: z.boolean().optional(),
  patch: z.string(),
});
export type FileDiff = z.infer<typeof FileDiffSchema>;

// ---------------------------------------------------------------------------
// Structured output (the Agent SDK returns this typed object per edit)
// ---------------------------------------------------------------------------

export const EditStructuredOutputSchema = z.object({
  filesChanged: z.array(z.string()),
  followUps: z.array(z.string()),
  summary: z.string(),
});
export type EditStructuredOutput = z.infer<typeof EditStructuredOutputSchema>;

/** JSON Schema handed to the SDK `outputFormat` option (kept literal to avoid a
 * zod→JSON-schema conversion dependency). Mirrors {@link EditStructuredOutputSchema}. */
export const EDIT_OUTPUT_JSON_SCHEMA = {
  additionalProperties: false,
  properties: {
    filesChanged: {
      description: "Repo-relative paths of files that were edited.",
      items: { type: "string" },
      type: "array",
    },
    followUps: {
      description:
        "Up to 3 suggested follow-up edits the user might want next.",
      items: { type: "string" },
      type: "array",
    },
    summary: {
      description: "One concise sentence describing what was changed.",
      type: "string",
    },
  },
  required: ["summary", "filesChanged", "followUps"],
  type: "object",
} as const;

// ---------------------------------------------------------------------------
// Todos (surfaced from Claude's TodoWrite tool for multi-step edits)
// ---------------------------------------------------------------------------

export const TodoItemSchema = z.object({
  content: z.string(),
  status: z.enum(["pending", "in_progress", "completed"]),
});
export type TodoItem = z.infer<typeof TodoItemSchema>;

// ---------------------------------------------------------------------------
// Agent activity timeline — the ordered log of what the agent did during a job.
// Live it arrives as deltas over the socket; finished it is persisted verbatim
// into `JobDiffBundle.timeline`, so reopening a thread replays the identical
// sequence rather than an approximation of it.
//
// Deliberately plain interfaces, not zod: the overlay imports these as types
// only, which is what keeps zod out of the injected browser bundle. Server →
// client payloads are never re-validated, so there is nothing to validate with.
// ---------------------------------------------------------------------------

export type ToolPhase = "pending" | "ok" | "error";

/** The one-line `⎿` text under a tool, plus its optional expanded body. Produced
 * by `@airship/core` and already size-capped — a `Read` returns a whole file and
 * a build returns hundreds of KB, none of which should cross the wire or land in
 * `~/.airship/history`. */
export interface ToolResultSummary {
  /** Expanded detail (tail of stdout, grep hits, the patch). Pre-truncated. */
  detail?: string;
  /** Lines dropped by truncation, for the "… +N lines" affordance. */
  droppedLines?: number;
  /** "Read 214 lines" · "+12 −4" · "exit 1". Capped to ~120 chars. */
  text: string;
  /** True when `detail` was clipped. */
  truncated?: boolean;
}

interface TimelineItemBase {
  /** Stable key. For tools this is the SDK `tool_use.id` — the join key with the
   * `tool_result` block carried by the *following* user message. Synthetic for
   * text/thinking blocks, which have no SDK id. */
  id: string;
  /** ms since job start. Relative, so bundles stay diffable and clock-agnostic. */
  startedAt: number;
}

export interface TimelineToolItem extends TimelineItemBase {
  /** Whitelisted, stringified, capped subset of the tool input. Never the raw
   * input — `Write.content` and `MultiEdit.edits` are unbounded. */
  args: Record<string, string>;
  endedAt?: number;
  kind: "tool";
  /** Raw SDK tool name: "Read" | "Bash" | "MultiEdit" | "mcp__airship__…". */
  name: string;
  /** SDK `parent_tool_use_id`, set for subagent-nested calls. Reserved. */
  parentToolUseId?: string | null;
  phase: ToolPhase;
  /** Absent while `phase === "pending"`. */
  result?: ToolResultSummary;
  /** Mono header text: `Read(src/app.ts)`, `Bash(pnpm build)`. */
  title: string;
}

export interface TimelineThinkingItem extends TimelineItemBase {
  estimatedTokens?: number;
  kind: "thinking";
  streaming?: boolean;
  /** May be "" during the redacted-thinking phase, where the API streams only
   * token estimates — render `estimatedTokens` instead of an empty box. */
  text: string;
}

export interface TimelineTextItem extends TimelineItemBase {
  kind: "text";
  streaming?: boolean;
  /** Assistant prose, markdown. Rendered in sans — not part of the tool grammar. */
  text: string;
}

export interface TimelineTodosItem extends TimelineItemBase {
  kind: "todos";
  /** `id` is the TodoWrite `tool_use.id`, so a re-write patches in place rather
   * than appending a second list. */
  todos: TodoItem[];
}

export type TimelineItem =
  | TimelineToolItem
  | TimelineThinkingItem
  | TimelineTextItem
  | TimelineTodosItem;

/**
 * A partial update to an already-appended item, addressed by `id`. The fields
 * are a flat union across kinds; a consumer applies only what it understands.
 *
 * `textDelta` and `text` are both present on purpose: streaming appends via
 * `textDelta`, and the final block commit sends `text` as an absolute replace.
 * The deltas arrive *before* the assistant message that repeats the same prose,
 * so an append-only model would double it.
 */
export interface TimelineItemPatch {
  endedAt?: number;
  estimatedTokens?: number;
  phase?: ToolPhase;
  result?: ToolResultSummary;
  streaming?: boolean;
  /** Replace `text` wholesale. Always wins over accumulated deltas. */
  text?: string;
  /** Append to `text` (streaming). */
  textDelta?: string;
  todos?: TodoItem[];
}

// ---------------------------------------------------------------------------
// Usage / cost
// ---------------------------------------------------------------------------

export const UsageSchema = z.object({
  costUsd: z.number().optional(),
  inputTokens: z.number().int().optional(),
  outputTokens: z.number().int().optional(),
});
export type Usage = z.infer<typeof UsageSchema>;

// ---------------------------------------------------------------------------
// History bundles
// ---------------------------------------------------------------------------

export interface JobTargetSummary {
  displayName: string | null;
  source: SourceLocation | null;
  tagName: string;
}

export interface JobHistorySummary {
  additions: number;
  /** Which backend produced this job. Absent on bundles written before the
   * Codex backend existed, which are all Claude by construction — so readers
   * should treat `undefined` as `"claude"`. Load-bearing: `sessionId` means a
   * `~/.claude` session for one agent and a `~/.codex` thread for the other, so
   * resume must not cross backends. */
  agent?: AgentKind;
  /** File-checkpoint id (first user-message uuid) for SDK `rewindFiles`. */
  checkpointId?: string;
  completedAt?: number;
  createdAt: number;
  deletions: number;
  error?: string;
  filesChanged: number;
  jobId: string;
  /** Which model ran, once resolved. Lives here rather than on `JobDiffBundle`
   * so it survives `toSummary()`: reopening a thread re-seeds the picker from a
   * summary, and a field stripped from the listing would never reach it.
   * Absent on bundles written before the picker could choose one. */
  model?: string;
  parentJobId?: string;
  promptPreview: string;
  /** Agent session id — a Claude session or a Codex thread, per `agent`. Used
   * to resume/fork the underlying SDK session. */
  sessionId?: string;
  status: JobStatus;
  target: JobTargetSummary;
}

export interface StudioTextReceipt {
  source?: SourceLocation;
  tagName: string;
  classes: string[];
  before: string;
  after: string;
}

export interface JobDiffBundle extends JobHistorySummary {
  diffs: FileDiff[];
  followUps?: string[];
  prompt: string;
  /** Actual class lists from a completed direct write, keyed by selection receipt. */
  studioClassUpdates?: {
    id: string;
    before: string[];
    after: string[];
    imageSrc?: string;
  }[];
  /** Single-text receipt in previously recorded jobs. */
  studioTextUpdate?: StudioTextReceipt;
  studioTextUpdates?: StudioTextReceipt[];
  studioEffect?: StudioEffect;
  studioUnsafe?: StudioUnsafeSite[];
  styleWarning?: string;
  summary?: string;
  /** The full activity log, in order. Optional: bundles written before the
   * timeline existed replay as an empty sequence and render as they always did.
   * Stripped by `toSummary()` in the server's history module — it is the one
   * heavy field on the bundle and must never ride along in a history listing. */
  timeline?: TimelineItem[];
  usage?: Usage;
}

export interface JobSnapshot {
  createdAt: number;
  error?: string;
  jobId: string;
  prompt?: string;
  status: JobStatus;
  step?: string;
}

// ---------------------------------------------------------------------------
// WebSocket protocol: server → client
// ---------------------------------------------------------------------------

/**
 * Whether git-backed actions can work at all, and why not when they cannot.
 *
 * Sent so the overlay can grey out Revert, Commit and Create pull request with
 * the reason attached, instead of offering them and failing after the click.
 */
export interface GitHealth {
  /** What to do about it. Shown under `reason` in the same tooltip. */
  hint?: string;
  ok: boolean;
  /** Absent when `ok`. A sentence, already phrased for a user. */
  reason?: string;
}

export type ServerEvent =
  | {
      type: "studio:classes:result";
      classes?: { name: string; usageCount: number }[];
      error?: string;
    }
  | {
      type: "studio:instance:result";
      error?: string;
      /** The component's file. */
      file?: string | null;
      key: string;
      props?: { default: string | null; name: string; value: string | null }[];
    }
  | {
      type: "studio:inventory:result";
      components?: StudioComponentInfo[];
      error?: string;
      /** The site's 404 page, project-relative, or null when it has none. */
      notFound?: string | null;
    }
  | {
      type: "studio:settings:result";
      direction: StudioDirection;
      breakpoint?: StudioBreakpoint;
    }
  /** `defaultAgent` is the daemon's `--agent` setting, so the composer's picker
   * can render the right backend on first paint instead of guessing. */
  | {
      type: "hello";
      studio?: boolean;
      jobs: JobSnapshot[];
      defaultAgent: AgentKind;
    }
  /** Pushed on connect and again after every turn, since a repo can gain its
   * first commit — or lose its git — while the overlay is open. */
  | { type: "git:health"; health: GitHealth }
  | { type: "job:created"; job: JobSnapshot }
  /** Coarse one-line status ("Reading foo.tsx"). Self-overwriting by design —
   * it drives the turn's live status pill, not the transcript body. */
  | { type: "job:step"; jobId: string; step: string }
  /** @deprecated Superseded by `job:timeline` text items, which persist and
   * replay. Still broadcast so an older overlay keeps streaming prose. */
  | { type: "job:text"; jobId: string; delta: string }
  /** @deprecated Superseded by `job:timeline` todos items. */
  | { type: "job:todos"; jobId: string; todos: TodoItem[] }
  /** A new item was appended to the job's activity timeline. */
  | { type: "job:timeline"; jobId: string; item: TimelineItem }
  /** An already-appended timeline item changed (result arrived, prose streamed).
   * A patch for an unknown id is ignorable — that is the mid-job-reconnect case,
   * repaired wholesale by the `job:done` bundle. */
  | {
      type: "job:timeline:patch";
      jobId: string;
      id: string;
      patch: TimelineItemPatch;
    }
  | {
      type: "job:status";
      jobId: string;
      status: JobStatus;
      error?: string;
    }
  | { type: "job:done"; jobId: string; bundle: JobDiffBundle }
  | { type: "history"; entries: JobHistorySummary[] }
  | { type: "thread"; rootJobId: string; entries: JobDiffBundle[] }
  /** The project's design tokens, scanned from the files on disk. Answers a
   * `tokens` request; also pushed unprompted once the first scan completes. */
  | { type: "tokens:result"; scan: TokenScanResult }
  /** Answers a `token:write`. On success a fresh `tokens:result` follows to
   * every client, so all open inspectors show the new value. */
  | {
      type: "token:write:result";
      name: string;
      ok: boolean;
      error?: string;
      /** The stylesheet that was written, on success. */
      file?: string;
    }
  /** What each backend offers, answering a `models` request. Sent to the asking
   * socket only — the probe is per-connection work, and a broadcast would repaint
   * every other tab's open menu underneath its user. */
  | { type: "models:result"; catalogue: ModelCatalogue }
  /** The assembled instruction for a `prompt` request — the exact string the
   * adapter would receive. Sent to the asking socket only: a broadcast would let
   * one tab's composer overwrite another's preview. */
  | { type: "prompt:result"; text: string }
  | { type: "undo:result"; jobId: string; ok: boolean; error?: string }
  | {
      type: "commit:result";
      ok: boolean;
      sha?: string;
      pushed?: boolean;
      error?: string;
    }
  | {
      type: "open:result";
      ok: boolean;
      file: string;
      editor?: string;
      error?: string;
    }
  /** `stage` names where a multi-step PR flow stopped, so the toast can say
   * "no origin remote" rather than "failed". */
  | {
      type: "pr:result";
      ok: boolean;
      url?: string;
      stage?: "branch" | "commit" | "create" | "preflight" | "push";
      error?: string;
    }
  | { type: "error"; message: string };

// ---------------------------------------------------------------------------
// WebSocket protocol: client → server
// ---------------------------------------------------------------------------

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("studio:classes") }),
  z.object({ type: z.literal("studio:inventory") }),
  /** A save changed nothing on the page: wake the site's file watcher. */
  z.object({
    files: z.array(z.string().min(1).max(512)).max(50),
    type: z.literal("studio:nudge"),
  }),
  z.object({
    instance: StudioInstanceSchema,
    /** Echoed back so a late answer for an older selection is ignored. */
    key: z.string().max(128),
    type: z.literal("studio:instance"),
  }),
  z.object({
    frameWidth: z.number().int().positive().max(10_000).optional(),
    type: z.literal("studio:settings"),
  }),
  z.object({
    element: ElementContextSchema,
    elementContext: StudioElementContextSchema.optional(),
    sheets: z
      .array(
        z.object({ css: z.string().max(256_000), path: z.string().optional() })
      )
      .max(12)
      .optional(),
    source: SourceLocationSchema,
    pathname: z.string().startsWith("/").max(4096).optional(),
    type: z.literal("studio:preview"),
    utility: z.string().optional(),
  }),
  z.object({ request: CreateJobRequestSchema, type: z.literal("edit") }),
  z.object({ jobId: z.string(), type: z.literal("cancel") }),
  z.object({ jobId: z.string(), type: z.literal("undo") }),
  z.object({ type: z.literal("history") }),
  z.object({ rootJobId: z.string(), type: z.literal("thread") }),
  /** Scan the project's CSS for design tokens. Read-only, so the server answers
   * it off the edit chain. `refresh` busts the mtime cache after a token file
   * changes under the daemon. */
  z.object({
    refresh: z.boolean().optional(),
    type: z.literal("tokens"),
  }),
  /**
   * Which models each backend offers. Read-only, so the server answers it off
   * the edit chain like `tokens`.
   *
   * Asked when the picker is first opened rather than pushed at the handshake:
   * the opencode probe starts an `opencode serve` process, and booting one for
   * a session that never opens the menu is a cost with no return. `refresh`
   * busts the daemon's memo after signing into a backend mid-session.
   */
  z.object({
    refresh: z.boolean().optional(),
    type: z.literal("models"),
  }),
  /**
   * Render the prompt this request would produce, without running it. Read-only,
   * so the server answers it off the edit chain like `tokens`.
   *
   * It runs the same source backfill and token scan a real turn does, which is
   * why this is a round trip at all: the file/line context and the design-scale
   * legend are only knowable server-side, so a client-side re-derivation would
   * show the user a string the agent never receives.
   */
  z.object({ request: CreateJobRequestSchema, type: z.literal("prompt") }),
  /**
   * Change or add one design variable (a CSS custom property) directly on disk.
   * Deterministic and instant, so it does not go through the agent: `set`
   * rewrites the declaration the scan found at `file`/`line`; `create` adds a
   * declaration to `file`, or to the file holding the most variables.
   */
  z.object({
    /** `create` only: insert on the line after this one, in `file`. */
    afterLine: z.number().int().optional(),
    file: z.string().optional(),
    line: z.number().int().optional(),
    /** `add-mode` only: which block to start. */
    mode: z.enum(["dark", "tablet", "mobile", "custom"]).optional(),
    /** `add-mode` with `custom`: the theme's name, e.g. "brand". */
    modeName: z.string().optional(),
    name: z.string(),
    op: z.enum(["set", "create", "delete", "add-mode"]),
    type: z.literal("token:write"),
    value: z.string().optional(),
  }),
  z.object({
    jobId: z.string(),
    message: z.string().optional(),
    push: z.boolean().optional(),
    type: z.literal("commit"),
  }),
  /** Open a file in the user's editor. `file` is repo-relative and is resolved
   * against the daemon's cwd — and validated to stay inside it. */
  z.object({
    column: z.number().int().optional(),
    editor: EditorSchema.optional(),
    file: z.string(),
    line: z.number().int().optional(),
    type: z.literal("open"),
  }),
  z.object({
    branch: z.string().optional(),
    jobId: z.string(),
    title: z.string().optional(),
    type: z.literal("pr"),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/**
 * How the overlay bundle should boot. The same IIFE is injected into all three
 * surfaces and picks its role from this.
 *
 * - `shell` — the canvas: pan/zoom viewport, docks, chat, inspector. Owns the
 *   only control WebSocket. The user's app is *not* in this document.
 * - `frame` — inside a frame iframe. Installs the realm-local agent the shell
 *   calls into and nothing else: no UI, no socket.
 * - `inline` — the original single-document overlay, injected straight into the
 *   running app. A first-class surface, selected with `airship --mode inline`
 *   or the editor's own switcher.
 */
export type AirshipMode = "shell" | "frame" | "inline";

/**
 * The two surfaces a user can actually choose between, in the words the CLI and
 * the editor use for them.
 *
 * Deliberately not the same vocabulary as `AirshipMode`. `shell` describes what
 * the document *is* to the proxy; `canvas` describes what the user sees, and is
 * the word every doc, flag and button uses. `frame` is internal plumbing — it is
 * a mode but never a surface, which is why this cannot just be a subset type.
 *
 * `mode` is also already taken inside the overlay for edit-vs-view
 * (`data-__airship-mode="edit"`), so everything below the CLI boundary says
 * "surface" to keep the two apart.
 */
export type AirshipSurface = "canvas" | "inline";

export function surfaceToMode(surface: AirshipSurface): AirshipMode {
  return surface === "canvas" ? "shell" : "inline";
}

/** `frame` has no surface of its own; it reports the canvas that owns it. */
export function modeToSurface(mode: AirshipMode): AirshipSurface {
  return mode === "inline" ? "inline" : "canvas";
}

/** Query parameter the proxy branches on when serving HTML. */
export const AIRSHIP_MODE_PARAM = "__airship";

/**
 * Sticky surface preference, written by the editor's own switcher.
 *
 * A cookie and not localStorage because the choice has to be made by the proxy,
 * before any script runs — it decides whether the response body is the canvas
 * shell or the app itself. Scoped to the proxy origin, so it never travels to
 * the app's real host.
 */
export const AIRSHIP_SURFACE_COOKIE = "__airship_surface";

/** Read the surface cookie out of a raw `Cookie:` header. */
export function readSurfaceCookie(
  header: string | undefined
): AirshipSurface | undefined {
  if (!header) {
    return;
  }
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) {
      continue;
    }
    if (part.slice(0, eq).trim() !== AIRSHIP_SURFACE_COOKIE) {
      continue;
    }
    const value = part.slice(eq + 1).trim();
    if (value === "canvas" || value === "inline") {
      return value;
    }
  }
}

/** Prefix of the `window.name` a frame iframe is created with, plus its id. */
export const AIRSHIP_FRAME_NAME = "__airship-frame:";

/** Global injected into the page before the overlay bundle loads. */
export interface AirshipWindowConfig {
  /** Which surface this document is. Absent ⇒ `inline` (older injections). */
  mode?: AirshipMode;
  /**
   * The app path this document belongs to, `__airship` stripped.
   *
   * The shell points its frames at it — requesting `/settings` serves the shell,
   * which then loads `/settings?__airship=frame` into every frame. Inline gets
   * it too, so its surface switcher can navigate to the clean path rather than
   * reconstructing one from a URL that may still carry an explicit override.
   */
  pathname?: string;
  /** Studio imports have their own canvas layout and first-open frame sizes. */
  studioFrames?: { projectId: string; widths: number[] };
  /**
   * The surface the user picked, when the shell serves it. The shell hosts both:
   * `canvas` is the free pan/zoom surface, `inline` pins one page between the
   * docks at 100%. Absent ⇒ read off `mode`.
   */
  surface?: AirshipSurface;
  wsPath: string;
}

/** Path of the editor's image library API (GET lists, POST `?name=` adds). */
export const AIRSHIP_ASSETS_PATH = "/__airship/api/assets";

/** One image in the project's static folder, as the assets API reports it. */
export interface AssetImage {
  bytes: number;
  /** Last modified, epoch milliseconds. */
  modified: number;
  /** File name alone: `hero.png`. */
  name: string;
  /** Project-relative, forward slashes: `public/images/hero.png`. */
  path: string;
  /** Where the dev server serves it: `/images/hero.png`, segments encoded. */
  url: string;
}

/** `GET /__airship/api/assets`. Newest first. */
export interface AssetListResponse {
  images: AssetImage[];
  /** The static folder, project-relative: `public` or `static`. */
  root: string;
}

/** Any non-2xx answer from the assets API. */
export interface AssetErrorResponse {
  error: string;
}

// ---------------------------------------------------------------------------
// Components API — which React components on the page are *shared*, and what
// props an instance takes. Read-only; answered from the project's source.
// ---------------------------------------------------------------------------

/** `POST` resolves call sites to components; `POST …/detail` adds props. */
export const AIRSHIP_COMPONENTS_PATH = "/__airship/api/components";
export const AIRSHIP_COMPONENT_DETAIL_PATH = "/__airship/api/components/detail";

/** One component instance's call site, as the browser saw it. */
export interface ComponentFrameRef {
  /**
   * Candidate call-site frames, nearest first. A frame whose file is still a
   * build artefact (`.next/…/chunk.js`) is mapped by the server; the first
   * frame that lands in a project source file outside `node_modules` wins.
   */
  frames: SourceLocation[];
  /** The browser's cache key for this call site; echoed back. */
  key: string;
  name: string;
}

export interface ComponentsRequest {
  refs: ComponentFrameRef[];
}

export interface ComponentInfo {
  /** Where `<Name …>` is written, project-relative with the line. */
  callSite: SourceLocation | null;
  /** Where the component is defined, project-relative. */
  definition: { exportName: string; file: string } | null;
  /** Imported from a package (`next/link`) — never treated as a component. */
  external: boolean;
  /** How many `<Name` usages the project has, across every file. */
  instances: number;
  /** A page or layout itself — the thing being edited, never an instance. */
  isRoute: boolean;
  key: string;
  name: string;
  /** Routes that render it (`/`, `/about`), sorted. */
  pages: string[];
  /** Used in two or more places: shown purple, edited per instance. */
  shared: boolean;
}

export interface ComponentsResponse {
  components: ComponentInfo[];
}

export interface PropSpec {
  control: PropControl;
  /** The default from the component's signature, as source text. */
  defaultValue?: string;
  name: string;
  optional: boolean;
  /** `enum` only: the literal options, in declaration order. */
  options?: string[];
  /** The declared type, as TypeScript prints it. */
  typeText: string;
}

export interface ComponentDetailRequest {
  ref: ComponentFrameRef;
}

export interface ComponentDetail extends ComponentInfo {
  /** Where each prop's value comes from at this call site, by prop name. */
  origins: Record<string, PropOrigin>;
  /** Declared props, in declaration order. Empty when types are unreadable. */
  props: PropSpec[];
  /**
   * For each spread data object at the call site, the other routes that import
   * it — "Also used on" in the panel. Keyed by `exportName`.
   */
  sharedData: Record<string, string[]>;
}
