import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import review from "./release-review.js";
import domain from "./site-domain.js";
import forms from "./site-forms.js";

const { compare, pageName, routeOf, routes, summary } = review;
const { createSiteDomain, dnsRecords, domainState, normalizeDomain } = domain;
const { createSiteForms, formsScript, layoutWithScript, readInstalled } = forms;

const LAYOUT = `import type { Metadata } from "next";
import "./globals.css";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
`;

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "weblab-go-live-"));
  fs.mkdirSync(path.join(root, "app"));
  fs.writeFileSync(path.join(root, "app/layout.tsx"), LAYOUT);
});
afterEach(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

// ---- What changed ----------------------------------------------------------

test("page files map to the addresses visitors use", () => {
  expect(routeOf("app/page.tsx")).toBe("/");
  expect(routeOf("src/app/about-us/page.jsx")).toBe("/about-us");
  expect(routeOf("app/(marketing)/pricing/page.tsx")).toBe("/pricing");
  expect(routeOf("app/blog/[slug]/page.tsx")).toBe("/blog/[slug]");
  expect(routeOf("app/_private/page.tsx")).toBeNull();
  expect(routeOf("app/foopage.tsx")).toBeNull();
  expect(routeOf("app/layout.tsx")).toBeNull();
  expect(routeOf("pages/index.tsx")).toBe("/");
  expect(routeOf("pages/team/index.tsx")).toBe("/team");
  expect(routeOf("pages/_app.tsx")).toBeNull();
  expect(routeOf("pages/api/hello.ts")).toBeNull();
  expect(routeOf("index.html")).toBe("/");
  expect(routeOf("contact.html")).toBe("/contact.html");
  expect(pageName("/")).toBe("Home");
  expect(pageName("/about-us")).toBe("About us");
});

test("changes group pages apart from shared files and summarise them", () => {
  const before = {
    "app/about/page.tsx": "a",
    "app/globals.css": "c",
    "app/page.tsx": "h",
    "app/team/page.tsx": "t",
  };
  const after = {
    "app/about/page.tsx": "a2",
    "app/globals.css": "c2",
    "app/page.tsx": "h",
    "app/pricing/page.tsx": "p",
  };
  const change = compare(before, after);
  expect(change.first).toBe(false);
  expect(change.pages.map((page) => [page.route, page.status])).toEqual([
    ["/about", "changed"],
    ["/pricing", "added"],
    ["/team", "removed"],
  ]);
  expect(change.shared).toEqual([
    { name: "app/globals.css", status: "changed" },
  ]);
  expect(summary(change)).toBe("About, Pricing, Team · 4 files");
  expect(summary(compare(after, after))).toBe("0 files");
  expect(summary(compare(null, { "app/page.tsx": "h" }))).toBe(
    "First publish · 1 file"
  );
  expect(routes(after)).toEqual(["/", "/about", "/pricing"]);
});

// ---- Forms -----------------------------------------------------------------

test("the layout gets one Script line and the import, once", () => {
  const once = layoutWithScript(LAYOUT);
  expect(once).toContain('import Script from "next/script";');
  expect(once).toContain(
    '        <Script src="/weblab-forms.js" strategy="afterInteractive" />\n      </body>'
  );
  expect(layoutWithScript(once)).toBe(once);
  const aliased = `import NextScript from "next/script";\n${LAYOUT}`;
  const result = layoutWithScript(aliased);
  expect(result).toContain("<NextScript src=");
  expect(result.match(/next\/script/g)).toHaveLength(1);
  const directive = `"use client";\n${LAYOUT}`;
  expect(
    layoutWithScript(directive).startsWith('"use client";\nimport Script')
  ).toBe(true);
});

test("an inline closing body tag gets the Script inline", () => {
  const inline = `import "./globals.css";\nexport default function RootLayout({ children }) {\n  return (\n    <html lang="en">\n      <body className="bg-white">{children}</body>\n    </html>\n  );\n}\n`;
  const result = layoutWithScript(inline);
  expect(result).toContain(
    '<body className="bg-white">{children}<Script src="/weblab-forms.js" strategy="afterInteractive" /></body>'
  );
  expect(result.startsWith('import Script from "next/script";\n')).toBe(true);
});

test("an unusual layout is refused with a reason instead of guessed at", () => {
  expect(() => layoutWithScript("<body></body><body></body>")).toThrow(
    "closing </body>"
  );
  expect(() => layoutWithScript("export default () => null;\n")).toThrow(
    "closing </body>"
  );
  expect(() => layoutWithScript(`const Script = 1;\n${LAYOUT}`)).toThrow(
    "already uses the name Script"
  );
});

test("the site script holds only the public form id and endpoint", () => {
  const script = formsScript({
    endpoint: "https://forms.example.test",
    siteId: "fs_abcdefghij0123456789",
  });
  expect(script).toContain(
    'const ENDPOINT = "https://forms.example.test/forms/v1/submit";'
  );
  expect(script).toContain("_wl_hp");
  expect(script).toContain("[data-form-success]");
  expect(() =>
    formsScript({ endpoint: "javascript:alert(1)", siteId: "fs_x" })
  ).toThrow("Invalid");
});

function formsFixture() {
  const saved = new Map<string, { endpoint: string; manageToken: string }>();
  const vault = {
    read: (siteId: string) => {
      const value = saved.get(siteId);
      return value ? { ...value, siteId } : null;
    },
    write: (value: { endpoint: string; manageToken: string; siteId: string }) =>
      saved.set(value.siteId, value),
  };
  const remote = {
    disabled: false,
    recipient: "",
    recipientVerified: false,
    siteId: "fs_abcdefghij0123456789",
    submissionCount: 0,
  };
  const calls: { url: string; body: unknown; auth: string | undefined }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    await Promise.resolve();
    const headers = init.headers as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ auth: headers.Authorization, body, url });
    if (url.endsWith("/forms/v1/sites") && init.method === "POST") {
      remote.recipient = body.recipient;
      return Response.json(
        {
          manageToken: "secret-token-value-for-tests-only-0123456789",
          ok: true,
          status: remote,
        },
        { status: 201 }
      );
    }
    if (url.endsWith("/sites/recipient")) {
      if (body.recipient === "bad") {
        return Response.json(
          { ok: false, reason: "Enter one email address." },
          { status: 400 }
        );
      }
      remote.recipient = body.recipient;
      remote.recipientVerified = false;
      return Response.json({ ok: true, status: remote });
    }
    if (url.endsWith("/sites/disabled")) {
      remote.disabled = body.disabled;
      return Response.json({ ok: true, status: remote });
    }
    return Response.json({ ok: true, status: remote });
  });
  const siteForms = createSiteForms({
    endpoint: () => "https://forms.example.test",
    fetchImpl,
    vault,
  });
  return { calls, remote, saved, siteForms };
}

test("turning forms on registers, installs and keeps the key out of the site", async () => {
  const f = formsFixture();
  expect((await f.siteForms.status(root)).state).toBe("off");
  const result = await f.siteForms.setRecipient(
    root,
    " ludvig@ludvighedin.com "
  );
  expect(result.changed.sort()).toEqual([
    "app/layout.tsx",
    "public/weblab-forms.js",
  ]);
  expect(result.state).toBe("waiting");
  expect(f.calls[0].body).toEqual({ recipient: "ludvig@ludvighedin.com" });
  expect(readInstalled(root)).toEqual({
    endpoint: "https://forms.example.test",
    siteId: "fs_abcdefghij0123456789",
  });
  expect(f.saved.get("fs_abcdefghij0123456789")?.manageToken).toContain(
    "secret"
  );
  for (const file of ["app/layout.tsx", "public/weblab-forms.js"]) {
    expect(fs.readFileSync(path.join(root, file), "utf8")).not.toContain(
      "secret"
    );
  }
  // Status calls carry the key; the confirmed address switches forms on.
  f.remote.recipientVerified = true;
  const on = await f.siteForms.status(root);
  expect(on.state).toBe("on");
  expect(f.calls.at(-1)?.auth).toBe(
    "Bearer secret-token-value-for-tests-only-0123456789"
  );
  expect(on.layoutReady).toBe(true);
});

test("changing the address, pausing and a refused address", async () => {
  const f = formsFixture();
  await f.siteForms.setRecipient(root, "a@example.com");
  f.remote.recipientVerified = true;
  const changed = await f.siteForms.setRecipient(root, "b@example.com");
  expect(changed.state).toBe("waiting");
  expect(changed.recipient).toBe("b@example.com");
  expect(changed.changed).toEqual([]);
  f.remote.recipientVerified = true;
  expect((await f.siteForms.setPaused(root, true)).state).toBe("paused");
  expect((await f.siteForms.setPaused(root, false)).state).toBe("on");
  await expect(f.siteForms.setRecipient(root, "bad")).rejects.toThrow(
    "Enter one email address."
  );
});

test("a removed layout line is reported and put back", async () => {
  const f = formsFixture();
  await f.siteForms.setRecipient(root, "a@example.com");
  f.remote.recipientVerified = true;
  fs.writeFileSync(path.join(root, "app/layout.tsx"), LAYOUT);
  expect((await f.siteForms.status(root)).layoutReady).toBe(false);
  const before = f.calls.length;
  const repaired = await f.siteForms.repair(root);
  // Repair never re-sends the confirmation or changes the address.
  expect(f.calls.slice(before).every((call) => call.body === undefined)).toBe(
    true
  );
  expect(repaired.state).toBe("on");
  expect(repaired.changed).toEqual(["app/layout.tsx"]);
  expect(repaired.layoutReady).toBe(true);
});

test("sending the confirmation again never rewrites the site's files", async () => {
  const f = formsFixture();
  await f.siteForms.setRecipient(root, "a@example.com");
  fs.writeFileSync(path.join(root, "app/layout.tsx"), LAYOUT);
  const resent = await f.siteForms.resend(root);
  expect(f.calls.at(-2)?.body).toEqual({ recipient: "a@example.com" });
  expect(resent.state).toBe("waiting");
  expect(fs.readFileSync(path.join(root, "app/layout.tsx"), "utf8")).toBe(
    LAYOUT
  );
});

test("forms set up on another Mac, and sites without a layout", async () => {
  const f = formsFixture();
  await f.siteForms.setRecipient(root, "a@example.com");
  f.saved.clear();
  expect((await f.siteForms.status(root)).state).toBe("elsewhere");
  fs.rmSync(path.join(root, "app/layout.tsx"));
  fs.rmSync(path.join(root, "public"), { recursive: true });
  expect((await f.siteForms.status(root)).state).toBe("unsupported");
  await expect(f.siteForms.setRecipient(root, "a@example.com")).rejects.toThrow(
    "Next.js"
  );
});

test("an endpoint that can't be reached says so", async () => {
  const siteForms = createSiteForms({
    endpoint: () => "https://forms.example.test",
    fetchImpl: vi.fn(() => Promise.reject(new Error("offline"))),
    vault: { read: () => null, write: () => undefined },
  });
  await expect(siteForms.setRecipient(root, "a@example.com")).rejects.toThrow(
    "can’t be reached"
  );
  expect(fs.existsSync(path.join(root, "public/weblab-forms.js"))).toBe(false);
});

// ---- Domain ----------------------------------------------------------------

test("domains are cleaned up from what designers paste", () => {
  expect(normalizeDomain(" https://WWW.Client.se/about ")).toBe(
    "www.client.se"
  );
  expect(normalizeDomain("client.se.")).toBe("client.se");
  expect(normalizeDomain("client.se:443")).toBe("client.se");
  expect(normalizeDomain("site.vercel.app")).toBeNull();
  expect(normalizeDomain("not a domain")).toBeNull();
  expect(normalizeDomain("localhost")).toBeNull();
});

test("DNS records follow Vercel's answers for apex and subdomains", () => {
  expect(
    dnsRecords(
      { apexName: "client.se", name: "client.se", verified: true },
      { recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }] }
    )
  ).toEqual([{ host: "@", type: "A", value: "76.76.21.21" }]);
  expect(
    dnsRecords(
      {
        apexName: "client.se",
        name: "www.client.se",
        verification: [
          {
            domain: "_vercel.client.se",
            type: "TXT",
            value: "vc-domain-verify=1",
          },
        ],
        verified: false,
      },
      {
        recommendedCNAME: [
          { rank: 2, value: "cname.vercel-dns.com." },
          { rank: 1, value: "abc.vercel-dns-017.com." },
        ],
      }
    )
  ).toEqual([
    { host: "www", type: "CNAME", value: "abc.vercel-dns-017.com" },
    { host: "_vercel", type: "TXT", value: "vc-domain-verify=1" },
  ]);
  expect(
    domainState({ misconfigured: true, secure: false, verified: true })
  ).toBe("pending");
  expect(
    domainState({ misconfigured: false, secure: false, verified: true })
  ).toBe("verified");
  expect(
    domainState({ misconfigured: false, secure: true, verified: true })
  ).toBe("ready");
});

test("a domain moves from pending to verified to certificate ready", async () => {
  const project: { name: string; apexName: string; verified: boolean }[] = [];
  let misconfigured = true;
  let secure = false;
  const api = vi.fn(
    async (
      url: string,
      options?: { method?: string; body?: { name: string } }
    ) => {
      await Promise.resolve();
      if (url.includes("/config")) {
        return {
          data: {
            misconfigured,
            recommendedCNAME: [{ rank: 1, value: "x.vercel-dns.com." }],
          },
          ok: true,
        };
      }
      if (options?.method === "POST" && url.startsWith("/v10/")) {
        project.push({
          apexName: "client.se",
          name: options.body?.name ?? "",
          verified: false,
        });
        return { data: {}, ok: true };
      }
      if (options?.method === "POST" && url.includes("/verify")) {
        return { data: {}, ok: true };
      }
      if (options?.method === "DELETE") {
        project.length = 0;
        return { data: {}, ok: true };
      }
      return {
        data: {
          domains: [
            { name: "northwind.vercel.app", verified: true },
            ...project,
          ],
        },
        ok: true,
      };
    }
  );
  const domains = createSiteDomain({
    api,
    link: { orgId: "team_1", projectId: "prj_1" },
    probe: async () => secure,
  });
  await expect(domains.add("not a domain")).rejects.toThrow("Enter a domain");
  const pending = await domains.add("https://www.client.se");
  expect(pending.domains).toEqual([
    {
      name: "www.client.se",
      records: [{ host: "www", type: "CNAME", value: "x.vercel-dns.com" }],
      state: "pending",
    },
  ]);
  project[0].verified = true;
  misconfigured = false;
  expect((await domains.check("www.client.se")).domains[0].state).toBe(
    "verified"
  );
  secure = true;
  expect((await domains.status()).domains[0].state).toBe("ready");
  expect(api).toHaveBeenCalledWith(
    "/v9/projects/prj_1/domains/www.client.se/verify?teamId=team_1",
    { method: "POST" }
  );
  expect((await domains.remove("www.client.se")).domains).toEqual([]);
  expect(api).toHaveBeenCalledWith(
    "/v9/projects/prj_1/domains/www.client.se?teamId=team_1",
    { confirmed: true, method: "DELETE" }
  );
});

test("a domain owned by another project is explained", async () => {
  const domains = createSiteDomain({
    api: vi.fn(async (_url: string, options?: { method?: string }) =>
      options?.method === "POST"
        ? { notFound: false, ok: false, text: "domain_already_in_use" }
        : { data: { domains: [] }, ok: true }
    ),
    link: { orgId: "team_1", projectId: "prj_1" },
    probe: async () => false,
  });
  await expect(domains.add("client.se")).rejects.toThrow(
    "another Vercel project"
  );
});
