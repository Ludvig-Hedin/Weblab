// Custom domain for a published site: add the client's domain to the site's
// Vercel project, list the DNS records to add, and follow the status from
// "pending" through "verified" to "certificate ready".
//
// Vercel calls go through deploy.js's `api` (the signed-in Vercel CLI), and
// only ever to the project this folder is linked to.

const https = require("node:https");

const DOMAIN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const SCHEME = /^[a-z]+:\/\//;
const TRAILING = /[/?#].*$/;
const PORT = /:\d+$/;
const FINAL_DOT = /\.$/;
const IN_USE = /already|in use|owned/i;
const DEFAULT_A = "76.76.21.21";
const DEFAULT_CNAME = "cname.vercel-dns.com";

/** "https://www.Client.se/about" -> "www.client.se", or null. */
function normalizeDomain(input) {
  const value = String(input || "")
    .trim()
    .toLowerCase()
    .replace(SCHEME, "")
    .replace(TRAILING, "")
    .replace(PORT, "")
    .replace(FINAL_DOT, "");
  if (!DOMAIN.test(value) || value.endsWith(".vercel.app")) {
    return null;
  }
  return value;
}

/** The host label to type in the DNS provider ("@" for the apex). */
function hostLabel(name, apex) {
  if (name === apex) {
    return "@";
  }
  return name.endsWith(`.${apex}`) ? name.slice(0, -apex.length - 1) : name;
}

function firstValue(list) {
  const sorted = [...(Array.isArray(list) ? list : [])].sort(
    (a, b) => (a?.rank ?? 99) - (b?.rank ?? 99)
  );
  const value = sorted[0]?.value;
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The records the designer adds at the domain's DNS provider, from Vercel's
 * own answers. Apex domains get an A record, subdomains a CNAME, and an
 * ownership TXT record while Vercel asks for one.
 */
function dnsRecords(domain, config) {
  const apex = domain.apexName || domain.name;
  const records = [];
  if (domain.name === apex) {
    records.push({
      host: "@",
      type: "A",
      value: firstValue(config?.recommendedIPv4) || DEFAULT_A,
    });
  } else {
    records.push({
      host: hostLabel(domain.name, apex),
      type: "CNAME",
      value: String(
        firstValue(config?.recommendedCNAME) || DEFAULT_CNAME
      ).replace(FINAL_DOT, ""),
    });
  }
  if (!domain.verified) {
    for (const item of domain.verification || []) {
      if (item?.type === "TXT" && item.domain && item.value) {
        records.push({
          host: hostLabel(item.domain, apex),
          type: "TXT",
          value: item.value,
        });
      }
    }
  }
  return records;
}

/** pending -> verified -> ready. */
function domainState({ verified, misconfigured, secure }) {
  if (!verified || misconfigured) {
    return "pending";
  }
  return secure ? "ready" : "verified";
}

/** True when the domain answers HTTPS with a certificate the Mac trusts. */
function probeHttps(name, timeout = 8000) {
  return new Promise((resolve) => {
    const request = https.request(
      { host: name, method: "HEAD", path: "/", servername: name, timeout },
      (response) => {
        response.resume();
        resolve(true);
      }
    );
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.on("error", () => resolve(false));
    request.end();
  });
}

/**
 * `api(path, options)` is deploy.js's Vercel API call, bound to the site's
 * folder. `link` is `.vercel/project.json` ({ projectId, orgId }).
 */
function createSiteDomain({ api, link, probe = probeHttps }) {
  const team = `teamId=${encodeURIComponent(link.orgId)}`;
  const project = `/v9/projects/${encodeURIComponent(link.projectId)}`;

  async function describe(domain) {
    const config = await api(
      `/v6/domains/${encodeURIComponent(domain.name)}/config?${team}`
    );
    const misconfigured = config.ok
      ? Boolean(config.data?.misconfigured)
      : true;
    const secure =
      domain.verified && !misconfigured ? await probe(domain.name) : false;
    return {
      name: domain.name,
      records: dnsRecords(domain, config.data),
      state: domainState({ misconfigured, secure, verified: domain.verified }),
    };
  }

  async function list() {
    const found = await api(`${project}/domains?${team}`);
    if (!(found.ok && Array.isArray(found.data?.domains))) {
      throw new Error("Vercel did not list this site’s domains. Try again.");
    }
    return found.data.domains.filter(
      (domain) =>
        typeof domain?.name === "string" &&
        !domain.name.endsWith(".vercel.app") &&
        !domain.redirect
    );
  }

  async function status() {
    const domains = await list();
    return {
      domains: await Promise.all(domains.map(describe)),
      ok: true,
    };
  }

  async function add(input) {
    const name = normalizeDomain(input);
    if (!name) {
      throw new Error("Enter a domain like www.example.com.");
    }
    const existing = await list();
    if (existing.some((domain) => domain.name === name)) {
      return status();
    }
    const added = await api(
      `/v10/projects/${encodeURIComponent(link.projectId)}/domains?${team}`,
      {
        body: { name },
        method: "POST",
      }
    );
    if (!added.ok) {
      const text = String(added.text || "");
      if (IN_USE.test(text)) {
        throw new Error(
          "That domain is used by another Vercel project. Remove it there first."
        );
      }
      throw new Error("Vercel didn’t add the domain. Check it and try again.");
    }
    return status();
  }

  /** Asks Vercel to check ownership again, then reports. */
  async function check(input) {
    const name = normalizeDomain(input);
    if (!name) {
      throw new Error("Enter a domain like www.example.com.");
    }
    await api(`${project}/domains/${encodeURIComponent(name)}/verify?${team}`, {
      method: "POST",
    });
    return status();
  }

  async function remove(input) {
    const name = normalizeDomain(input);
    if (!name) {
      throw new Error("Enter a domain like www.example.com.");
    }
    const removed = await api(
      `${project}/domains/${encodeURIComponent(name)}?${team}`,
      // The panel's "Remove domain" step is the confirmation.
      { confirmed: true, method: "DELETE" }
    );
    if (!(removed.ok || removed.notFound)) {
      throw new Error("Vercel didn’t remove the domain. Try again.");
    }
    return status();
  }

  return { add, check, remove, status };
}

module.exports = {
  createSiteDomain,
  dnsRecords,
  domainState,
  hostLabel,
  normalizeDomain,
};
