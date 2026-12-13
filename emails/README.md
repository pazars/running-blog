# Email templates

The email HTML lives here and is pushed to Resend by scripts, so git stays the
source of truth. Templates use tables, inline styles and hex colors (mail clients
ignore CSS variables). The palette follows `STYLE_GUIDE.md`. Resend wraps the
HTML in its own document, so the dark-mode `<style>` is in the body.

## Confirm email

`newsletter-confirm.html` (Latvian) and `newsletter-confirm-en.html` (English) are
the double opt-in emails sent by `functions/api/newsletter/subscribe.ts`. The
function fills `{{{confirm_url}}}` (triple braces, so the URL is not escaped).
There is no unsubscribe link because the address isn't on the list yet.

Push the HTML with the script, not the dashboard editor. The editor rebuilds pasted
HTML into its own blocks and breaks the layout.

```bash
npm run template:sync                                        # Latvian
CONFIRM_SUBJECT_EN="..." npm run template:sync -- --lang=en  # English
```

`scripts/sync-confirm-template.mjs` creates or updates and publishes the preview
template, sets the subject (`CONFIRM_SUBJECT`, default "Apstiprini pierakstīšanos
vēstkopai") and gives `confirm_url` the site origin as a fallback. The English run
fails without `CONFIRM_SUBJECT_EN`; the English HTML still has placeholder copy.
`RESEND_FROM` and the template alias come from `wrangler.toml` `[env.preview.vars]`,
and `RESEND_API_KEY` from the environment or `.dev.vars`.

If the alias points at a template made in the visual editor, delete that template
first. Otherwise the old design can win over the HTML on send.

### Release to production

The script only writes the preview template.

1. Run `npm run template:sync`.
2. In the Resend dashboard, set the template's preview text by hand. The Templates
   API has no field for it.
3. Review the result, then duplicate the template onto the production alias
   (`[vars]` in `wrangler.toml`). The copy keeps the preview text.

### Sender avatar

Mail clients choose the avatar next to the sender name from the sending address
(`vestkopa@davispazars.lv`), not from the HTML. Preview and production share that
address, so it is set up once.

- **Gmail:** create a Google account for `vestkopa@davispazars.lv` and use the
  Gravatar photo as its profile picture. This needs Cloudflare Email Routing so
  the address can receive the verification email. It can take a few days to appear.
- **Apple Mail and BIMI:** need an SVG logo plus a paid VMC certificate. A photo
  doesn't qualify.

## Newsletter issues

An issue is an ES module in `newsletters/`. Copy `newsletters/_example.mjs`:

```js
export default {
  subject: "...",
  preheader: "...",          // optional inbox snippet
  blocks: [
    { heading: "..." },
    { text: "Paragraph with a [link](https://...), **bold**, *italic*.\n\nNext paragraph." },
    { post: "skm-2026" },    // slug of a published Latvian post
  ],
};
```

The HTML comes from `newsletter/layout.html` plus one partial per block type
(`heading.html`, `paragraph.html`, `post.html`). Issues are Latvian only.

```bash
npm run build                                                # writes dist/newsletter-cards.json
npm run newsletter:build -- newsletters/<issue>.mjs          # -> newsletters/out/<issue>.html
npm run newsletter:check -- newsletters/<issue>.mjs          # CI checks, no Resend key
npm run newsletter:send -- newsletters/<issue>.mjs                       # checks only, sends nothing
npm run newsletter:send -- newsletters/<issue>.mjs --send                # test send to the preview audience
npm run newsletter:send -- newsletters/<issue>.mjs --send --unreleased --asset-origin=https://test.running-blog-6fg.pages.dev   # same, before the posts are on production
npm run newsletter:send -- newsletters/<issue>.mjs --production          # production checks, sends nothing
npm run newsletter:send -- newsletters/<issue>.mjs --production --send   # send to subscribers
```

Put options after `--`. npm swallows flags written before it, and the scripts
stop when that happens.

### Article cards

`src/pages/newsletter-cards.json.ts` emits each post's title, summary, URL and a
760x399 JPEG (quality 50, mozjpeg, usually 15-50 KB). Rebuild after editing a post.

The images are Astro build assets, so they only load once that build is live on
production. Preview deployments are behind Cloudflare Access, which mail clients
can't get through. `--asset-origin=https://...` loads images from another public
host; links still point at production.

Changing the JPEG settings in `astro.config.mjs` requires clearing
`node_modules/.astro/assets`, because Astro's image cache ignores them.

### Sending

`newsletter:send` targets the audience in `[env.preview.vars]`, or the one in
`[vars]` with `--production`. Every run:

1. renders the issue,
2. fetches each image and link (images must return an `image/*` content type),
3. prints the size, a content hash of the subject, preheader and HTML, and the
   audience's recipients (only the count for production).

With `--send` it then asks for confirmation, creates a draft broadcast, confirms
Resend recorded the right audience, and sends. `preheader` becomes the preview text.
A test asks you to type `send`.

`--production` adds these checks, and refuses to send if any fails:

- A test with the same content hash must already have been sent to the preview
  audience. Broadcast names carry the hash (`TEST <issue> <hash> <time>`), and the
  check reads Resend's broadcast list, so any change to the issue or a rebuilt post
  card needs a new test.
- The issue must not already be sent or queued to production (`PROD <issue> ...`).
- `--asset-origin` isn't allowed: images have to load from production.
- Instead of `send`, you type the number of subscribers.

The usual order:

```bash
npm run newsletter:send -- newsletters/<issue>.mjs --send                # check the test email
npm run newsletter:send -- newsletters/<issue>.mjs --production          # dry run
npm run newsletter:send -- newsletters/<issue>.mjs --production --send
```

Resend fills the footer's `{{{RESEND_UNSUBSCRIBE_URL}}}` per recipient and adds the
`List-Unsubscribe` header. Unsubscribing applies to the contact, not the audience,
so use a dedicated test address in the preview audience: clicking unsubscribe in a
test also removes that address from the real list.

### CI/CD

`.github/workflows/newsletter.yml` runs on a push that adds or changes
`newsletters/*.mjs` (not `_` files), or by hand with an issue path.

- **Every run:** the full CI (`ci.yml`), then `npm run newsletter:check` per issue.
  The check needs no Resend key. Site URLs are looked up in `dist/`, so it works
  before the posts are deployed. The rendered HTML is attached to the run.
- **`test`:** after the checks, a test send to the preview audience, so you can
  review the email before merging. Card images load from the test branch preview
  (`test.running-blog-6fg.pages.dev`), whose `/_astro/` path bypasses Cloudflare
  Access; the pages stay protected. Links to the site are checked against `dist/`
  (`--unreleased`) and only work once the posts are on production. This test
  doesn't count for the production guard, because its image URLs give it a
  different content hash.
  Placeholder copy (`TODO`, lorem-ipsum) only warns here, so a draft can get a
  test email. To try the pipeline without a real issue, run the workflow by hand on
  `test` with `newsletters/_example.mjs` and `deliver` ticked.
- **Placeholders on `main`:** the check fails, so neither send runs.
- **`main`:** after the checks, a test send to the preview audience, waiting up to
  30 minutes for Cloudflare Pages to serve the images and links. Then the production
  send, which waits for a reviewer to approve the `newsletter-production`
  environment. Check the test email before approving.

The send guards above still apply. In CI, the environment approval replaces the
typed confirmation (`--yes`, refused outside GitHub Actions and, with
`--production`, outside `main`). `--skip-if-sent` turns a re-run on an issue that
already went to production into a no-op. A by-hand run sends only with `deliver`
ticked, and only `main` ever sends to production.

Setup: environments `newsletter-preview` and `newsletter-production`, each with the
secret `RESEND_BROADCAST_API_KEY` (one full-access key, the same value in both; not
the CI test key) and the variable `NEWSLETTER_AUDIENCE_ID`, set to that
environment's audience.

That key reaches every audience, and a branch can edit `wrangler.toml` and the
scripts, so the audiences are kept apart by settings a branch can't change: in CI
the script refuses any audience but the environment's `NEWSLETTER_AUDIENCE_ID`, and
`test` can only use `newsletter-preview`. A test send also refuses a preview
audience of more than 1 contact (it is only Dāvis).
`newsletter-preview` allows `test` and `main`; `newsletter-production` has a
required reviewer and only allows `main`. In Cloudflare Zero Trust, a self-hosted
Access application for `test.running-blog-6fg.pages.dev/_astro/` with a Bypass
policy (include Everyone) makes the test branch's images public.

### Validation

The build fails on an unknown slug or option, a missing `subject`, a block with
zero or several keys, an unfilled `%%slot%%`, and ambiguous emphasis such as `***`.
Asterisks only emphasize when they touch text, so `5 * 3` stays literal.
