// Check a newsletter issue without sending anything or needing Resend credentials.
// CI runs it on every push that adds or changes an issue (.github/workflows/newsletter.yml).
//
//   npm run build
//   npm run newsletter:check -- newsletters/<issue>.mjs [--allow-placeholders]
//
// --allow-placeholders turns the placeholder-copy errors into warnings. CI passes it
// on the test branch only, so a draft can get a test email; main still refuses.
//
// It fails on:
//   - anything buildIssue() rejects: unknown post slug, bad block, unfilled slot,
//     ambiguous emphasis, missing subject;
//   - a TODO or a lorem-ipsum import in the issue source (placeholder copy);
//   - a missing unsubscribe placeholder, or an image without an alt attribute
//     (an empty alt only warns: it marks the image decorative);
//   - HTML over Gmail's ~102 KB clipping limit;
//   - a broken image or link. Site URLs are looked up in dist/, because this branch's
//     posts may not be deployed yet. Other URLs are fetched.
//
// It writes the HTML to newsletters/out/<issue>.html and, in GitHub Actions, a summary
// of the run to the job page.
//
// This doesn't prove images load from production. newsletter:send checks that
// before every send, and CI's --wait gives the deploy time to land.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { buildIssue, checkUrls, contentHash, parseCli, root, siteOrigin } from "./lib/newsletter.mjs";

const USAGE = "npm run newsletter:check -- newsletters/<issue>.mjs [--allow-placeholders]";
const GMAIL_CLIP_KB = 102;
const WARN_KB = 90;

const problems = [];
const warnings = [];
let report = [];

try {
  const cli = parseCli(process.argv.slice(2), { "allow-placeholders": { type: "boolean" } }, USAGE);
  const placeholder = cli["allow-placeholders"] ? warnings : problems;
  const issue = await buildIssue(cli.issue);
  const { html, subject, preheader, issuePath } = issue;
  const issueName = basename(issuePath, extname(issuePath));

  const source = readFileSync(issuePath, "utf8");
  if (/\bTODO\b/.test(source)) placeholder.push("The issue source still has a TODO.");
  if (/["']lorem-ipsum["']/.test(source)) placeholder.push("The issue source imports lorem-ipsum (placeholder copy).");
  if (!html.includes("{{{RESEND_UNSUBSCRIBE_URL}}}")) problems.push("The rendered email has no unsubscribe link.");
  // Card alt comes from the post's thumbnailAlt. A missing attribute is a template
  // bug. An empty one marks the image decorative, which a post may choose, so it
  // only warns.
  for (const [img] of html.matchAll(/<img\b[^>]*>/g)) {
    const src = img.match(/\ssrc="([^"]+)"/)?.[1] ?? img;
    if (!/\salt="[^"]*"/.test(img)) problems.push(`Image has no alt attribute: ${src}`);
    else if (!/\salt="[^"]*[^"\s][^"]*"/.test(img)) {
      warnings.push(`Image has empty alt (decorative; set thumbnailAlt in the post if it isn't): ${src}`);
    }
  }
  if (!preheader) warnings.push("No preheader: inboxes will show the first text of the email instead.");

  const htmlKb = Buffer.byteLength(html) / 1024;
  if (htmlKb > GMAIL_CLIP_KB) problems.push(`HTML is ${htmlKb.toFixed(1)} KB; Gmail clips above ~${GMAIL_CLIP_KB} KB.`);
  else if (htmlKb > WARN_KB) warnings.push(`HTML is ${htmlKb.toFixed(1)} KB, close to Gmail's ~${GMAIL_CLIP_KB} KB clipping limit.`);

  const { images, links, broken, imageBytes } = await checkUrls(html, {
    local: { origin: siteOrigin(), distDir: join(root, "dist") },
  });
  problems.push(...broken.map((b) => `Broken URL: ${b}`));

  const outPath = join(root, "newsletters/out", `${issueName}.html`);
  mkdirSync(join(root, "newsletters/out"), { recursive: true });
  writeFileSync(outPath, html, "utf8");

  report = [
    `Issue:     ${cli.issue}`,
    `Subject:   ${subject}`,
    `Preheader: ${preheader || "(none)"}`,
    `Content:   ${contentHash(issue)}`,
    `Weight:    ${htmlKb.toFixed(1)} KB HTML + ${(imageBytes / 1024).toFixed(0)} KB in ${images.length} image(s)`,
    `Checked:   ${images.length} image(s) + ${links.length} link(s)`,
    `Wrote:     ${outPath}`,
  ];
} catch (e) {
  problems.push(e.message);
}

for (const line of report) console.log(line);
for (const w of warnings) console.warn(`Warning: ${w}`);
for (const p of problems) console.error(`Error: ${p}`);
console.log(problems.length ? `\n${problems.length} problem(s).` : "\nAll checks passed.");

if (process.env.GITHUB_STEP_SUMMARY) {
  const list = (items) => items.map((i) => `- ${i}`).join("\n");
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Newsletter check: ${problems.length ? "failed" : "passed"}`,
      "```",
      ...report,
      "```",
      warnings.length ? `**Warnings**\n\n${list(warnings)}` : "",
      problems.length ? `**Problems**\n\n${list(problems)}` : "",
      "",
    ].join("\n\n"),
  );
}

process.exit(problems.length ? 1 : 0);
